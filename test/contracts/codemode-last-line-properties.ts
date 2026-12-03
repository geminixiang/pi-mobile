import assert from "node:assert/strict";
import fc from "fast-check";
import { returnLast } from "../../src/agent/codemode.ts";
import type { Check } from "./setup.ts";

export const checks: Check[] = [
	[
		"property: a line of Code Mode expressions executes every expression and returns the last one",
		async () => {
			const values = fc.array(fc.integer({ min: -100, max: 100 }), { minLength: 2, maxLength: 12 });
			fc.assert(fc.property(values, fc.constantFrom(";", "; ", ";\t"), fc.boolean(), (expected, separator, trailing) => {
				const recorded: number[] = [];
				const line = expected.map((value) => `record(${value})`).join(separator) + (trailing ? ";" : "");
				const actual: unknown = new Function("record", returnLast(line))((value: number) => {
					recorded.push(value);
					return value;
				});
				assert.deepEqual(recorded, expected);
				assert.equal(actual, expected.at(-1));
			}), { seed: 29965, numRuns: 64, includeErrorInReport: true });
		},
	],
];
