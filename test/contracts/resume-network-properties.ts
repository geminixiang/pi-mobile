import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import fc from "fast-check";
import { WebSocket, WebSocketServer } from "ws";
import { ResumableSocket } from "../../src/computer/resumable-socket.ts";
import { createTraffic } from "../../src/net/traffic.ts";
import type { Check } from "./setup.ts";

export const checks: Check[] = [
	[
		"property: going offline pauses dials and connectivity events cannot duplicate an unfinished attach",
		async () => {
			await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 8 }), async (changes) => {
				const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
				await new Promise<void>((resolve, reject) => {
					server.once("listening", resolve);
					server.once("error", reject);
				});
				const firstPeer = Promise.withResolvers<WebSocket>();
				server.once("connection", firstPeer.resolve);
				try {
					const listen = server.address();
					assert(listen && typeof listen === "object");
					const origin = `ws://127.0.0.1:${listen.port}`;
					const route = new EventTarget();
					let online = true;
					let dials = 0;
					const attached = Promise.withResolvers<void>();
					const socket = await ResumableSocket.connect({
						first: new URL("/initial", origin),
						attach: () => new URL("/attach", origin),
						network: {
							online: () => online,
							onChange: (listener) => {
								const forward = () => listener();
								route.addEventListener("change", forward);
								return () => route.removeEventListener("change", forward);
							},
						},
						open: async (url, _what, _onMessage, onClose) => {
							const reattach = url.pathname === "/attach";
							if (reattach) dials++;
							const link = new WebSocket(url);
							await new Promise<void>((resolve, reject) => {
								link.once("open", resolve);
								link.once("error", reject);
							});
							link.once("close", (_code, reason) => onClose(reason.toString() || undefined));
							if (reattach) attached.resolve();
							return { send: (data) => link.send(data), close: (code) => link.close(code) };
						},
						what: "loopback",
						onMessage: () => undefined,
						onClose: () => undefined,
						quietLimitMs: 3500,
						resumeLimitMs: 5000,
						traffic: createTraffic(),
					});
					try {
						online = false;
						(await firstPeer.promise).terminate();
						await sleep(1200);
						assert.equal(dials, 0, "there must be no reattach dial offline");
						online = true;
						route.dispatchEvent(new Event("change"));
						const ready = await Promise.race([attached.promise.then(() => true), sleep(800, false)]);
						assert(ready, "connectivity must trigger a reattach without waiting for backoff");
						await sleep(0);
						for (let index = 0; index < changes; index++) route.dispatchEvent(new Event("change"));
						assert.equal(dials, 1, "there must be only one attach before the peer replies");
					} finally {
						socket.close();
					}
				} finally {
					for (const peer of server.clients) peer.terminate();
					await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
				}
			}), { seed: 85231, numRuns: 4, includeErrorInReport: true });
		},
	],
];
