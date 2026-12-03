import assert from "node:assert/strict";
import fc from "fast-check";
import { Type } from "typebox";
import { defineAppTool } from "../../src/agent/tools/common.ts";
import type { Check } from "./setup.ts";

export const checks: Check[] = [
	[
		"property: list arguments wrap plain strings into their sole required text field",
		async () => {
			const key = fc.constantFrom("sql", "query", "text", "line");
			const input = fc.array(fc.tuple(fc.string({ maxLength: 60 }), fc.boolean()), { minLength: 1, maxLength: 8 });
			fc.assert(fc.property(key, input, (field, rows) => {
				const tool = defineAppTool({
					name: "list_items",
					groups: "always",
					effect: "read",
					description: "Check a list with one required text field and optional metadata.",
					parameters: Type.Object({ items: Type.Array(Type.Object({ [field]: Type.String(), metadata: Type.Optional(Type.Array(Type.String())) })) }),
					execute: async () => ({ output: [] }),
				});
				assert.equal(typeof tool.prepareArguments, "function");
				const typed = rows.map(([text, structured]) => structured ? { [field]: text, metadata: ["kept"] } : { [field]: text });
				const sent = rows.map(([text, structured], index) => structured ? typed[index] : text);
				assert.deepEqual(tool.prepareArguments?.({ items: sent }), { items: typed });
			}), { seed: 3089414, numRuns: 48, includeErrorInReport: true });
		},
	],
];
