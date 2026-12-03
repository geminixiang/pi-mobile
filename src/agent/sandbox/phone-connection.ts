import { Buffer } from "buffer";
import { Type } from "typebox";
import { Connection, RemoteError, type RemoteInfo, type Reply, type RequestOptions } from "@earendil-works/pi-env";
import wire from "../../../host/protocol.json" with { type: "json" };
import { check } from "../../parse.ts";
import { lost } from "../../computer/commands.ts";
import { messageOf, orLogged } from "pi-mobile-base/promise";
import { registerProgram } from "../../shims/node-child-process.ts";
import { type Daemon, type DaemonEffect, type DaemonEvent, type DaemonStream, daemonStep, lineOf, read, type Reader } from "./daemon-state.ts";
import type { Link, LinkEnd, LinkFailure } from "../../computer/resumable-link.ts";
import { type Cancel, every } from "pi-mobile-base/time";

type Json = Record<string, unknown>;

export type ConnectionStatus =
	| { kind: "idle" }
	| { kind: "connecting" }
	| { kind: "connected"; session: number }
	| { kind: "reattaching"; session: number; since: number }
	| { kind: "offline"; session: number; since: number }
	| { kind: "expired"; at: number }
	| { kind: "checking" }
	| { kind: "lost"; reason: LinkEnd; at: number }
	| { kind: "closed" };

interface StreamHandlers {
	onData(data: Uint8Array): void;
	onClose(failure: LinkFailure): void;
	onLink(link: Link): void;
}

export type OpenDaemon = (token: string, handlers: StreamHandlers) => Promise<DaemonStream>;

type Recovery = { allowed: () => Promise<boolean>; onChange: (listener: () => void) => () => void };
type PhoneOptions = { open: OpenDaemon; onLog: (text: string) => void; onStatus: (status: ConnectionStatus) => void; recovery?: Recovery };
type Report = (status: ConnectionStatus, detail?: string) => void;

const Hello = Type.Object({
	protocol: Type.Literal(1),
	version: Type.String(),
	os: Type.String(),
	arch: Type.String(),
	home: Type.String(),
	tmpdir: Type.String(),
	separator: Type.String(),
	cwd: Type.String(),
	driveCwds: Type.Record(Type.String(), Type.String()),
	pid: Type.Number(),
	features: Type.Optional(Type.Array(Type.String())),
});

const PING_EVERY_MS = 5000;
// why: pi-env's Connection drops a daemon after 30 s without bytes, so while the link is down and the computer holds the daemon, the phone stands in for its pings.
const DAEMON_PING = Buffer.from(wire.piEnvPing);

function ownsArrayBuffer(data: Uint8Array): data is Uint8Array<ArrayBuffer> {
	return data.buffer instanceof ArrayBuffer;
}

type Listener = (...args: unknown[]) => void;

class Events {
	readonly #listeners = new Map<string, Listener[]>();

	on(event: string, listener: Listener): this {
		this.#listeners.set(event, [...(this.#listeners.get(event) ?? []), listener]);
		return this;
	}

	once(event: string, listener: Listener): this {
		const wrapped: Listener = (...args) => {
			this.#listeners.set(event, (this.#listeners.get(event) ?? []).filter((candidate) => candidate !== wrapped));
			listener(...args);
		};
		return this.on(event, wrapped);
	}

	emit(event: string, ...args: unknown[]): void {
		for (const listener of this.#listeners.get(event) ?? []) listener(...args);
	}
}

class TextStream extends Events {
	setEncoding(): this {
		return this;
	}
}

class DaemonProcess extends Events {
	readonly stdout = new Events();
	readonly stderr = new TextStream();
	readonly #session: number;
	readonly #marker: Buffer;
	readonly #report: Report;
	#daemon: Daemon = { kind: "opening", queued: [] };
	#reader: Reader = { kind: "greeting", pending: Buffer.alloc(0) };
	#pings: Cancel | undefined;
	readonly stdin = {
		write: (data: Uint8Array) => this.#dispatch({ kind: "write", data: ownsArrayBuffer(data) ? data : new Uint8Array(data) }),
		end: () => undefined,
		on: () => undefined,
	};

	constructor(token: string, session: number, open: OpenDaemon, report: Report) {
		super();
		this.#session = session;
		this.#marker = Buffer.from(`PI-ENV ${token}\n`, "utf8");
		this.#report = report;
		report({ kind: "connecting" });
		open(token, { onData: (data) => this.#onData(data), onClose: (failure) => this.end(failure), onLink: (link) => this.#dispatch({ kind: "link", link, now: Date.now() }) }).then(
			(stream) => this.#dispatch({ kind: "opened", stream }),
			(error: unknown) => this.#dispatch({ kind: "failed", reason: messageOf(error) }, "unreachable"),
		);
	}

	kill(): void {
		this.end({ kind: "disconnected", message: "the phone closed the connection" });
	}

	end(failure: LinkFailure): void {
		this.#dispatch({ kind: "end", reason: failure.message }, failure.kind);
	}

	#dispatch(event: DaemonEvent, reason: LinkEnd = "disconnected"): void {
		const { state, effects } = daemonStep(this.#daemon, event);
		this.#daemon = state;
		this.#pace();
		for (const effect of effects) this.#run(effect, reason);
	}

	#pace(): void {
		if (lineOf(this.#daemon).kind === "up") {
			this.#pings?.();
			this.#pings = undefined;
			return;
		}
		this.#pings ??= every(PING_EVERY_MS, () => this.#reader.kind === "framed" && this.stdout.emit("data", DAEMON_PING));
	}

	#run(effect: DaemonEffect, reason: LinkEnd): void {
		switch (effect.kind) {
			case "send":
				for (const data of effect.data) effect.stream.send(data);
				return;
			case "close":
				return effect.stream.close();
			case "error":
				return void this.emit("error", lost(effect.reason));
			case "lost":
				this.#reader = this.#reader.kind === "framed" ? { kind: "framed", pending: [], bytes: 0, need: 4 } : { kind: "greeting", pending: Buffer.alloc(0) };
				this.emit("exit", null);
				// why: pi-env fails a start that has not seen hello only on close, as Node emits it after exit; without it the start waits out the 30 s silence limit.
				this.emit("close", null);
				this.stderr.emit("data", effect.reason);
				return this.#report({ kind: "lost", reason, at: Date.now() }, effect.reason);
			case "status":
				return this.#report(this.#status());
		}
	}

