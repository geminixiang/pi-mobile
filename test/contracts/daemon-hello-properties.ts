import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { localDaemon, RemoteError } from "@earendil-works/pi-env";
import fc from "fast-check";
import { PhoneConnection } from "../../src/agent/sandbox/phone-connection.ts";
import type { Check } from "./setup.ts";

export const checks: Check[] = [
	[
		"property: malformed fields in a real pi-env hello fail before remote info is trusted",
		async () => {
			await fc.assert(fc.asyncProperty(fc.constantFrom("os", "pid", "driveCwds", "cwd", "version"), fc.constantFrom(null, []), async (field, invalid) => {
				const connection = new PhoneConnection({
					open: async (token, handlers) => {
						const child = spawn(localDaemon(), ["serve", "--token", token]);
						const started = Promise.withResolvers<void>();
						child.once("spawn", started.resolve);
						child.once("error", started.reject);
						child.once("close", (code) => handlers.onClose({ kind: "disconnected", message: `daemon exited (${code})` }));
						child.stdin.on("error", () => child.stdin.destroy());
						let pending = Buffer.alloc(0);
						let greeting = true;
						const corruptHello = (data: Buffer) => {
							pending = Buffer.concat([pending, data]);
							if (greeting) {
								const end = pending.indexOf(10) + 1;
								if (end === 0) return;
								handlers.onData(pending.subarray(0, end));
								pending = pending.subarray(end);
								greeting = false;
							}
							if (pending.length < 13 || pending.length < pending.readUInt32BE(0) + 4) return;
							const jsonEnd = 13 + pending.readUInt32BE(9);
							const json = JSON.parse(pending.toString("utf8", 13, jsonEnd));
							const meta = Buffer.from(JSON.stringify({ ...json, [field]: invalid }));
							const header = Buffer.from(pending.subarray(0, 13));
							header.writeUInt32BE(9 + meta.length, 0);
							header.writeUInt32BE(meta.length, 9);
							child.stdout.off("data", corruptHello);
							child.stdout.on("data", handlers.onData);
							handlers.onData(Buffer.concat([header, meta, pending.subarray(jsonEnd)]));
						};
						child.stdout.on("data", corruptHello);
						await started.promise;
						return {
							send: (data) => { if (!child.stdin.destroyed) child.stdin.write(data); },
							close: () => { if (child.exitCode === null && child.signalCode === null) child.kill(); },
						};
					},
					onLog: () => undefined,
					onStatus: () => undefined,
				});
				try {
					await assert.rejects(connection.info(), (error: unknown) => error instanceof RemoteError && error.fields.lost === true && error.message.includes(field));
				} finally {
					connection.close();
				}
			}), { seed: 3812366, numRuns: 10, includeErrorInReport: true });
		},
	],
];
