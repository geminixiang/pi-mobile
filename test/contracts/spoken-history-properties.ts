import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxText, type TranscriptContext } from "@earendil-works/pi-ai";
import fc from "fast-check";
import { openRuntime, turn } from "./fixtures.ts";
import type { Check } from "./setup.ts";

export const checks: Check[] = [
	[
		"property: provider history retains spoken text, not leaked thinking or stray call closers",
		async () => {
			const { runtime } = await openRuntime();
			try {
				const [bot] = await runtime.bots();
				assert(bot);
				const tag = fc.constantFrom("thinking", "thinking_mode");
				const words = fc.string({ unit: fc.constantFrom("謎", "底", "a", "!", "é", "🧭", "\n"), minLength: 1, maxLength: 30 });
				await fc.assert(fc.asyncProperty(tag, words, words, words, async (name, before, after, hidden) => {
					const spoken = `開場${before}收尾${after}`;
					const wrapped = `開場${before}<${name}>${hidden}</${name}>收尾${after}`;
					await turn(runtime, bot.id, [fauxAssistantMessage([fauxText(wrapped), fauxText(`<${name}>\n${hidden}`), fauxText("</invoke>")])]);
					const observed = Promise.withResolvers<readonly string[]>();
					await turn(runtime, bot.id, [(context: TranscriptContext) => {
						const reply = context.messages.findLast((message) => message.role === "assistant");
						observed.resolve(reply?.content.flatMap((block) => block.type === "text" ? [block.text] : []) ?? []);
						return fauxAssistantMessage("收到");
					}]);
					const texts = await observed.promise;
					assert(texts.includes(spoken), `missing visible text ${JSON.stringify(spoken)}: ${JSON.stringify(texts)}`);
					assert(texts.every((text) => !text.includes(`<${name}>`) && text !== "</invoke>"), `leaked markup in ${JSON.stringify(texts)}`);
				}), { seed: 9472428, numRuns: 8, includeErrorInReport: true });
			} finally {
				await runtime.close();
			}
		},
	],
];
