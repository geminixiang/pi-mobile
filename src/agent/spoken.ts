import type { AssistantMessage, Context, Message, Models } from "@earendil-works/pi-ai";

const THOUGHT = /<(thinking|thinking_mode)>[\s\S]*?<\/\1>\s*/g;
const THOUGHT_OPENINGS = ["<thinking>", "<thinking_mode>"];
const CALL_MARKUP = /^\s*(<invoke name=|<function_calls>)/;
const CALL_CLOSER = "</invoke>";

export function spokenText(text: string): string {
	const said = text.replace(THOUGHT, "");
	return isCallMarkup(said) || opensThought(said) ? "" : said;
}

const isCallMarkup = (said: string) => CALL_MARKUP.test(said) || said.trim() === CALL_CLOSER;

function opensThought(said: string): boolean {
	const [firstLine = ""] = said.trimStart().split("\n");
	return THOUGHT_OPENINGS.some((tag) => firstLine.trimEnd().endsWith(tag));
}

function spoken(message: Message): Message {
	if (message.role !== "assistant") return message;
	const content = message.content.flatMap((block): AssistantMessage["content"] => {
		if (block.type !== "text") return [block];
		const text = spokenText(block.text);
		if (text === block.text) return [block];
		return text.trim() ? [{ ...block, text }] : [];
	});
	return content.length === message.content.length && content.every((block, index) => block === message.content[index]) ? message : { ...message, content };
}

const said = (context: Context): Context => ({ ...context, messages: context.messages.map(spoken) });

export function spokenHistory(models: Models): Models {
	const stream: Models["stream"] = (model, context, options) => models.stream(model, said(context), options);
	const complete: Models["complete"] = (model, context, options) => models.complete(model, said(context), options);
	const streamSimple: Models["streamSimple"] = (model, context, options) => models.streamSimple(model, said(context), options);
	const completeSimple: Models["completeSimple"] = (model, context, options) => models.completeSimple(model, said(context), options);
	const wrapped: Models = Object.create(models);
	return Object.defineProperties(wrapped, { stream: { value: stream }, complete: { value: complete }, streamSimple: { value: streamSimple }, completeSimple: { value: completeSimple } });
}
