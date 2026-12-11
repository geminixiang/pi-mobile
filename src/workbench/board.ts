import { contentText, type ToolCall } from "@earendil-works/pi-ai";
import type { ConversationId, EntryRecord, ToolSlot } from "@earendil-works/pi-durable";
import { entryText, isWrite, message, toolCalls } from "../agent/entries.ts";
import type { PendingForm } from "../agent/forms.ts";
import { pageCards } from "../interaction/pages.ts";
import { ASK_USER } from "../interaction/tool.ts";
import { type Item, itemTrigger } from "../items/items.ts";
import { watchShown } from "../jobs/background.ts";
import { type Trigger, triggerRun } from "../triggers/runs.ts";
import { type Bench, FOLDER, fileKey } from "./bench.ts";
import { baseName } from "../mime.ts";

export const GROUPS = ["need", "moving", "result"] as const;

export type Group = (typeof GROUPS)[number];

export type Step = { status: LiveTool["status"]; output: string; call: ToolCall | undefined };

export type Draft = { path: string; version: number; previous: string | undefined };

export type Source = { url: string; title: string; read: string };

export type Card =
	| { key: string; group: "need"; kind: "form"; callId: string; form: PendingForm }
	| { key: string; group: "need"; kind: "ask"; call: ToolCall; question: string; options: readonly string[]; draft: Draft | undefined }
	| { key: string; group: "need"; kind: "item"; item: Item }
	| { key: string; group: "need" | "moving"; kind: "browser"; handover: string | undefined }
	| { key: string; group: "moving"; kind: "watch"; agent: string; label: string; since: number }
	| { key: string; group: "moving"; kind: "turn"; steps: readonly Step[] }
	| { key: string; group: "result"; kind: "sources"; sources: readonly Source[] }
	| FileCard;

type FileCard = { key: string; group: "result"; kind: "file"; path: string; title: string; summary: string; version: number; previous: string | undefined; living: Living | undefined };

type Living = { schedule: string; at: number | undefined };

type Staged = Card | { key: typeof FOLDER; kind: "folder" };

type LiveTool = Pick<ToolSlot, "callId" | "name" | "status" | "output">;

export type Sources = {
	bot: ConversationId;
	entries: readonly EntryRecord[];
	tools: readonly LiveTool[];
	forms: ReadonlyMap<string, PendingForm>;
	items: readonly Item[];
	triggers: readonly Trigger[];
	next: Readonly<Record<string, number>>;
	browser: { active: boolean; handover: string | undefined };
};

export type Board = {
	stage: Staged | undefined;
	pinned: boolean;
	tray: readonly { group: Group; cards: readonly Card[] }[];
	queue: { at: number; total: number } | undefined;
	next: { name: string; at: number } | undefined;
};

const MAX_RESULTS = 8;
const AGENT = "agent:";
const URL_IN_TEXT = /https?:\/\/[^\s)'"`<>\]]+/g;
const LINK = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
const READ_CHARS = 4000;

export function boardOf(sources: Sources, bench: Bench): Board {
	const cards = cardsOf(sources, bench.opened);
	const tray = GROUPS.map((group) => ({ group, cards: cards.filter((card) => card.group === group) })).filter((section) => section.cards.length > 0);
	const needs = cards.filter((card) => card.group === "need");
	const drafting = (card: Card) => card.kind === "ask" && card.draft !== undefined && fileKey(card.draft.path) === bench.pick;
	const picked: Staged | undefined = bench.pick === FOLDER ? { key: FOLDER, kind: "folder" } : (cards.find((card) => card.key === bench.pick) ?? cards.find(drafting));
	const opened = bench.opened.toReversed().flatMap((path) => cards.filter((card) => card.key === fileKey(path)))[0];
	const living = cards.find((card) => card.kind === "file" && card.living !== undefined);
	const stage = picked ?? needs[0] ?? cards.find((card) => card.group === "moving") ?? opened ?? living ?? cards.find((card) => card.group === "result");
	const at = needs.findIndex((card) => card.key === stage?.key);
	return { stage, pinned: picked !== undefined, tray, queue: at >= 0 ? { at: at + 1, total: needs.length } : undefined, next: nextOf(sources) };
}

