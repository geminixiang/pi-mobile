import assert from "node:assert/strict";
import { fauxAssistantMessage, type TranscriptContext } from "@earendil-works/pi-ai";
import { spokenBlocks, spokenText } from "../../src/agent/spoken.ts";
import { openRuntime, turn } from "./fixtures.ts";
import type { Check } from "./setup.ts";

const LEAKED = "<thinking>Output was done-after-silence.</thinking>跑完了，輸出是 done-after-silence";

const answersIn = (context: TranscriptContext) =>
	context.messages.flatMap((message) => (message.role === "assistant" ? message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])) : []));

export const checks: Check[] = [
	[
		"thinking the model wrote into its visible answer is not sent back to it, so one leak does not get the rest of the conversation refused",
		async () => {
			const { runtime } = await openRuntime();
			try {
				const [bot] = await runtime.bots();
				assert(bot);
				await turn(runtime, bot.id, [fauxAssistantMessage(LEAKED)], "第一句");
				await turn(runtime, bot.id, [fauxAssistantMessage('<function_calls><invoke name="bash">')], "第二句");
				let seen: string[] = [];
				await turn(runtime, bot.id, [
					(context: TranscriptContext) => {
						seen = answersIn(context);
						return fauxAssistantMessage("好");
					},
				], "第三句");
				assert(seen.includes("跑完了，輸出是 done-after-silence"), `the answer's own words were not sent: ${JSON.stringify(seen)}`);
				assert(seen.every((text) => !text.includes("<thinking>") && !text.includes("<function_calls>")), `leaked markup was sent back: ${JSON.stringify(seen)}`);
			} finally {
				await runtime.close();
			}
		},
	],
	[
		"the transcript and the model history hide the same leaked markup and keep everything else",
		async () => {
			assert.equal(spokenText(LEAKED), "跑完了，輸出是 done-after-silence");
			assert.equal(spokenText("先說<thinking>算一下\n日期</thinking> 再說"), "先說再說");
			assert.equal(spokenText("<thinking_mode>interleaved</thinking_mode>"), "");
			assert.equal(spokenText("<thinking_mode>interleaved</thinking_mode>\n答案"), "答案");
			assert.equal(spokenText('<invoke name="bash">ls</invoke>'), "");
			assert.equal(spokenText("<function_calls>\n<invoke>"), "");
			assert.equal(spokenText("用 `<thinking>` 標籤包起來的文字"), "用 `<thinking>` 標籤包起來的文字");
			assert.equal(spokenText("普通的回答"), "普通的回答");
			const call = { type: "toolCall", id: "c1", name: "bash", arguments: {} };
			assert.deepEqual(spokenBlocks([{ type: "text", text: "<thinking>只想不說</thinking>" }, call, { type: "text", text: LEAKED }]), [call, { type: "text", text: "跑完了，輸出是 done-after-silence" }]);
		},
	],
];
