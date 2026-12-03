import assert from "node:assert/strict";
import fc from "fast-check";
import { directDescription } from "../../src/agent/sandbox/sandbox.ts";
import type { Check } from "./setup.ts";

export const checks: Check[] = [
	[
		"property: computer prompts direct screen reads to the screen tool, not a screenshot command",
		async () => {
			const identity = fc.string({ unit: fc.constantFrom("a", "x", "甲", "二", "4", "-"), minLength: 1, maxLength: 20 });
			fc.assert(fc.property(identity, identity, fc.constantFrom("darwin", "linux", "windows"), (name, user, os) => {
				const host = { name, user, os, arch: "arm64", home: "/home" } as const;
				const prompt = directDescription(host);
				assert(!prompt.includes("screencapture -x"), "the computer prompt still asks the bot to take a screenshot itself");
				assert(prompt.includes("computer_read_as_user") || prompt.includes("read_screen"));
			}), { seed: 32665, numRuns: 64, includeErrorInReport: true });
		},
	],
];
