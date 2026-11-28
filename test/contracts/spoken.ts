import assert from "node:assert/strict";
import { type AssistantMessage, fauxAssistantMessage, fauxText, fauxToolCall, type TranscriptContext } from "@earendil-works/pi-ai";
import { isRetryableAssistantError } from "@earendil-works/pi-ai/utils/retry";
import type { EntryRecord } from "@earendil-works/pi-durable";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { retriedAttempts } from "../../src/agent/entries.ts";
import { spokenBlocks, spokenHistory, spokenText } from "../../src/agent/spoken.ts";
import { finalWord } from "../../src/triggers/runs.ts";
import { LEAKS, openRuntime, turn } from "./fixtures.ts";
import { type Check, faux, platform, settings, settle } from "./setup.ts";

const LEAKED = "<thinking>Output was done-after-silence.</thinking>跑完了，輸出是 done-after-silence";

const MEMORY = fauxToolCall("update_memory", { scope: "bot", new_text: "- fixture" });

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
				await turn(runtime, bot.id, [fauxAssistantMessage([fauxText(LEAKS.unclosedThinkingMode), MEMORY], { stopReason: "toolUse" }), fauxAssistantMessage("好")], "第一句");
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
	[
		"a reply that is only a tool call written as text, or that stops for a tool without calling one, comes back as an error the harness retries; any other reply comes back as it is",
		async () => {
			const heard = spokenHistory((await platform.models(settings, () => 0)).models);
			const asked = normalizeContext({ messages: [{ role: "user", content: "記一下", timestamp: 0 }] });
			const reply = (answer: AssistantMessage) => {
				faux.setResponses([answer]);
				return heard.completeSimple(faux.getModel(), asked);
			};
			const notMade = [
				fauxAssistantMessage(LEAKS.callAsText),
				fauxAssistantMessage(LEAKS.strayCloser, { stopReason: "toolUse" }),
				fauxAssistantMessage([fauxText(LEAKS.unclosedThinkingMode), fauxText(LEAKS.callAsText)]),
				fauxAssistantMessage(`${LEAKS.closedThinking.slice(0, LEAKS.closedThinking.indexOf("好"))}${LEAKS.callAsText}`),
			];
			for (const answer of notMade) {
				const got = await reply(answer);
				assert.equal(got.stopReason, "error", JSON.stringify(answer.content).slice(0, 80));
				assert(isRetryableAssistantError(got), `the harness would not retry: ${got.errorMessage}`);
				assert.deepEqual(got.content, answer.content, "the failed attempt keeps what the model wrote");
			}
			const kept = [
				fauxAssistantMessage("記好了"),
				fauxAssistantMessage(""),
				fauxAssistantMessage([fauxText(LEAKS.unclosedThinkingMode), MEMORY], { stopReason: "toolUse" }),
				fauxAssistantMessage(LEAKS.unclosedThinkingMode),
				fauxAssistantMessage(`呼叫長這樣：${LEAKS.callAsText}`),
				fauxAssistantMessage(LEAKS.callAsText, { stopReason: "length" }),
			];
			for (const answer of kept) {
				const got = await reply(answer);
				assert.equal(got.stopReason, answer.stopReason, JSON.stringify(answer.content).slice(0, 80));
				assert.equal(got.errorMessage, undefined);
			}
			faux.setResponses([fauxAssistantMessage(LEAKS.callAsText)]);
			const events: string[] = [];
			const stream = heard.streamSimple(faux.getModel(), asked);
			for await (const event of stream) events.push(event.type);
			assert.equal(events.at(-1), "error", "a streamed reply ends in the same error");
			assert.equal((await stream.result()).stopReason, "error");
		},
	],
	[
		"a turn whose first reply is a tool call written as text is answered again by itself: the call runs, the failed attempt folds into the retried line, and the report is the real answer",
		async () => {
			const { runtime } = await openRuntime();
			try {
				const [bot] = await runtime.bots();
				assert(bot);
				faux.setResponses([fauxAssistantMessage(LEAKS.callAsText), fauxAssistantMessage(MEMORY, { stopReason: "toolUse" }), fauxAssistantMessage("記好了")]);
				const controller = await runtime.openConversation(bot.id);
				const shown: { entries: readonly EntryRecord[] } = { entries: [] };
				const unwatch = controller.subscribe((view) => (shown.entries = view.entries));
				await controller.send([{ type: "text", text: "記一下" }]);
				const replies = () => shown.entries.filter((entry) => entry.kind === "pi.assistant");
				for (let waited = 0; waited < 80 && replies().length < 3; waited++) await settle(100);
				unwatch();
				controller.dispose();
				const [failed, ...rest] = replies();
				assert.equal(rest.length, 2, `the turn ended after ${rest.length + 1} replies instead of trying again`);
				const attempt = failed?.model?.[0];
				assert(attempt?.role === "assistant" && attempt.stopReason === "error" && isRetryableAssistantError(attempt), `the first reply was kept as an answer: ${JSON.stringify(attempt).slice(0, 120)}`);
				assert.match((await runtime.memories.read({ kind: "bot", id: bot.id })).text, /fixture/, "the retried reply's tool call ran");
				assert(failed && retriedAttempts(shown.entries, false).has(failed), "the failed attempt is not shown as a retried one");
				assert.equal(finalWord(shown.entries).headline, "記好了");
			} finally {
				await runtime.close();
			}
		},
	],
];
