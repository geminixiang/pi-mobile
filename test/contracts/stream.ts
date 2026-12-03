import { type Link, linkFailure } from "../../src/computer/resumable-link.ts";
import assert from "node:assert/strict";
import { RemoteError } from "@earendil-works/pi-env";
import { type ConnectionStatus, PhoneConnection } from "../../src/agent/sandbox/phone-connection.ts";
import { stripVTControlCharacters } from "../../src/shims/node-util.ts";
import { type Check, settle } from "./setup.ts";

const RESULT = 2;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function reply(id: number, json: Record<string, unknown>): Uint8Array<ArrayBuffer> {
	const body = encoder.encode(JSON.stringify(json));
	const out = new Uint8Array(13 + body.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, 9 + body.length);
	view.setUint8(4, RESULT);
	view.setUint32(5, id);
	view.setUint32(9, body.length);
	out.set(body, 13);
	return out;
}

type Daemon = { connection: PhoneConnection; sent: string[]; drop: (reason: string) => void; link: (state: Link) => void; answer: (id: number, json: Record<string, unknown>) => void; statuses: ConnectionStatus[] };

function daemonAnswering(hello: Record<string, unknown>, recovery?: { allowed: () => Promise<boolean>; onChange: (listener: () => void) => () => void }, canOpen = () => true): Daemon {
	const sent: string[] = [];
	const statuses: ConnectionStatus[] = [];
	let drop: (reason: string) => void = () => undefined;
	let link: (state: Link) => void = () => undefined;
	let answer: (id: number, json: Record<string, unknown>) => void = () => undefined;
	const connection = new PhoneConnection({
		open: async (token, handlers) => {
			if (!canOpen()) throw new Error("fixture host unreachable");
			drop = (reason) => handlers.onClose(linkFailure(reason));
			link = (state) => handlers.onLink?.(state);
			answer = (id, json) => handlers.onData(reply(id, json));
			let greeted = false;
			return {
				send: (data) => {
					if (!greeted) handlers.onData(encoder.encode(`PI-ENV ${token}\n`));
					greeted = true;
					const view = new DataView(data.buffer, data.byteOffset);
					const id = view.getUint32(5);
					const jsonLength = view.getUint32(9);
					const request = JSON.parse(decoder.decode(data.subarray(13, 13 + jsonLength)));
					sent.push(`${request.op}:${id}`);
					if (request.op === "hello") queueMicrotask(() => handlers.onData(reply(id, hello)));
				},
				close: () => undefined,
			};
		},
		onLog: () => undefined,
		onStatus: (status) => statuses.push(status),
		...(recovery ? { recovery } : {}),
	});
	return { connection, sent, drop: (reason) => drop(reason), link: (state: Link) => link(state), answer: (id, json) => answer(id, json), statuses };
}

function lostError(error: unknown): error is RemoteError {
	return error instanceof RemoteError && error.fields.lost === true;
}

const fullHello = {
	protocol: 1,
	version: "0.7.0",
	os: "linux",
	arch: "arm64",
	home: "/home/fixture",
	tmpdir: "/tmp",
	separator: "/",
	cwd: "/home/fixture",
	driveCwds: {},
	pid: 42,
};

