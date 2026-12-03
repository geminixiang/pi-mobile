import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { isRetryableAssistantError } from "@earendil-works/pi-ai/utils/retry";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import fc from "fast-check";
import { spokenHistory } from "../../src/agent/spoken.ts";
import { type Check, faux, platform, settings } from "./setup.ts";

export const checks: Check[] = [
	[
		"property: a textual tool call is retryable, but a real call or an explanation is not",
		async () => {
			const models = spokenHistory((await platform.models(settings, () => 0)).models);
			const asked = normalizeContext({ messages: [{ role: "user", content: "記一下", timestamp: 0 }] });
			const whitespace = fc.constantFrom("", " ", "\t", "\n");
			const name = fc.string({ unit: fc.constantFrom("a", "b", "c", "_", "0"), minLength: 1, maxLength: 20 });
			await fc.assert(fc.asyncProperty(name, whitespace, fc.boolean(), async (tool, space, wrapped) => {
				const invoke = `<invoke name="${tool}"></invoke>`;
				const markup = wrapped ? `${space}<function_calls>\n${invoke}\n</function_calls>` : `${space}${invoke}`;
				const answer = fauxAssistantMessage(markup);
				faux.setResponses([answer]);
				const result = await models.completeSimple(faux.getModel(), asked);
				assert.equal(result.stopReason, "error");
				assert(isRetryableAssistantError(result));
				assert.deepEqual(result.content, answer.content);

				faux.setResponses([answer]);
				const stream = models.streamSimple(faux.getModel(), asked);
				const events: string[] = [];
				for await (const event of stream) events.push(event.type);
				assert.equal(events.at(-1), "error");
				assert(isRetryableAssistantError(await stream.result()));

				for (const kept of [fauxAssistantMessage(`格式是：${markup}`), fauxAssistantMessage([fauxText(markup), fauxToolCall(tool, {})], { stopReason: "toolUse" })]) {
					faux.setResponses([kept]);
					const response = await models.completeSimple(faux.getModel(), asked);
					assert.equal(response.stopReason, kept.stopReason);
					assert.deepEqual(response.content, kept.content);
				}
			}), { seed: 33299, numRuns: 12, includeErrorInReport: true });
		},
	],
];
