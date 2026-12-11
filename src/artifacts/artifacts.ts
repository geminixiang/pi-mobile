import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Conversation, ConversationId, Cursor, EntryRecord, Harness } from "@earendil-works/pi-durable";
import { blocks, message } from "../agent/entries.ts";
import { ResultsDoc, type ResultCard } from "../agent/results.ts";
import { parseAttachment } from "../attachments/attachments.ts";
import { isHtml } from "../mime.ts";
import { producedFiles } from "../workbench/board.ts";

type Target = { kind: "file"; path: string } | { kind: "result"; card: ResultCard } | { kind: "attachment"; id: string };

export type Artifact = { key: string; bot: ConversationId; title: string; label: string; detail: string; target: Target };

export async function readArtifacts(harness: Harness, bot: ConversationId): Promise<readonly Artifact[]> {
	const conversation = await harness.conversation(bot, BACKGROUND_CONTEXT);
	if (!conversation) return [];
	const entries: EntryRecord[] = [];
	const [, results] = await Promise.all([readMore(conversation, entries), harness.snapshot(ResultsDoc, bot, BACKGROUND_CONTEXT)]);
	const files = producedFiles(entries);
	const attachments = new Map(entries.flatMap((entry) => {
		const record = message(entry);
		if (!record || (record.role !== "user" && (record.role !== "toolResult" || record.isError))) return [];
		return blocks(record.content).flatMap((block) => {
			const attachment = block.type === "text" ? parseAttachment(block.text) : undefined;
			return attachment ? [[attachment.id, attachment] as const] : [];
		});
	}));
	return [
		...files.map((file): Artifact => ({ key: `${bot}:${file.key}`, bot, title: file.title, label: isHtml(file.path) ? "HTML 頁面" : "檔案", detail: file.summary, target: { kind: "file", path: file.path } })),
		...[...(results?.cards ?? [])].reverse().map((card, index): Artifact => ({ key: `${bot}:result:${card.step}:${index}`, bot, title: card.kind === "weather" ? card.place : card.source ?? "來源提醒", label: card.kind === "weather" ? "天氣報告" : "提醒", detail: card.kind === "weather" ? card.now.condition : card.quote, target: { kind: "result", card } })),
		...[...attachments.values()].reverse().map((attachment): Artifact => ({ key: `${bot}:attachment:${attachment.id}`, bot, title: attachment.name, label: "附件", detail: "", target: { kind: "attachment", id: attachment.id } })),
	];
}

async function readMore(conversation: Conversation, into: EntryRecord[], cursor?: Cursor): Promise<void> {
	const page = await conversation.entries({ order: "ascending" }, 200, cursor, BACKGROUND_CONTEXT);
	into.push(...page.items);
	if (page.next) await readMore(conversation, into, page.next);
}
