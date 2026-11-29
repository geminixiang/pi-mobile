import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxText, fauxToolCall, type TranscriptContext } from "@earendil-works/pi-ai";
import { spokenText } from "../../src/agent/spoken.ts";
import { LEAKS, openRuntime, turn } from "./fixtures.ts";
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
		},
	],
	[
		"a thinking tag the model opened and never closed takes its text block with it, a stray call closer goes, and a closed one loses only the thinking",
		async () => {
			for (const leak of ["unclosedThinkingMode", "unclosedThinking", "glyphThenUnclosed", "bareOpening", "strayCloser", "callAsText"] as const) assert.equal(spokenText(LEAKS[leak]), "", leak);
			assert.equal(spokenText(LEAKS.closedThinking), "好，我先把 repo clone 下來看看。");
			assert.equal(spokenText(LEAKS.closedThinkingMode), "好，我先把 repo 抓下來看看（約 1–2 分鐘）。");
			for (const kept of ["標籤寫成 <thinking> 就會被當成思考", "第一行\n<thinking> 這個標籤後面還有字", "結尾的標籤是 </invoke>，前面要有開頭"]) assert.equal(spokenText(kept), kept);
		},
	],
	[
		"an unclosed thinking tag is not sent back to the model, and the tool call beside it still is",
		async () => {
			const { runtime } = await openRuntime();
			try {
				const [bot] = await runtime.bots();
				assert(bot);
				await turn(runtime, bot.id, [fauxAssistantMessage([fauxText(LEAKS.unclosedThinkingMode), fauxToolCall("update_memory", { scope: "bot", new_text: "- fixture" })], { stopReason: "toolUse" }), fauxAssistantMessage("好")], "第一句");
				let answers: string[] = [];
				let calls: string[] = [];
				await turn(runtime, bot.id, [
					(context: TranscriptContext) => {
						answers = answersIn(context);
						calls = context.messages.flatMap((message) => (message.role === "assistant" ? message.content.flatMap((part) => (part.type === "toolCall" ? [part.name] : [])) : []));
						return fauxAssistantMessage("好");
					},
				], "第二句");
				assert(answers.every((text) => !text.includes("<thinking_mode>")), `the unclosed tag was sent back: ${JSON.stringify(answers)}`);
				assert.deepEqual(calls, ["update_memory"], "the tool call beside the leak is still in the history");
			} finally {
				await runtime.close();
			}
		},
	],
];