	#status(): ConnectionStatus {
		const line = lineOf(this.#daemon);
		if (line.kind === "down") return { kind: line.link, session: this.#session, since: line.since };
		return this.#reader.kind === "framed" ? { kind: "connected", session: this.#session } : { kind: "connecting" };
	}

	#onData(data: Uint8Array): void {
		if (this.#daemon.kind === "ended") return;
		const { reader, frames, greeted } = read(this.#reader, data, this.#marker);
		this.#reader = reader;
		if (greeted && lineOf(this.#daemon).kind === "up") this.#report(this.#status());
		if (frames) this.stdout.emit("data", frames);
	}
}

class Transport {
	readonly #options: PhoneOptions;
	readonly #registration = registerProgram((args) => this.#spawn(args));
	#sessions = 0;
	child: DaemonProcess | undefined;
	lastLoss = "";

	constructor(options: PhoneOptions) {
		this.#options = options;
	}

	get program(): string {
		return this.#registration.program;
	}

	get session(): number {
		return this.#sessions;
	}

	report(status: ConnectionStatus, detail?: string): void {
		if (status.kind === "lost") this.lastLoss = detail ?? "";
		this.#options.onStatus(status);
	}

	dispose(): void {
		this.#registration.dispose();
	}

	#spawn(args: readonly string[]): DaemonProcess {
		this.child = new DaemonProcess(args[args.indexOf("--token") + 1] ?? "", ++this.#sessions, this.#options.open, (status, detail) => this.report(status, detail));
		return this.child;
	}
}

export class PhoneConnection extends Connection {
	readonly #transport: Transport;
	readonly #options: PhoneOptions;
	#status: ConnectionStatus = { kind: "idle" };
	#unwatch: (() => void) | undefined;

	constructor(options: PhoneOptions) {
		const transport = new Transport({ ...options, onStatus: (status) => this.#receive(status) });
		super({ command: [transport.program], onLog: options.onLog });
		this.#transport = transport;
		this.#options = options;
	}

	get status(): ConnectionStatus {
		return this.#status;
	}

	check(): void {
		const past = this.#status;
		const { recovery } = this.#options;
		if (!recovery || (past.kind !== "lost" && past.kind !== "expired")) return;
		const checking = { kind: "checking" } as const;
		this.#publish(checking);
		void orLogged(recovery.allowed(), "host.check_permission_failed", false).then(async (allowed) => {
			if (this.#status !== checking) return;
			if (!allowed) return this.#publish(past);
			this.#stopWatching();
			const ok = await this.info().then(() => true, () => false);
			if (this.#status !== checking) return;
			this.#publish(ok ? { kind: "connected", session: this.#transport.session } : { kind: "lost", reason: "unreachable", at: Date.now() });
		});
	}

	#receive(status: ConnectionStatus): void {
		if (this.#status.kind === "closed") return;
		if (this.#status.kind === "checking") {
			if (status.kind !== "lost") return;
		} else if (status.kind === "lost" && status.reason === "session_gone" && this.#options.recovery) {
			this.#stopWatching();
			this.#publish({ kind: "expired", at: status.at });
			this.#unwatch = this.#options.recovery.onChange(() => {
				if (this.#status.kind === "expired") this.check();
			});
			return this.check();
		}
		this.#stopWatching();
		this.#publish(status);
	}

	#publish(status: ConnectionStatus): void {
		this.#status = status;
		this.#options.onStatus(status);
	}

	#stopWatching(): void {
		this.#unwatch?.();
		this.#unwatch = undefined;
	}

	override async info(): Promise<RemoteInfo> {
		const info = await super.info().catch((error: unknown) => {
			throw this.#explained(error, false);
		});
		const hello = check(Hello, info, "pi-env hello");
		if (hello.ok) return hello.value;
		this.#transport.child?.end({ kind: "protocol", message: hello.problem });
		throw lost(hello.problem);
	}

	override async request(op: string, json: Json, options: RequestOptions = {}): Promise<Reply> {
		let sent = false;
		try {
			return await super.request(op, json, {
				...options,
				onStart: (id, session) => {
					sent = true;
					options.onStart?.(id, session);
				},
			});
		} catch (error) {
			throw this.#explained(error, sent);
		}
	}

	override close(): void {
		this.#stopWatching();
		this.#publish({ kind: "closed" });
		super.close();
		this.#transport.dispose();
	}

	#explained(error: unknown, sent: boolean): unknown {
		if (!(error instanceof RemoteError) || error.fields.lost !== true) return error;
		const reason = this.#transport.lastLoss;
		const message = reason && !error.message.includes(reason) ? `${error.message}: ${reason}` : error.message;
		return sent
			? new RemoteError({ ...error.fields, message: `${message}; the request had been sent, so its outcome is unknown: check before retrying`, outcome: "unknown" })
			: new RemoteError({ ...error.fields, message: `${message} before the request was sent`, outcome: "unsent" });
	}
}
