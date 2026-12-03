import assert from "node:assert/strict";
import fc from "fast-check";
import { daemonStep } from "../../src/agent/sandbox/daemon-state.ts";
import type { Check } from "./setup.ts";

export const checks: Check[] = [
	[
		"property: every write after daemon termination fails with its original reason",
		async () => {
			const reasons = fc.string({ minLength: 1, maxLength: 48 });
			const payloads = fc.array(fc.uint8Array({ minLength: 1, maxLength: 128 }), { minLength: 1, maxLength: 12 });
			fc.assert(fc.property(reasons, reasons, payloads, fc.boolean(), (reason, later, writes, failedToOpen) => {
				const stopped = daemonStep({ kind: "opening", queued: [] }, { kind: failedToOpen ? "failed" : "end", reason });
				const repeated = daemonStep(stopped.state, { kind: "end", reason: later });
				assert.deepEqual(repeated.effects, [], "another end cannot emit a second loss");
				for (const data of writes) {
					const rejected = daemonStep(repeated.state, { kind: "write", data });
					assert.deepEqual(rejected.effects, [{ kind: "error", reason }]);
					assert.deepEqual(rejected.state, repeated.state);
				}
			}), { seed: 14611, numRuns: 32, includeErrorInReport: true });
		},
	],
];
