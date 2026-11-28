import type { Context, Message, Models } from "@earendil-works/pi-ai";

const THOUGHT = /<(thinking|thinking_mode)>[\s\S]*?<\/\1>\s*/g;
const CALL_MARKUP = /^\s*(<invoke name=|<function_calls>)/;

export function spokenText(text: string): string {
	const said = text.replace(THOUGHT, "");
	return CALL_MARKUP.test(said) ? "" : said;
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
	const stream: Models["stream"] = (model, context, options) => models.stream(model, said(context), options);
	const complete: Models["complete"] = (model, context, options) => models.complete(model, said(context), options);
	const streamSimple: Models["streamSimple"] = (model, context, options) => models.streamSimple(model, said(context), options);
	const completeSimple: Models["completeSimple"] = (model, context, options) => models.completeSimple(model, said(context), options);
	const wrapped: Models = Object.create(models);
	return Object.defineProperties(wrapped, { stream: { value: stream }, complete: { value: complete }, streamSimple: { value: streamSimple }, completeSimple: { value: completeSimple } });
}