function cardsOf(sources: Sources, opened: readonly string[]): Card[] {
	const turn = sources.entries.slice(sources.entries.findLastIndex((entry) => entry.kind === "pi.user") + 1);
	const outcomes = resultsOf(sources.entries);
	const files = filesOf(sources.entries, (callId) => outcomes.get(callId)?.isError === false, opened);
	const forms = [...sources.forms].flatMap(([callId, form]): Card[] => (form.conversationId === sources.bot ? [{ key: `form:${callId}`, group: "need", kind: "form", callId, form }] : []));
	const asks = turn.flatMap(toolCalls).flatMap((call, index, calls): Card[] => (call.name === ASK_USER ? [askCard(call, draftOf(calls.slice(0, index), outcomes, files))] : []));
	const items = sources.items.filter((item) => item.bot === sources.bot);
	const todo = items.flatMap((item): Card[] => (item.state === "todo" ? [{ key: `item:${item.id}`, group: "need", kind: "item", item }] : []));
	const browser: Card[] = sources.browser.handover !== undefined ? [{ key: "browser", group: "need", kind: "browser", handover: sources.browser.handover }] : sources.browser.active ? [{ key: "browser", group: "moving", kind: "browser", handover: undefined }] : [];
	const watches = sources.triggers.flatMap((trigger): Card[] => (trigger.kind === "watch" && trigger.conversationId === sources.bot ? [watchCard(trigger)] : []));
	const live: Card[] = sources.tools.length > 0 ? [{ key: "turn", group: "moving", kind: "turn", steps: stepsOf(sources.tools, sources.entries) }] : [];
	const read = readOf(turn, outcomes);
	const evidence: Card[] = read.length > 0 ? [{ key: "sources", group: "result", kind: "sources", sources: read }] : [];
	const drafts = new Set(asks.flatMap((card) => (card.kind === "ask" && card.draft ? [card.draft.path] : [])));
	const results = files.filter((card) => !(card.kind === "file" && drafts.has(card.path)));
	return [...forms, ...asks, ...browser.filter((card) => card.group === "need"), ...todo, ...browser.filter((card) => card.group === "moving"), ...watches, ...live, ...evidence, ...results];
}

function askCard(call: ToolCall, draft: Draft | undefined): Card {
	const { question, options } = call.arguments;
	const choices = Array.isArray(options) ? options.flatMap((option) => (typeof option === "string" ? [option] : [])) : [];
	return { key: `ask:${call.id}`, group: "need", kind: "ask", call, question: typeof question === "string" ? question : "", options: choices, draft };
}

function draftOf(before: readonly ToolCall[], results: ReadonlyMap<string, Result>, files: readonly Card[]): Draft | undefined {
	const written = before.findLast((call) => isWrite(call) && results.get(call.id)?.isError === false);
	const path = written ? String(written.arguments.path) : undefined;
	const file = files.find((card) => card.kind === "file" && card.path === path);
	return file?.kind === "file" ? { path: file.path, version: file.version, previous: file.previous } : undefined;
}

function nextOf(sources: Sources): Board["next"] {
	const schedules = sources.triggers.flatMap((trigger) => {
		if (trigger.conversationId !== sources.bot || trigger.kind === "watch" || trigger.state !== "on") return [];
		const at = sources.next[trigger.id] ?? (trigger.when.kind === "once" ? trigger.when.at : undefined);
		return at === undefined ? [] : [{ name: trigger.name, at }];
	});
	const items = sources.items.flatMap((item) => (item.bot === sources.bot && item.nextAt !== undefined ? [{ name: item.title, at: sources.next[itemTrigger(item.id)] ?? item.nextAt }] : []));
	return [...schedules, ...items].toSorted((a, b) => a.at - b.at)[0];
}

function watchCard(trigger: Extract<Trigger, { kind: "watch" }>): Card {
	const { agent } = trigger;
	return { key: `${AGENT}${agent}`, group: "moving", kind: "watch", agent, ...watchShown(trigger) };
}

type Result = { isError: boolean; text: string };

function resultsOf(entries: readonly EntryRecord[]): ReadonlyMap<string, Result> {
	return new Map(
		entries.flatMap((entry) => {
			const result = message(entry);
			return result?.role === "toolResult" ? [[result.toolCallId, { isError: result.isError, text: contentText(result.content) }] as const] : [];
		}),
	);
}


