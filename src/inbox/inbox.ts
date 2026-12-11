import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId, Harness } from "@earendil-works/pi-durable";
import { serially, messageOf } from "pi-mobile-base/promise";
import { CalendarReceipts, type CalendarReceipt } from "../calendar/receipts.ts";
import { itemsChanged, itemsOf, type Item } from "../items/items.ts";
import { BriefDoc, type Proposal, type PublishedBrief } from "./brief.ts";

const context = BACKGROUND_CONTEXT;

export type Status = { label: string; text: string };
type Evidence = { kind: "calendar"; record: CalendarReceipt } | { kind: "item"; record: Item };
export type InboxCard = { bot: ConversationId; at: number; proposal: Proposal; statuses: readonly Status[]; evidence: Evidence | undefined };

const GAP = { partial: "部分未查", unchecked: "未查" };
const ACTION = { send: "寄送", submit: "送件", approve: "核准" };
const ITEM = { todo: "待處理", waiting: "等待回覆", done: "已結案" };
export function gapOf(source: NonNullable<Proposal["sources"]>[number]): Status | undefined {
	return source.kind === "source" && source.coverage ? { label: source.name, text: GAP[source.coverage] } : undefined;
}

function inboxOf(briefs: readonly PublishedBrief[], items: readonly Item[], receipts: ReadonlyMap<ConversationId, readonly CalendarReceipt[]>): InboxCard[] {
	return briefs.toSorted((a, b) => b.publishedAt - a.publishedAt).flatMap(({ bot, publishedAt: at, cards }) =>
		cards.map((proposal): InboxCard => {
			const ref = proposal.fact;
			const added = ref?.kind === "calendar" ? receipts.get(bot)?.find((record) => record.id === ref.id) : undefined;
			const item = ref?.kind === "item" ? items.find((record) => record.bot === bot && record.id === ref.id) : undefined;
			const evidence = added ? { kind: "calendar" as const, record: added } : item ? { kind: "item" as const, record: item } : undefined;
			const gaps = (proposal.sources ?? []).map(gapOf).filter((gap) => gap !== undefined);
			const fact = added ? [{ label: "行事曆", text: "已入曆" }] : item ? [{ label: "事項", text: ITEM[item.state] }] : [];
			const action = proposal.action
				? [{ label: ACTION[proposal.action.kind], text: proposal.action.draft && proposal.unknowns?.length ? "待補資料" : "未確認" }]
				: [];
			return { bot, at, proposal, statuses: [...fact, ...gaps].slice(0, 2 - action.length).concat(action), evidence };
		}),
	).sort((a, b) => Number(b.proposal.kind === "decision") - Number(a.proposal.kind === "decision"));
}

export class Briefs {
	readonly #harness: Harness;

	constructor(harness: Harness) {
		this.#harness = harness;
	}

	async read(bots: readonly ConversationId[]): Promise<InboxCard[]> {
		const briefs = (await Promise.all(bots.map(async (bot) => {
			const brief = (await this.#harness.snapshot(BriefDoc, bot, context))?.latest;
			return brief ? [{ ...brief, bot }] : [];
		}))).flat();
		if (briefs.length === 0) return [];
		const [items, calendar] = await Promise.all([
			briefs.some(({ cards }) => cards.some((card) => card.fact?.kind === "item")) ? itemsOf(this.#harness, context) : [],
			Promise.all(briefs.filter(({ cards }) => cards.some((card) => card.fact?.kind === "calendar")).map(async ({ bot }) =>
				[bot, (await this.#harness.snapshot(CalendarReceipts, bot, context))?.added ?? []] as const)),
		]);
		return inboxOf(briefs, items, new Map(calendar));
	}

	subscribe(bots: readonly ConversationId[], listener: (cards: readonly InboxCard[]) => void, fail: (message: string) => void): () => void {
		const active = { value: true };
		const ordered = serially();
		const load = () => void ordered(async () => {
			if (!active.value) return;
			const cards = await this.read(bots);
			if (active.value) listener(cards);
		}).catch((error: unknown) => { if (active.value) fail(messageOf(error)); });
		const watch = this.#harness.observeCommits({
			advance: ({ changes }) => {
				if (itemsChanged(changes) || changes.some((change) => change.type === "document" && (change.record.kind === BriefDoc.definition.kind || change.record.kind === CalendarReceipts.definition.kind))) load();
			},
			end: (end) => { if (active.value && end.kind === "failed") fail(messageOf(end.error)); },
		});
		load();
		return () => { active.value = false; watch.detach(); };
	}
}
