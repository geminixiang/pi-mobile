import assert from "node:assert/strict";
import fc from "fast-check";
import { fetchModelIds } from "../../src/agent/models.ts";
import type { Check } from "./setup.ts";

const refused = /不透過明文 HTTP/;
const offline = /contracts run offline/;

export const checks: Check[] = [
	[
		"property: credentialed public model discovery refuses HTTP before transport",
		async () => {
			const labels = fc.string({ unit: fc.constantFrom("a", "b", "5", "8"), minLength: 1, maxLength: 12 });
			await fc.assert(fc.asyncProperty(labels, fc.integer({ min: 1024, max: 65535 }), fc.string({ minLength: 1, maxLength: 32 }), async (label, port, credential) => {
				const host = `${label}.example.test:${port}`;
				await assert.rejects(fetchModelIds(`http://${host}`, credential), refused);
				await assert.rejects(fetchModelIds(`http://${host}`, ""), offline);
				await assert.rejects(fetchModelIds(`https://${host}`, credential), offline);
			}), { seed: 9560186, numRuns: 24, includeErrorInReport: true });
		},
	],
];
