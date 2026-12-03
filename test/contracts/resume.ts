import assert from "node:assert/strict";
import { createServer, type Socket } from "node:net";
import type { Link, RawMessage } from "../../src/computer/resumable-link.ts";
import { type OpenRaw, RESUME_LIMIT_MS, type RawSocket, ResumableSocket } from "../../src/computer/resumable-socket.ts";
import { deviceDial, holdSocket } from "../../src/computer/commands.ts";
import { watchLinkNetwork } from "../../src/net/network.ts";
import type { NetworkChange } from "../../src/plugins/system.ts";
import { type Check, logged } from "./setup.ts";
import wire from "../../host/protocol.json" with { type: "json" };
import { sleep } from "pi-mobile-base/time";
import { createTraffic } from "../../src/net/traffic.ts";
import { nextChange } from "./fixtures.ts";

type Fake = RawSocket & { url: URL; sent: (string | Uint8Array)[]; deliver(data: RawMessage): void; drop(reason?: string): void; closed: boolean; closeCode: number | undefined };

function fakeOpener() {
	const sockets: Fake[] = [];
	const open: OpenRaw = async (url, _what, onMessage, onClose) => {
		if (url.searchParams.get("fail") === "1") throw new Error("unreachable");
		const socket: Fake = {
			url,
			sent: [],
			closed: false,
			closeCode: undefined,
			send: (data) => socket.sent.push(data),
			close: (code) => {
				socket.closed = true;
				socket.closeCode = code;
			},
			deliver: (data) => onMessage(data),
			drop: (reason) => onClose(reason),
		};
		sockets.push(socket);
		return socket;
	};
	return { open, sockets };
}


async function opened(opener: ReturnType<typeof fakeOpener>, index: number): Promise<Fake> {
	for (let waited = 0; waited < 5000; waited += 20) {
		const socket = opener.sockets[index];
		if (socket) return socket;
		await sleep(20);
	}
	throw new Error(`socket ${index} never opened`);
}

function fakeNetwork() {
	const listeners = new Set<() => void>();
	let online = true;
	return {
		online: () => online,
		onChange: (listener: () => void) => {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},
		set(next: boolean) {
			online = next;
			for (const listener of listeners) listener();
		},
	};
}

async function connect(opener: { open: OpenRaw }, network = fakeNetwork(), resumeLimitMs = RESUME_LIMIT_MS, traffic = createTraffic()) {
	const links: Link[] = [];
	const received: RawMessage[] = [];
	let closedWith: string | undefined | null = null;
	const socket = await ResumableSocket.connect({
		quietLimitMs: 400,
		first: new URL("ws://computer/env?token=t"),
		attach: (have) => new URL(`ws://computer/env?attach=t&received=${have}`),
		open: opener.open,
		what: "computer",
		onMessage: (data) => received.push(data),
		onClose: (failure) => {
			closedWith = failure.message;
		},
		onLink: (link) => links.push(link),
		network,
		resumeLimitMs,
		traffic,
	});
	return { socket, links, received, closed: () => closedWith };
}