function stepsOf(tools: readonly LiveTool[], entries: readonly EntryRecord[]): Step[] {
	const lastAnswer = entries.findLast((entry) => entry.kind === "pi.assistant");
	const calls = lastAnswer ? toolCalls(lastAnswer) : [];
	return tools.map((tool) => ({ status: tool.status, output: tool.output ?? "", call: calls.find((call) => call.id === tool.callId) }));
}

type Written = { call: ToolCall; by: Living | undefined };

function writesOf(entries: readonly EntryRecord[], succeeded: (callId: string) => boolean): Written[] {
	const written: Written[] = [];
	let by: Living | undefined;
	for (const entry of entries) {
		const run = triggerRun(entry);
		if (run) by = { schedule: run.name, at: run.at };
		if (entry.kind === "pi.user") by = undefined;
		for (const call of toolCalls(entry)) if (isWrite(call) && succeeded(call.id)) written.push({ call, by });
	}
	return written;
}

export function producedFiles(entries: readonly EntryRecord[]): readonly FileCard[] {
	const succeeded = new Set<string>();
	for (const entry of entries) {
		const result = message(entry);
		if (result?.role !== "toolResult") continue;
		if (result.isError) succeeded.delete(result.toolCallId);
		else succeeded.add(result.toolCallId);
	}
	return filesOf(entries, (id) => succeeded.has(id), [], Infinity);
}

function filesOf(entries: readonly EntryRecord[], succeeded: (callId: string) => boolean, opened: readonly string[], limit = MAX_RESULTS): FileCard[] {
	const pages = new Map([...pageCards(entries, succeeded).values()].map((page) => [page.path, page]));
	const byPath = new Map<string, Written[]>();
	const living = new Map<string, Living>();
	for (const write of writesOf(entries, succeeded).reverse()) {
		const path = String(write.call.arguments.path);
		const known = byPath.get(path);
		if (known) known.push(write);
		else byPath.set(path, [write]);
		if (write.by && !living.has(path)) living.set(path, write.by);
	}
	const paths = [...new Set([...opened.toReversed(), ...byPath.keys()])].slice(0, limit).toSorted((a, b) => Number(living.has(b)) - Number(living.has(a)));
	return paths.map((path) => {
		const page = pages.get(path);
		const mine = byPath.get(path) ?? [];
		const [last, before] = mine;
		const previous = before?.call.name === "write" && last?.call.name === "write" && typeof before.call.arguments.content === "string" ? before.call.arguments.content : undefined;
		return { key: fileKey(path), group: "result", kind: "file", path, title: page?.title ?? baseName(path), summary: page?.summary ?? "", version: mine.length, previous, living: living.get(path) };
	});
}

function readOf(turn: readonly EntryRecord[], results: ReadonlyMap<string, Result>): Source[] {
	const found = new Map<string, Source>();
	const add = (url: string, title: string, read: string) => {
		const known = found.get(url);
		found.set(url, { url, title: known && known.title !== hostOf(url) ? known.title : title, read: known?.read || read.slice(0, READ_CHARS) });
	};
	for (const call of turn.flatMap(toolCalls)) {
		const text = results.get(call.id)?.text ?? "";
		if (call.name === "web_fetch" && typeof call.arguments.url === "string") add(call.arguments.url, hostOf(call.arguments.url), text);
		if (call.name === "web_search") for (const line of text.split("\n")) listed(line, add, text);
		if (call.name === "codemode" && typeof call.arguments.code === "string") {
			for (const url of call.arguments.code.match(URL_IN_TEXT) ?? []) add(url, hostOf(url), afterOutput(text));
			for (const line of text.split("\n")) listed(line, add, text);
		}
	}
	const answer = turn.findLast((entry) => entry.kind === "pi.assistant");
	for (const [, title, url] of (answer ? entryText(answer) : "").matchAll(LINK)) if (title && url && found.has(url)) add(url, title, "");
	return [...found.values()];
}

function listed(line: string, add: (url: string, title: string, read: string) => void, read: string): void {
	const at = line.lastIndexOf(": http");
	if (!line.startsWith("- ") || at < 0) return;
	add(line.slice(at + 2).trim(), line.slice(2, at).trim(), read);
}

const OUTPUT = "Output:\n";

const afterOutput = (text: string): string => (text.includes(OUTPUT) ? text.slice(text.indexOf(OUTPUT) + OUTPUT.length).trim() : text);

export const hostOf = (url: string): string => (URL.canParse(url) ? new URL(url).hostname : url);

