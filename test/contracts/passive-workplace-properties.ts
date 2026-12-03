import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import fc from "fast-check";
import { Workplaces } from "../../src/agent/workplaces.ts";
import { type Check, logged, settings } from "./setup.ts";

export const checks: Check[] = [
	[
		"property: passive container discovery never starts preparation or a bridge",
		async () => {
			const actions = fc.array(fc.constantFrom("list", "resolve", "containers"), { maxLength: 10 });
			await fc.assert(fc.asyncProperty(fc.constantFrom("docker", "podman", "nerdctl"), actions, async (engine, steps) => {
				const host = { id: "passive", address: "127.0.0.1", name: "Passive", os: "linux", arch: "x64", user: "person", home: "/home/person", engine } as const;
				const computer = `${host.id}:container`;
				const workplaces = new Workplaces({ ...settings, hosts: [host], computer }, {}, undefined, (folder) => ({ folder, computer }));
				const before = logged.length;
				try {
					assert.equal(workplaces.at("first")?.kind, "computer");
					for (const step of steps) {
						if (step === "list") workplaces.list();
						if (step === "resolve") workplaces.at("another");
						if (step === "containers") workplaces.containers();
					}
					await sleep(60);
					const events = logged.slice(before).filter(({ event, fields }) => event === "host.prepare" || (event.startsWith("egress.") && fields.engine === engine));
					assert.deepEqual(events, []);
				} finally {
					workplaces.close();
				}
			}), { seed: 26011, numRuns: 12, includeErrorInReport: true });
		},
	],
];
