import assert from "node:assert/strict";
import fc from "fast-check";
import { Workplaces } from "../../src/agent/workplaces.ts";
import { type Check, settings } from "./setup.ts";

export const checks: Check[] = [
	[
		"property: unchanged computer choices reuse the host and sandbox across bot lookups",
		async () => {
			const folders = fc.array(fc.string({ maxLength: 32 }), { minLength: 1, maxLength: 20 });
			fc.assert(fc.property(fc.constantFrom("direct", "container"), folders, (mode, ids) => {
				const host = { id: "stable", address: "stable.invalid", name: "Stable", os: "linux", arch: "x64", user: "person", home: "/home/person", engine: "docker" } as const;
				const computer = `${host.id}:${mode}`;
				const workplaces = new Workplaces({ ...settings, hosts: [host], computer }, {}, undefined, (folder) => ({ folder, computer }));
				try {
					const first = workplaces.at("first");
					assert(first?.kind === "computer");
					for (const id of ids) {
						const next = workplaces.at(id);
						assert(next?.kind === "computer");
						assert.equal(next.host, first.host, "an identical host must not restart preparation");
						assert.equal(next.sandbox, first.sandbox);
					}
				} finally {
					workplaces.close();
				}
			}), { seed: 678817, numRuns: 40, includeErrorInReport: true });
		},
	],
];
