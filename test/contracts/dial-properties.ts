import assert from "node:assert/strict";
import { createServer, type Socket } from "node:net";
import fc from "fast-check";
import { after } from "pi-mobile-base/time";
import { deviceDial } from "../../src/computer/commands.ts";
import { RESUME_LIMIT_MS, ResumableSocket } from "../../src/computer/resumable-socket.ts";
import { createTraffic } from "../../src/net/traffic.ts";
import type { Check } from "./setup.ts";

export const checks: Check[] = [
	[
		"property: a silent or unfinished WebSocket handshake hits its quiet limit and releases the TCP connection",
		async () => {
			const header = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n";
			await fc.assert(fc.asyncProperty(fc.integer({ min: 100, max: 180 }), fc.integer({ min: 0, max: header.length }), async (quietLimitMs, prefixLength) => {
				const accepted = Promise.withResolvers<Socket>();
				const released = Promise.withResolvers<void>();
				const server = createServer((connection) => {
					accepted.resolve(connection);
					connection.once("close", () => released.resolve());
					connection.once("data", () => {
						if (prefixLength) connection.write(header.slice(0, prefixLength));
						connection.resume();
					});
				});
				await new Promise<void>((resolve, reject) => {
					server.once("error", reject);
					server.listen(0, "127.0.0.1", resolve);
				});
				const bound = Promise.withResolvers<never>();
				const cancel = after(800, () => bound.reject(new Error("loopback handshake or socket cleanup did not finish")));
				try {
					const address = server.address();
					assert(address && typeof address === "object");
					const first = new URL(`ws://127.0.0.1:${address.port}/env`);
					const dialing = ResumableSocket.connect({
						...deviceDial,
						first,
						attach: () => first,
						quietLimitMs,
						resumeLimitMs: RESUME_LIMIT_MS,
						what: "computer",
						onMessage: () => undefined,
						onClose: () => undefined,
						traffic: createTraffic(),
					});
					await assert.rejects(Promise.race([dialing, bound.promise]), { message: `computer 沒有在 ${quietLimitMs / 1000} 秒內接上` });
					await Promise.race([Promise.all([accepted.promise, released.promise]), bound.promise]);
				} finally {
					cancel();
					server.close();
					void accepted.promise.then((socket) => socket.destroy());
				}
			}), { seed: 92419, numRuns: 6, includeErrorInReport: true });
		},
	],
];
