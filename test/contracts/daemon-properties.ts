import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { RemoteError } from "@earendil-works/pi-env";
import fc from "fast-check";
import { after } from "pi-mobile-base/time";
import { PhoneConnection, type ConnectionStatus } from "../../src/agent/sandbox/phone-connection.ts";
import type { Check } from "./setup.ts";

export const checks: Check[] = [
	[
		"property: a daemon process that exits without hello fails startup with its actual exit reason",
		async () => {
			await fc.assert(fc.asyncProperty(fc.string({ maxLength: 32 }), fc.integer({ min: 1, max: 125 }), async (banner, exitCode) => {
				const statuses: ConnectionStatus[] = [];
				const expected = `daemon exited (${exitCode})`;
				const connection = new PhoneConnection({
					open: async (_token, handlers) => {
						const started = Promise.withResolvers<void>();
						const child = spawn(process.execPath, ["-e", "process.stdout.write(process.argv[1], () => process.exit(Number(process.argv[2])))", "--", banner, String(exitCode)]);
						child.once("spawn", started.resolve);
						child.once("error", started.reject);
						child.stdout.on("data", handlers.onData);
						child.stdin.on("error", () => child.stdin.destroy());
						child.once("close", (code, signal) => handlers.onClose({ kind: "disconnected", message: `daemon exited (${code ?? signal})` }));
						await started.promise;
						return {
							send: (data) => {
								if (!child.stdin.destroyed) child.stdin.write(data);
							},
							close: () => {
								if (child.exitCode === null && child.signalCode === null) child.kill();
							},
						};
					},
					onLog: () => undefined,
					onStatus: (status) => statuses.push(status),
				});
				const bound = Promise.withResolvers<never>();
				const cancel = after(700, () => bound.reject(new Error("info still pending after daemon exit")));
				try {
					await assert.rejects(Promise.race([connection.info(), bound.promise]), (error: unknown) => error instanceof RemoteError && error.fields.lost === true && error.message.includes(expected));
					assert.equal(statuses.some((status) => status.kind === "connected"), false);
				} finally {
					cancel();
					connection.close();
				}
			}), { seed: 679140, numRuns: 8, includeErrorInReport: true });
		},
	],
];
