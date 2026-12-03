import assert from "node:assert/strict";
import fc from "fast-check";
import { Workplaces } from "../../src/agent/workplaces.ts";
import { type Check, settings } from "./setup.ts";

export const checks: Check[] = [
	[
		"property: a stale computer choice never switches the bot to a different available host",
		async () => {
			const names = fc.string({ unit: fc.constantFrom("4", "a", "b", "-"), minLength: 1, maxLength: 20 });
			fc.assert(fc.property(names, names, fc.constantFrom("direct", "container"), (previous, remaining, mode) => {
				const choice = `old-${previous}:container`;
				const host = { id: `new-${remaining}`, address: "unused.invalid", name: "Replacement", os: "linux", arch: "x64", user: "person", home: "/home/person", engine: "docker" } as const;
				const computer = `${host.id}:${mode}`;
				const workplaces = new Workplaces({ ...settings, hosts: [host], computer }, {}, undefined, (folder) => ({ folder, computer: choice }));
				try {
					assert(workplaces.list().some((item) => item.key === computer), "the alternative computer must be available");
					assert.deepEqual(workplaces.at("bot"), { kind: "missing", key: choice });
				} finally {
					workplaces.close();
				}
			}), { seed: 21545, numRuns: 32, includeErrorInReport: true });
		},
	],
];
