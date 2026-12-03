import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import fc from "fast-check";
import { Workspace } from "../../src/agent/sandbox/workspace.ts";
import type { Check } from "./setup.ts";

class TracedEnv extends NodeExecutionEnv {
	readonly timeouts: (number | undefined)[] = [];

	override exec(...args: Parameters<NodeExecutionEnv["exec"]>) {
		this.timeouts.push(args[1]?.timeout);
		return super.exec(...args);
	}
}

export const checks: Check[] = [
	[
		"property: workspace git operations give their real executor seconds, not milliseconds",
		async () => {
			const root = mkdtempSync(join(tmpdir(), "workspace-properties-"));
			try {
				execFileSync("git", ["init", "--quiet"], { cwd: root });
				const names = fc.string({ unit: fc.constantFrom("a", "甲", " ", "4"), maxLength: 20 });
				await fc.assert(fc.asyncProperty(names, fc.string({ minLength: 1, maxLength: 20 }), async (name, content) => {
					const path = `前${name}後.txt`;
					writeFileSync(join(root, path), content);
					const env = new TracedEnv({ cwd: root });
					const workspace = new Workspace(env, root, { git: true });
					assert((await workspace.status(root)).changes.length > 0);
					assert((await workspace.diff(root, { status: "??", path })).includes(`+${content}`));
					assert.deepEqual(env.timeouts, [30, 30]);
				}), { seed: 49174, numRuns: 8, includeErrorInReport: true });
			} finally {
				rmSync(root, { recursive: true });
			}
		},
	],
];