export const checks: Check[] = [
	[
		"the socket to the computer counts the bytes that cross it each way, including what it sends again after reattaching",
		async () => {
			const opener = fakeOpener();
			const traffic = createTraffic(5000);
			const { socket } = await connect(opener, fakeNetwork(), RESUME_LIMIT_MS, traffic);
			const first = await opened(opener, 0);
			socket.send("one");
			socket.send(new Uint8Array([1, 2]));
			first.deliver("電腦");
			first.deliver(new ArrayBuffer(4));
			first.drop(undefined);
			socket.send("three");
			const second = await opened(opener, 1);
			second.deliver(JSON.stringify({ received: 1 }));
			socket.close();
			await nextChange(traffic);
			const up = 3 + 2 + 2 + 5;
			const down = 6 + 4 + '{"received":1}'.length;
			assert.deepEqual(traffic.rates(), { up: up / 5, down: down / 5 });
		},
	],
	[
		"a dropped socket comes back with the messages each side missed, and only those",
		async () => {
			const opener = fakeOpener();
			const { socket, links, received, closed } = await connect(opener);
			const first = opener.sockets[0];
			assert(first);
			socket.send("one");
			socket.send("two");
			first.deliver("from computer 1");
			first.deliver("from computer 2");
			first.drop(undefined);
			assert.deepEqual(links, ["reattaching"]);
			socket.send("three");
			assert.deepEqual(first.sent, ["one", "two"]);
			await sleep(1200);
			const second = opener.sockets[1];
			assert(second, "no attach attempt after a second");
			assert.equal(second.url.searchParams.get("attach"), "t");
			assert.equal(second.url.searchParams.get("received"), "2");
			second.deliver(JSON.stringify({ received: 1 }));
			assert.deepEqual(second.sent, ["two", "three"]);
			assert.deepEqual(links, ["reattaching", "up"]);
			second.deliver("from computer 3");
			assert.deepEqual(received, ["from computer 1", "from computer 2", "from computer 3"]);
			socket.send("four");
			assert.deepEqual(second.sent, ["two", "three", "four"]);
			assert.equal(closed(), null);
			socket.close();
			assert(second.closed);
		},
	],
	[
		"a close with a reason is final, and a failed attach is retried until one answers",
		async () => {
			const opener = fakeOpener();
			const { socket, links, closed } = await connect(opener);
			const first = opener.sockets[0];
			assert(first);
			first.drop(undefined);
			await sleep(1200);
			const second = opener.sockets[1];
			assert(second);
			second.drop(undefined);
			await sleep(2200);
			const third = opener.sockets[2];
			assert(third, "no second attach attempt");
			third.deliver(JSON.stringify({ received: 0 }));
			assert.deepEqual(links, ["reattaching", "up"]);
			third.drop("no such session");
			assert.equal(closed(), "no such session");
			socket.send("after");
			await sleep(1200);
			assert.equal(opener.sockets.length, 3);
		},
	],
	[
		"a socket that looks alive but stays quiet past the limit is dropped and attached again",
		async () => {
			const opener = fakeOpener();
			const { socket, links } = await connect(opener);
			const first = opener.sockets[0];
			assert(first);
			first.deliver("a");
			await sleep(200);
			first.deliver("b");
			await sleep(300);
			assert(!first.closed);
			assert.deepEqual(links, []);
			await sleep(400);
			assert(first.closed);
			assert.equal(first.closeCode, undefined);
			assert.deepEqual(links, ["reattaching"]);
			const second = await opened(opener, 1);
			assert.equal(second.url.searchParams.get("received"), "2");
			await sleep(50);
			second.deliver(JSON.stringify({ received: 0 }));
			assert.deepEqual(links, ["reattaching", "up"]);
			socket.close();
		},
	],
	[
		"closing on purpose tells the computer to end the session",
		async () => {
			const opener = fakeOpener();
			const { socket } = await connect(opener);
			socket.close();
			assert.equal(opener.sockets[0]?.closeCode, 1000);
		},
	],
	[
		"an attach the computer never answers is given up and tried again",
		async () => {
			const opener = fakeOpener();
			const { socket, links } = await connect(opener);
			opener.sockets[0]?.drop();
			const silent = await opened(opener, 1);
			await sleep(600);
			assert(silent.closed);
			assert.equal(silent.closeCode, undefined);
			const next = await opened(opener, 2);
			next.deliver(JSON.stringify({ received: 0 }));
			assert.deepEqual(links, ["reattaching", "up"]);
			socket.close();
		},
	],
	[
		"while the phone is offline it waits without trying, and reattaches as soon as the network is back",
		async () => {
			const opener = fakeOpener();
			const network = fakeNetwork();
			const { socket, links, closed } = await connect(opener, network);
			const first = opener.sockets[0];
			assert(first);
			first.deliver("from computer 1");
			network.set(false);
			first.drop(undefined);
			assert.deepEqual(links, ["offline"]);
			await sleep(1500);
			assert.equal(opener.sockets.length, 1, "it tried to reattach with no network");
			const back = Date.now();
			network.set(true);
			const second = await opened(opener, 1);
			assert(Date.now() - back < 300, "it waited for the next retry instead of reattaching when the network came back");
			await sleep(50);
			second.deliver(JSON.stringify({ received: 0 }));
			assert.deepEqual(links, ["offline", "reattaching", "up"]);
			assert.equal(closed(), null);
			socket.close();
		},
	],
	[
		"time without a network does not count toward giving up",
		async () => {
			const opener = fakeOpener();
			const network = fakeNetwork();
			const { socket, links, closed } = await connect(opener, network, 300);
			const first = opener.sockets[0];
			assert(first);
			network.set(false);
			first.drop(undefined);
			await sleep(700);
			network.set(true);
			const second = await opened(opener, 1);
			await sleep(50);
			second.deliver(JSON.stringify({ received: 0 }));
			assert.equal(closed(), null, `it gave up while offline: ${closed()}`);
			assert.deepEqual(links, ["offline", "reattaching", "up"]);
			socket.close();
		},
	],
	[
		"computer links share a native watcher and resume using its notification even if the foreground network stays offline",
		async () => {
			const active = Promise.withResolvers<(change: NetworkChange) => void>();
			const ended = Promise.withResolvers<void>();
			const fallback = fakeNetwork();
			fallback.set(false);
			let subscriptions = 0;
			const network = watchLinkNetwork(fallback, async (change) => {
				subscriptions++;
				active.resolve(change);
				return async () => ended.resolve();
			});
			const opener = fakeOpener();
			const reach = { address: "100.64.0.10", key: "fixture-pairing-key" };
			const handlers = { onMessage: () => undefined, onClose: () => undefined };
			const first = await holdSocket(reach, "fixture", "/env", { token: "fixture-session-token" }, "fixture-session-token", { open: opener.open, network }, handlers);
			const other = await holdSocket(reach, "fixture", "/env", { token: "other" }, "other", { open: opener.open, network }, handlers);
			try {
				const change = await active.promise;
				assert.equal(subscriptions, 1);
				other.close();
				const initial = await opened(opener, 0);
				const link = initial.url.searchParams.get(wire.linkParam);
				assert(link && link !== initial.url.searchParams.get("token"));
				change({ online: false, transport: "none" });
				initial.drop();
				change({ online: true, transport: "cellular" });
				const resumed = await opened(opener, 2);
				assert.equal(resumed.url.searchParams.get(wire.linkParam), link);
				await sleep(0);
				resumed.deliver(JSON.stringify({ received: 0 }));
				const events = logged.filter(({ event, fields }) => event === "host.resume" && fields.link === link).map(({ fields }) => fields);
				assert.deepEqual(events.map(({ state }) => state), ["dial", "network", "offline", "dropped", "network", "dial", "attached"]);
				assert.deepEqual(events.filter(({ state }) => state === "network").map(({ transport }) => transport), ["none", "cellular"]);
				assert(!JSON.stringify(events).includes("fixture-"), "connection log leaked the pairing key or token");
			} finally {
				first.close();
				other.close();
			}
			await ended.promise;
		},
	],
	[
		"a refused reattach logs the named final outcome with the dial's diagnostic ID",
		async () => {
			const opener = fakeOpener();
			const network = fakeNetwork();
			const ended = Promise.withResolvers<string>();
			const socket = await holdSocket({ address: "100.64.0.10", key: "fixture" }, "fixture", "/env", { token: "fixture" }, "fixture", { open: opener.open, network }, {
				onMessage: () => undefined,
				onClose: (failure) => ended.resolve(failure.kind),
			});
			try {
				const initial = await opened(opener, 0);
				initial.drop();
				network.set(true);
				const attach = await opened(opener, 1);
				await sleep(0);
				attach.drop("no such session");
				assert.equal(await ended.promise, "session_gone");
				const link = attach.url.searchParams.get(wire.linkParam);
				assert.deepEqual(logged.filter(({ event, fields }) => event === "host.resume" && fields.link === link).at(-1)?.fields, { link, state: "ended", outcome: "session_gone" });
			} finally {
				socket.close();
			}
		},
	],
	[
		"an online transport change during an attach retries on the new path as soon as the old dial fails",
		async () => {
			const opener = fakeOpener();
			const network = fakeNetwork();
			const dialing = Promise.withResolvers<void>();
			const oldPath = Promise.withResolvers<RawSocket>();
			const retried = Promise.withResolvers<void>();
			let attaches = 0;
			const open: OpenRaw = (url, ...args) => {
				if (url.searchParams.has("attach")) {
					if (++attaches === 1) {
						dialing.resolve();
						return oldPath.promise;
					}
					retried.resolve();
				}
				return opener.open(url, ...args);
			};
			const { socket } = await connect({ open }, network);
			try {
				(await opened(opener, 0)).drop();
				await dialing.promise;
				network.set(true);
				assert.equal(attaches, 1, "a transport event must not start a concurrent dial");
				oldPath.reject(new Error("old path lost"));
				assert.equal(await Promise.race([retried.promise.then(() => "reattaching"), sleep(500).then(() => "backoff")]), "reattaching");
			} finally {
				socket.close();
			}
		},
	],
	[
		"coming back to the foreground reattaches right away instead of waiting out the backoff",
		async () => {
			const opener = fakeOpener();
			const network = fakeNetwork();
			const { socket } = await connect(opener, network);
			const first = opener.sockets[0];
			assert(first);
			first.drop(undefined);
			await sleep(100);
			const shown = Date.now();
			network.set(true);
			const second = await opened(opener, 1);
			assert(Date.now() - shown < 300, "it waited for the scheduled retry after the app came back");
			await sleep(50);
			second.deliver(JSON.stringify({ received: 0 }));
			socket.close();
		},
	],
	[
		"a first dial the computer never answers fails within the quiet limit with a named error, and a socket that opens after that is closed for good",
		async () => {
			const late = Promise.withResolvers<RawSocket>();
			const closes: (number | undefined)[] = [];
			const started = Date.now();
			const connecting = ResumableSocket.connect({
				quietLimitMs: 400,
				first: new URL("ws://computer/env?token=t"),
				attach: (have) => new URL(`ws://computer/env?attach=t&received=${have}`),
				open: () => late.promise,
				what: "computer",
				onMessage: () => undefined,
				onClose: () => undefined,
				network: fakeNetwork(),
				resumeLimitMs: RESUME_LIMIT_MS,
				traffic: createTraffic(),
			});
			await assert.rejects(Promise.race([connecting, sleep(2000).then(() => "still dialing after 2 s")]), /computer 沒有在 0\.4 秒內接上/);
			assert(Date.now() - started < 1000, `it took ${Date.now() - started} ms`);
			late.resolve({ send: () => undefined, close: (code) => closes.push(code) });
			await sleep(0);
			assert.deepEqual(closes, [1000], "a socket that opens after the phone gave up must end its session on the computer");
		},
	],
	[
		"an attach dial the computer never answers is given up after the quiet limit and dialed again, and if it opens later it is dropped without ending the held session",
		async () => {
			const opener = fakeOpener();
			const late = Promise.withResolvers<RawSocket>();
			const closes: (number | undefined)[] = [];
			let attaches = 0;
			const open: OpenRaw = (url, ...args) => {
				if (url.searchParams.has("attach") && attaches++ === 0) return late.promise;
				return opener.open(url, ...args);
			};
			const { socket, links } = await connect({ open });
			opener.sockets[0]?.drop();
			const next = await opened(opener, 1);
			assert.equal(next.url.searchParams.get("attach"), "t");
			next.deliver(JSON.stringify({ received: 0 }));
			assert.deepEqual(links, ["reattaching", "up"]);
			late.resolve({ send: () => undefined, close: (code) => closes.push(code) });
			await sleep(0);
			assert.deepEqual(closes, [undefined]);
			assert(!next.closed);
			socket.close();
		},
	],
	[
		"the device's WebSocket that is still connecting when the dial gives up is aborted, so it holds no connection to the computer",
		async () => {
			const accepted: Socket[] = [];
			const ended = Promise.withResolvers<void>();
			const server = createServer((connection) => {
				accepted.push(connection);
				connection.resume();
				connection.on("close", () => ended.resolve());
			});
			await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
			const address = server.address();
			assert(address && typeof address === "object");
			try {
				const giveUp = new AbortController();
				const dial = deviceDial.open(new URL(`ws://127.0.0.1:${address.port}/env`), "computer", () => undefined, () => undefined, giveUp.signal);
				await sleep(200);
				assert.equal(accepted.length, 1, "the WebSocket never reached the fake computer");
				giveUp.abort();
				await assert.rejects(Promise.race([dial, sleep(2000).then(() => "still connecting after 2 s")]));
				assert.equal(await Promise.race([ended.promise.then(() => "closed"), sleep(2000).then(() => "still open")]), "closed");
			} finally {
				for (const connection of accepted) connection.destroy();
				server.close();
			}
		},
	],
	[
		"the phone gives up reattaching before the computer lets the held session go, so a phone that comes back in time finds it",
		async () => {
			assert(RESUME_LIMIT_MS < wire.holdMinutes * 60_000, `the phone tries for ${RESUME_LIMIT_MS / 60_000} min but the computer holds for ${wire.holdMinutes} min`);
		},
	],
];
