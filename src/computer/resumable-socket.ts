import { log } from "pi-mobile-base/log";
import type { Network } from "../net/network.ts";
import { bytesOf, type Traffic } from "../net/traffic.ts";
import { type Effect, type Link, type LinkEvent, type LinkState, type LinkFailure, linkFailure, linkOf, NORMAL_CLOSURE, type RawMessage, step } from "./resumable-link.ts";
import { after, type Cancel, deadline, every } from "pi-mobile-base/time";

export type RawSocket = { send(data: Uint8Array<ArrayBuffer> | string): void; close(code?: number): void };
export type OpenRaw = (url: URL, what: string, onMessage: (data: RawMessage) => void, onClose: (reason: string | undefined) => void, signal: AbortSignal) => Promise<RawSocket>;

export interface ResumableOptions {
	link?: string;
	first: URL;
	attach: (received: number) => URL;
	open: OpenRaw;
	what: string;
	onMessage: (data: RawMessage) => void;
	onClose: (failure: LinkFailure) => void;
	onLink?: (link: Link) => void;
	network: Network;
	traffic: Traffic;
	quietLimitMs: number;
	resumeLimitMs: number;
}

export const RESUME_LIMIT_MS = 270_000;
const SENT_LOG_BYTES = 4 * 1024 * 1024;

type Data = Uint8Array<ArrayBuffer> | string;

function size(data: Data): number {
	return typeof data === "string" ? data.length : data.byteLength;
}

class Outbox {
	#messages: Data[] = [];
	#base = 0;
	#bytes = 0;

	get base(): number {
		return this.#base;
	}

	get end(): number {
		return this.#base + this.#messages.length;
	}

	push(data: Data): void {
		this.#messages.push(data);
		this.#bytes += size(data);
		while (this.#bytes > SENT_LOG_BYTES && this.#messages.length > 1) {
			this.#bytes -= size(this.#messages[0] ?? "");
			this.#messages.shift();
			this.#base++;
		}
	}

	since(have: number): Data[] {
		return this.#messages.slice(have - this.#base);
	}
}

export class ResumableSocket {
	readonly #options: ResumableOptions;
	#state: LinkState<RawSocket>;
	#retry: Cancel | undefined;
	#received = 0;
	readonly #sent = new Outbox();
	readonly #quiet: Cancel;
	readonly #unwatch: () => void;

	private constructor(options: ResumableOptions) {
		this.#options = options;
		this.#state = { kind: "opening", heardAt: Date.now() };
		this.#quiet = every(options.quietLimitMs / 4, () => this.#dispatch({ kind: "quiet" }));
		this.#unwatch = options.network.onChange((change) => {
			if (change) this.#trace("network", change);
			this.#dispatch({ kind: "network" });
		});
	}

	static async connect(options: ResumableOptions): Promise<ResumableSocket> {
		const resumable = new ResumableSocket(options);
		resumable.#trace("dial", { phase: "start" });
		try {
			resumable.#dispatch({ kind: "opened", socket: await resumable.#open(options.first, NORMAL_CLOSURE) });
		} catch (error) {
			resumable.#trace("ended", { outcome: "start_failed" });
			resumable.close();
			throw error;
		}
		return resumable;
	}

	send(data: Data): void {
		if (this.#state.kind === "closed") return;
		this.#sent.push(data);
		if (this.#state.kind === "up") this.#state.socket.send(data);
	}

	close(): void {
		this.#dispatch({ kind: "close" });
	}

	#dispatch(event: LinkEvent<RawSocket>): void {
		const before = this.#state;
		const { what, quietLimitMs, resumeLimitMs } = this.#options;
		const { state, effects } = step(before, event, { now: Date.now(), online: this.#options.network.online(), kept: this.#sent.base }, { what, quietLimitMs, resumeLimitMs });
		this.#state = state;
		if (state !== before) this.#entered(before, state);
		for (const effect of effects) this.#run(effect);
	}

	#entered(before: LinkState<RawSocket>, state: LinkState<RawSocket>): void {
		this.#retry?.();
		if (state.kind === "waiting") this.#retry = after(state.delay, () => this.#dispatch({ kind: "retry" }));
		if (state.kind === "closed") {
			this.#quiet();
			this.#unwatch();
			return;
		}
		const was = linkOf(before);
		const link = linkOf(state);
		if (was !== undefined && link !== undefined && link !== was) {
			if (link === "offline") this.#trace("offline");
			this.#options.onLink?.(link);
		}
	}

	#trace(state: string, details: Record<string, string | number | boolean> = {}): void {
		const { link } = this.#options;
		if (!link) return;
		const fields = { link, state, ...details };
		if (state === "gave_up") log.warn("host.resume", fields);
		else log.info("host.resume", fields);
	}

	#run(effect: Effect<RawSocket>): void {
		switch (effect.kind) {
			case "deliver":
				this.#received++;
				return this.#options.onMessage(effect.data);
			case "resend": {
				const missing = this.#sent.since(effect.from);
				for (const data of missing) effect.socket.send(data);
				return this.#trace("attached", { attempts: effect.attempts, resent: missing.length, received: this.#received });
			}
			case "close":
				return effect.socket.close(effect.code);
			case "dial":
				this.#trace("dial", { phase: "attach", attempt: effect.from.attempt });
				return void this.#open(this.#options.attach(this.#received), undefined).then(
					(socket) => this.#dispatch({ kind: "dialed", from: effect.from, socket }),
					() => this.#dispatch({ kind: "unreachable", from: effect.from }),
				);
			case "dropped":
				return this.#trace("dropped", { received: this.#received, sent: this.#sent.end });
			case "gave_up":
				return this.#trace("gave_up", { attempts: effect.attempts });
			case "final": {
				const failure = linkFailure(effect.reason);
				this.#trace("ended", { outcome: failure.kind });
				return this.#options.onClose(failure);
			}
		}
	}

	async #open(url: URL, lateClose: typeof NORMAL_CLOSURE | undefined): Promise<RawSocket> {
		const { traffic, what, quietLimitMs } = this.#options;
		let self: RawSocket | undefined;
		const signal = deadline(quietLimitMs);
		const opening = this.#options.open(
			url,
			what,
			(data) => {
				traffic.count("down", bytesOf(data));
				if (self) this.#dispatch({ kind: "message", socket: self, data });
			},
			(reason) => {
				if (self) this.#dispatch({ kind: "ended", socket: self, reason });
			},
			signal,
		);
		const socket = await new Promise<RawSocket>((resolve, reject) => {
			const expired = () => reject(new Error(`${what} 沒有在 ${quietLimitMs / 1000} 秒內接上`));
			signal.addEventListener("abort", expired, { once: true });
			opening.then(
				(opened) => {
					signal.removeEventListener("abort", expired);
					if (signal.aborted) return opened.close(lateClose);
					resolve(opened);
				},
				(error: unknown) => {
					signal.removeEventListener("abort", expired);
					reject(error);
				},
			);
		});
		const counted: RawSocket = {
			send: (data) => {
				traffic.count("up", bytesOf(data));
				socket.send(data);
			},
			close: (code) => socket.close(code),
		};
		self = counted;
		return counted;
	}
}
