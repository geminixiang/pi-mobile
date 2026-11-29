import { contentText, type ImageContent, type Message, type TextContent, type ThinkingContent, type ToolCall } from "@earendil-works/pi-ai";
import type { EntryRecord, LiveState } from "@earendil-works/pi-durable";
import { isCodeNote } from "./codes.ts";
import { inViewPath } from "./in-view.ts";
import { spokenText } from "./spoken.ts";

export const ATTACHMENT_TAG = /^<attachment ([^>]*)>/;

function withoutAttachments<T extends { type: string; text?: string }>(content: readonly T[]): T[] {
	return content.filter((block) => block.type !== "text" || !block.text || (!ATTACHMENT_TAG.test(block.text) && !isCodeNote(block.text) && !inViewPath(block.text)));
}

export type Block = TextContent | ThinkingContent | ImageContent | ToolCall;

export function blocks(content: string | readonly Block[] | undefined): readonly Block[] {
	if (typeof content === "string") return [{ type: "text", text: content }];
	return content ?? [];
}

export function message(entry: Pick<EntryRecord, "model">): Message | undefined {
	return entry.model?.[0];
}

export function toolCalls(entry: Pick<EntryRecord, "kind" | "model">): ToolCall[] {
	if (entry.kind !== "pi.assistant") return [];
	return blocks(message(entry)?.content).flatMap((block) => (block.type === "toolCall" ? [block] : []));
}

export const isWrite = (call: ToolCall) => (call.name === "write" || call.name === "edit") && typeof call.arguments.path === "string";

export function entryText(entry: EntryRecord): string {
	return contentText(withoutAttachments(blocks(message(entry)?.content)));
}

export function spokenEntryText(entry: EntryRecord): string {
	return contentText(withoutAttachments(blocks(message(entry)?.content)).map((block) => (block.type === "text" ? { ...block, text: spokenText(block.text) } : block)));
}

export function retrying(generation: LiveState["generation"]): boolean {
	return Boolean(generation?.retry) || (generation?.attempt ?? 1) > 1;
}

export function retriedAttempts<E extends Pick<EntryRecord, "kind" | "model">>(entries: readonly E[], retrying: boolean): ReadonlySet<E> {
	const failed = (entry: E) => {
		const answer = message(entry);
		return entry.kind === "pi.assistant" && answer?.role === "assistant" && answer.stopReason === "error";
	};
	return new Set(entries.filter((entry, index) => failed(entry) && (index === entries.length - 1 ? retrying : entries[index + 1]?.kind === "pi.assistant")));
}

export function runFailureNote(live: LiveState | undefined): string | undefined {
	return live?.runFailure?.reason === "no_model" ? "沒有可用的模型，所以沒有回答。到 設定 › 模型 確認供應商，再送一次。" : undefined;
}
