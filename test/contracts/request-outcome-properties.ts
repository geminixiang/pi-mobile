import assert from "node:assert/strict";
import { connect, createServer } from "node:net";
import { RemoteError } from "@earendil-works/pi-env";
import fc from "fast-check";
import { PhoneConnection } from "../../src/agent/sandbox/phone-connection.ts";
import type { Check } from "./setup.ts";

export const checks: Check[] = [
	[
		"property: a request cannot have an unknown outcome when the daemon closes before hello",
		async () => {
			const server = createServer((peer) => peer.once("data", () => peer.end()));
			await new Promise<void>((resolve, reject) => {
				server.once("error", reject);
				server.listen(0, "127.0.0.1", resolve);
			});
			try {
				const address = server.address();
				assert(address && typeof address === "object");
				await fc.assert(fc.asyncProperty(fc.constantFrom("exec", "read", "list"), fc.string({ maxLength: 32 }), async (operation, arg) => {
					const connection = new PhoneConnection({
						open: async (_token, handlers) => {
							const link = connect(address.port, "127.0.0.1");
							const opened = Promise.withResolvers<void>();
							link.once("error", opened.reject);
							link.once("connect", opened.resolve);
							link.once("close", () => handlers.onClose({ kind: "disconnected", message: "daemon closed before hello" }));
							link.on("data", handlers.onData);
							await opened.promise;
							return { send: (data) => void link.write(data), close: () => void link.destroy() };
						},
						onLog: () => undefined,
						onStatus: () => undefined,
					});
					try {
						await assert.rejects(connection.request(operation, { arg }), (error: unknown) => error instanceof RemoteError && error.fields.outcome === "unsent");
					} finally {
						connection.close();
					}
				}), { seed: 68849, numRuns: 10, includeErrorInReport: true });
			} finally {
				server.close();
			}
		},
	],
];
