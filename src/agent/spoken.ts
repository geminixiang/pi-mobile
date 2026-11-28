import type { AssistantMessage, AssistantMessageEventStream, Context, Message, Models } from "@earendil-works/pi-ai";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";

const THOUGHT = /<(thinking|thinking_mode)>[\s\S]*?<\/\1>\s*/g;
const THOUGHT_OPENINGS = ["<thinking>", "<thinking_mode>"];
const CALL_MARKUP = /^\s*(<invoke name=|<function_calls>)/;
const CALL_CLOSER = "</invoke>";
// why: pi-durable retries only an error whose message pi-ai's isRetryableAssistantError knows, and "ended without" is one of its patterns; the words before it are what the user reads on the retried line
const CALL_NOT_MADE = "模型把工具呼叫寫成了文字，沒有執行 (the reply ended without a tool call)";

export function spokenText(text: string): string {
	const said = text.replace(THOUGHT, "");
	return isCallMarkup(said) || opensThought(said) ? "" : said;
}

const isCallMarkup = (said: string) => CALL_MARKUP.test(said) || said.trim() === CALL_CLOSER;

function opensThought(said: string): boolean {
	const [firstLine = ""] = said.trimStart().split("\n");
	return THOUGHT_OPENINGS.some((tag) => firstLine.trimEnd().endsWith(tag));
}

export function spokenBlocks<Block extends { type: string }>(content: readonly Block[]): Block[] {
	return content.flatMap((block): Block[] => {
		if (block.type !== "text" || !("text" in block) || typeof block.text !== "string") return [block];
		const text = spokenText(block.text);
		if (text === block.text) return [block];
		return text.trim() ? [{ ...block, text }] : [];
	});
}

function spoken(message: Message): Message {
	if (message.role !== "assistant") return message;
	const content = spokenBlocks(message.content);
	return content.length === message.content.length && content.every((block, index) => block === message.content[index]) ? message : { ...message, content };
}

const said = (context: Context): Context => ({ ...context, messages: context.messages.map(spoken) });

export function spokenHistory(models: Models): Models {
	const stream: Models["stream"] = (model, context, options) => withCallsMade(models.stream(model, said(context), options));
	const complete: Models["complete"] = (model, context, options) => models.complete(model, said(context), options).then(orNotMade);
	const streamSimple: Models["streamSimple"] = (model, context, options) => withCallsMade(models.streamSimple(model, said(context), options));
	const completeSimple: Models["completeSimple"] = (model, context, options) => models.completeSimple(model, said(context), options).then(orNotMade);
	const wrapped: Models = Object.create(models);
	return Object.defineProperties(wrapped, { stream: { value: stream }, complete: { value: complete }, streamSimple: { value: streamSimple }, completeSimple: { value: completeSimple } });
}

function withCallsMade(reply: AssistantMessageEventStream): AssistantMessageEventStream {
	const heard = createAssistantMessageEventStream();
	void (async () => {
		for await (const event of reply) heard.push(event.type === "done" && callNotMade(event.message) ? { type: "error", reason: "error", error: orNotMade(event.message) } : event);
		heard.end();
	})();
	return heard;
}

const orNotMade = (message: AssistantMessage): AssistantMessage => (callNotMade(message) ? { ...message, stopReason: "error", errorMessage: CALL_NOT_MADE } : message);

function callNotMade(message: AssistantMessage): boolean {
	if (message.content.some((block) => block.type === "toolCall")) return false;
	if (message.stopReason === "toolUse") return true;
	const words = message.content.flatMap((block) => (block.type === "text" ? [block.text.replace(THOUGHT, "")] : [])).filter((text) => text.trim() !== "" && !opensThought(text));
	return message.stopReason === "stop" && words.length > 0 && words.every(isCallMarkup);
}
