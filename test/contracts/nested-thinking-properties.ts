import assert from "node:assert/strict";
import { fauxAssistantMessage, type TranscriptContext } from "@earendil-works/pi-ai";
import fc from "fast-check";
import { spokenBlocks, spokenText } from "../../src/agent/spoken.ts";
import { openRuntime, turn } from "./fixtures.ts";
import type { Check } from "./setup.ts";

export const checks: Check[] = [
	[
		"property: nested and repeated thinking leaves only spoken words in messages and provider history",
		async () => {
			const { runtime } = await openRuntime();
			try {
				const [bot] = await runtime.bots();
				assert(bot);
				const tag = fc.constantFrom("thinking", "thinking_mode");
				const words = fc.string({ unit: fc.constantFrom("x", "機", "密"), minLength: 1, maxLength: 12 });
				await fc.assert(fc.asyncProperty(tag, words, fc.integer({ min: 1, max: 4 }), fc.oneof({ withCrossShrink: true }, fc.integer({ min: 2, max: 24 }), fc.constant(512)), async (outer, privateText, repeats, depth) => {
					const chain = Array.from({ length: depth }, (_, index) => index % 3 === 2 ? (outer === "thinking" ? "thinking_mode" : "thinking") : outer);
					const thought = chain.reduce((inside, name) => `<${name}>${inside}${privateText}</${name}>`, "");
					const answer = `${thought.repeat(repeats)}\n好了`;
					await turn(runtime, bot.id, [fauxAssistantMessage(answer)]);
					const observed = Promise.withResolvers<readonly string[]>();
					await turn(runtime, bot.id, [(context: TranscriptContext) => {
						const reply = context.messages.findLast((message) => message.role === "assistant");
						observed.resolve(reply?.content.flatMap((part) => part.type === "text" ? [part.text] : []) ?? []);
						return fauxAssistantMessage("收到");
					}]);
					const call = { type: "toolCall", id: "call", name: "bash", arguments: {} };
					assert.deepEqual({
						spoken: spokenText(answer),
						message: spokenBlocks([{ type: "text", text: answer }, call]),
						history: await observed.promise,
					}, { spoken: "好了", message: [{ type: "text", text: "好了" }, call], history: ["好了"] });
					assert.equal(spokenText(`${thought}<${outer}>\n${privateText}`), "");
					assert.equal(spokenText(`好了\n<${outer}>\n${privateText}`), "好了\n");
					assert.equal(spokenText(`好了\n<${outer}>${thought}${privateText}`), "好了\n");
				}), { seed: 9472428, numRuns: 12, includeErrorInReport: true });
			} finally {
				await runtime.close();
			}
		},
	],
];