export const checks: Check[] = [
	[
		"an expired daemon gets one fresh hello while active, without repeating the interrupted operation",
		async () => {
			const { connection, drop, sent, statuses } = daemonAnswering(fullHello, { allowed: async () => true, onChange: () => () => undefined });
			try {
				await connection.info();
				const lost = assert.rejects(connection.request("exec", {}), /outcome is unknown/);
				await settle();
				drop("no such session");
				await lost;
				await settle();
				assert.deepEqual(statuses.at(-1), { kind: "connected", session: 2 });
				assert.deepEqual(sent.map((op) => op.split(":")[0]), ["hello", "exec", "hello"]);
			} finally {
				connection.close();
			}
		},
	],
	[
		"an idle expired daemon does not dial; activity gets one check and opening the panel can retry a real failure",
		async () => {
			let active = false;
			let reachable = true;
			let opens = 0;
			const wakes = new Set<() => void>();
			const recovery = {
				allowed: async () => active,
				onChange: (wake: () => void) => {
					wakes.add(wake);
					return () => void wakes.delete(wake);
				},
			};
			const { connection, drop, statuses } = daemonAnswering(fullHello, recovery, () => { opens++; return reachable; });
			try {
				await connection.info();
				drop("no such session");
				await settle();
				assert.equal(statuses.at(-1)?.kind, "expired");
				assert.equal(opens, 1);
				reachable = false;
				active = true;
				for (const wake of wakes) { wake(); wake(); }
				assert.deepEqual(statuses.at(-1), { kind: "checking" });
				await settle();
				const failed = statuses.at(-1);
				assert(failed?.kind === "lost" && failed.reason === "unreachable");
				assert.equal(opens, 2);
				assert.equal(wakes.size, 0);
				reachable = true;
				connection.check();
				connection.check();
				assert.deepEqual(statuses.at(-1), { kind: "checking" });
				await settle();
				assert.deepEqual(statuses.at(-1), { kind: "connected", session: 3 });
				assert.equal(opens, 3);
			} finally {
				connection.close();
			}
		},
	],
	[
		"the daemon's error output reaches the phone without its colour codes, as Node would strip them",
		async () => {
			assert.equal(stripVTControlCharacters("\u001b[31mpermission denied\u001b[0m\n"), "permission denied\n");
			assert.equal(stripVTControlCharacters("\u001b[1;33mwarn\u001b[K"), "warn");
			assert.equal(stripVTControlCharacters("plain [31m"), "plain [31m");
		},
	],
	[
		"a daemon's hello is checked field by field before it is trusted, and a bad one ends the connection",
		async () => {
			const { home: _home, ...withoutHome } = fullHello;
			const { connection, statuses } = daemonAnswering(withoutHome);
			try {
				await assert.rejects(connection.info(), (error: unknown) => error instanceof RemoteError && error.fields.lost === true && /hello.*home/.test(error.message));
				const last = statuses.at(-1);
				assert(last?.kind === "lost" && last.reason === "protocol", JSON.stringify(last));
			} finally {
				connection.close();
			}
		},
	],
	[
		"a daemon that cannot be opened reports why, in its status and in the error",
		async () => {
			const statuses: ConnectionStatus[] = [];
			const connection = new PhoneConnection({
				open: async () => {
					throw new Error("連不到 mac（mac.example）");
				},
				onLog: () => undefined,
				onStatus: (status) => statuses.push(status),
			});
			try {
				await assert.rejects(connection.info(), (error: unknown) => lostError(error) && error.message.includes("連不到 mac"));
				const last = statuses.at(-1);
				assert(last?.kind === "lost");
				assert.equal(last.reason, "unreachable");
			} finally {
				connection.close();
			}
		},
	],
	[
		"a daemon whose stream ends before it answers hello fails the start at once with the reason, instead of waiting out pi-env's silence limit",
		async () => {
			const connection = new PhoneConnection({
				open: async (_token, handlers) => ({
					send: () => queueMicrotask(() => handlers.onClose(linkFailure("pi-env: exec format error"))),
					close: () => undefined,
				}),
				onLog: () => undefined,
				onStatus: () => undefined,
			});
			try {
				const started = Date.now();
				await assert.rejects(
					Promise.race([connection.info(), settle(3000).then(() => "still starting after 3 s")]),
					(error: unknown) => lostError(error) && error.message.includes("exec format error"),
				);
				assert(Date.now() - started < 1000, `it took ${Date.now() - started} ms`);
			} finally {
				connection.close();
			}
		},
	],
	[
		"a status listener that throws when the connection is lost does not keep pi-env on the ended session: the next request opens a new one and is answered",
		async () => {
			const opened: string[] = [];
			const drops: ((reason: string) => void)[] = [];
			let broke = false;
			const connection = new PhoneConnection({
				open: async (token, handlers) => {
					opened.push(token);
					drops.push((reason) => handlers.onClose(linkFailure(reason)));
					let greeted = false;
					return {
						send: (data) => {
							if (!greeted) handlers.onData(encoder.encode(`PI-ENV ${token}\n`));
							greeted = true;
							const view = new DataView(data.buffer, data.byteOffset);
							if (view.getUint8(4) !== 1) return;
							const id = view.getUint32(5);
							const request = JSON.parse(decoder.decode(data.subarray(13, 13 + view.getUint32(9))));
							queueMicrotask(() => handlers.onData(reply(id, request.op === "hello" ? fullHello : { echo: request.n })));
						},
						close: () => undefined,
					};
				},
				onLog: () => undefined,
				onStatus: (status) => {
					if (status.kind !== "lost" || broke) return;
					broke = true;
					throw new Error("a status listener broke");
				},
			});
			try {
				assert.deepEqual((await connection.request("echo", { n: 1 })).json, { echo: 1 });
				assert.throws(() => drops[0]?.("no such session"), /a status listener broke/);
				const next = await Promise.race([connection.request("echo", { n: 2 }), settle(2000).then(() => "still waiting after 2 s")]);
				assert.notEqual(next, "still waiting after 2 s", "the request went into the ended session and was dropped");
				assert.equal(opened.length, 2);
			} finally {
				connection.close();
			}
		},
	],
	[
		"a complete hello becomes the remote info",
		async () => {
			const { connection } = daemonAnswering(fullHello);
			try {
				const info = await connection.info();
				assert.equal(info.home, "/home/fixture");
				assert.equal(info.pid, 42);
			} finally {
				connection.close();
			}
		},
	],
	[
		"a request the daemon had received fails as unknown outcome when the connection drops, one it never received as unsent",
		async () => {
			const { connection, sent, drop } = daemonAnswering(fullHello);
			try {
				const session = await connection.session();
				const inFlight = connection.request("exec", { command: "gh pr create" }, { session });
				assert.deepEqual(sent, ["hello:1", "exec:2"]);
				drop("socket dropped");
				await assert.rejects(inFlight, (error: unknown) => lostError(error) && error.fields.outcome === "unknown" && /had been sent/.test(error.message) && error.message.includes("socket dropped"));
				await assert.rejects(connection.request("exec", { command: "gh pr create" }, { session }), (error: unknown) => lostError(error) && error.fields.outcome === "unsent" && /before the request was sent/.test(error.message));
				assert.deepEqual(sent, ["hello:1", "exec:2"]);
			} finally {
				connection.close();
			}
		},
	],
	[
		"the connection reports connecting, connected, and lost with the reason, and closed only on close",
		async () => {
			const { connection, drop, statuses } = daemonAnswering(fullHello);
			try {
				assert.equal(statuses.length, 0);
				const session = await connection.session();
				assert.deepEqual(statuses, [{ kind: "connecting" }, { kind: "connected", session }]);
				drop("socket dropped");
				const last = statuses.at(-1);
				assert(last?.kind === "lost");
				assert.equal(last.reason, "disconnected");
			} finally {
				connection.close();
			}
			assert.deepEqual(statuses.at(-1), { kind: "closed" });
		},
	],
	[
		"a request outlives a link that goes down and comes back, and its answer still lands",
		async () => {
			const { connection, sent, drop, link, answer, statuses } = daemonAnswering(fullHello);
			try {
				const session = await connection.session();
				const inFlight = connection.request("exec", { command: "sleep 90" }, { session });
				const id = Number(sent.at(-1)?.split(":")[1]);
				link("reattaching");
				const down = statuses.at(-1);
				assert(down?.kind === "reattaching" && down.session === session);
				await settle(50);
				assert.equal(statuses.at(-1)?.kind, "reattaching");
				link("up");
				assert.deepEqual(statuses.at(-1), { kind: "connected", session });
				answer(id, { exitCode: 0 });
				assert.deepEqual((await inFlight).json, { exitCode: 0 });
				drop("pi-env exited");
				assert.equal(statuses.at(-1)?.kind, "lost");
			} finally {
				connection.close();
			}
		},
	],
];
