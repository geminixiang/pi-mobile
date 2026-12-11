import type { ConversationId } from "@earendil-works/pi-durable";
import { useState } from "react";
import { ChevronRight, Sparkles } from "lucide-react";
import { Sheet } from "pi-mobile-ui/shell";
import { useSubscribed } from "pi-mobile-ui/store";
import mascot from "pi-mobile-ui/candy/mascot.svg";
import icons from "pi-mobile-ui/candy/icons.svg";
import type { Bot } from "../agent/bots.ts";
import { type Briefs, gapOf, type InboxCard, type Status } from "./inbox.ts";

const STAMP = new Intl.DateTimeFormat("zh-TW", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
const DAY_STAMP = new Intl.DateTimeFormat("zh-TW", { year: "numeric", month: "numeric", day: "numeric", timeZone: "UTC" });
const cardId = (card: InboxCard) => `${card.bot}:${card.proposal.key}`;
const TILE = {
	item: { icon: "clipboard-check", tone: "mint" },
	calendar: { icon: "calendar", tone: "mint" },
	send: { icon: "plane", tone: "lilac" },
	job: { icon: "briefcase", tone: "lemon" },
	receipt: { icon: "receipt", tone: "lemon" },
} as const;

type Loaded = { state: "loading" } | { state: "ready"; cards: readonly InboxCard[] } | { state: "error"; message: string };

function Statuses({ statuses, compact }: { statuses: readonly Status[]; compact?: true }) {
	if (statuses.length === 0) return null;
	return (
		<span className="brief-states">
			{statuses.map(({ label, text }, index) => (
				<span className="brief-state" key={index}>
					{compact ? <><span>{[...label].length <= 6 ? label : `來源 ${index + 1}`}</span><span>{text}</span></> : `${label} · ${text}`}
				</span>
			))}
		</span>
	);
}

function BriefDetails({ card, bot, onClose, onChat }: { card: InboxCard | undefined; bot: string | undefined; onClose: () => void; onChat: (id: ConversationId) => void }) {
	const proposal = card?.proposal;
	const draft = proposal?.action?.draft;
	const evidence = card?.evidence;
	return (
		<Sheet open={card !== undefined} title={proposal?.title ?? "回條詳情"} onClose={onClose}>
			{card && proposal ? (
				<div className="brief-detail">
					<p className="brief-byline">{bot} · {STAMP.format(card.at)}</p>
					<Statuses statuses={card.statuses} />
					<p>{proposal.body}</p>
					{evidence?.kind === "calendar" ? <p><strong>行事曆紀錄</strong><br />{evidence.record.title} · {evidence.record.allDay ? DAY_STAMP.format(evidence.record.begin) : STAMP.format(evidence.record.begin)}</p> : null}
					{evidence?.kind === "item" ? <p><strong>事項紀錄</strong><br />{evidence.record.title}</p> : null}
					{proposal.sources?.length ? (
						<section>
							<h3>Bot 提供的來源</h3>
							<ul>{proposal.sources.map((source, index) => {
								const gap = gapOf(source);
								return <li key={index}><strong>{source.kind === "suggestion" ? "Bot 建議 · " : ""}{source.name}</strong>{gap ? ` · ${gap.text}` : ""}{source.scope ? `（僅適用：${source.scope}）` : ""}{source.note ? `：${source.note}` : ""}</li>;
							})}</ul>
						</section>
					) : null}
					{proposal.unknowns?.length ? <section><h3>待釐清</h3><ul>{proposal.unknowns.map((unknown, index) => <li key={index}>{unknown}</li>)}</ul></section> : null}
					{draft ? (
						<section>
							<h3>草稿預覽（未核實）</h3>
							<p>收件方：{draft.recipient ?? "未確認"}<br />管道：{draft.channel ?? "未確認"}</p>
							<p className="brief-draft">{draft.text}</p>
						</section>
					) : null}
					<button className="btn" type="button" onClick={() => { onClose(); onChat(card.bot); }}>進對話</button>
				</div>
			) : null}
		</Sheet>
	);
}

export function InboxPage({ briefs, bots, onChat }: { briefs: Briefs; bots: readonly Bot[]; onChat: (id: ConversationId) => void }) {
	const state = useSubscribed<Loaded>({ state: "loading" }, (listener) => briefs.subscribe(bots.map((bot) => bot.id), (cards) => listener({ state: "ready", cards }), (message) => listener({ state: "error", message })), [briefs, bots]);
	const [selected, select] = useState<string>();
	const cards = state.state === "ready" ? state.cards : [];
	const card = cards.find((item) => cardId(item) === selected);
	return (
		<section className="tab-page inbox-page" aria-label="收件匣">
			<header className="tab-head"><span className="inbox-wordmark" aria-label="pi mobile">pi</span></header>
			{state.state === "loading" ? <p className="inbox-note">讀取回條中…</p> : null}
			{state.state === "error" ? <p className="inbox-note" role="alert">無法讀取回條：{state.message}</p> : null}
			{state.state === "ready" ? <InboxCards cards={state.cards} select={select} /> : null}
			<BriefDetails card={card} bot={bots.find((bot) => bot.id === card?.bot)?.name} onClose={() => select(undefined)} onChat={onChat} />
		</section>
	);
}

function InboxCards({ cards, select }: { cards: readonly InboxCard[]; select: (id: string) => void }) {
	const decisions = cards.filter(({ proposal }) => proposal.kind === "decision");
	const [hero, ...more] = decisions;
	const receipts = cards.filter(({ proposal }) => proposal.kind === "receipt");
	const count = [decisions.length ? `${decisions.length} 件等你決定` : "", receipts.length ? `${receipts.length} 張回條` : ""].filter(Boolean).join(" · ");
	const hour = new Date().getHours();
	const mood = cards.some(({ proposal }) => proposal.sources?.some(gapOf)) ? "worried" : "happy";
	const draft = hero?.proposal.action?.draft?.text;
	return (
		<div className="inbox-scroll">
			<div className="inbox-cards">
				<div className="inbox-greeting" data-hero={hero !== undefined || undefined}>
					<div>
						<h1>{hour < 11 ? "早安" : hour < 18 ? "午安" : "晚安"}<Sparkles className="inbox-glint" size={26} aria-hidden="true" /></h1>
						<p>{count || "還沒有回條"}</p>
					</div>
					<img className="inbox-mascot" width={240} height={220} src={`${mascot}#mood-${mood}`} alt="" />
				</div>
				{hero ? (
					<article className="inbox-hero">
						<span className="inbox-pending">待你決定</span>
						<h2>{hero.proposal.title}</h2>
						<Statuses statuses={hero.statuses} />
						{draft ? <p className="inbox-preview" aria-label="草稿預覽"><span>{draft}</span></p> : <p>{hero.proposal.line}</p>}
						<button className="inbox-view" type="button" aria-label={`查看：${hero.proposal.title}`} onClick={() => select(cardId(hero))}>查看<ChevronRight size={18} aria-hidden="true" /></button>
					</article>
				) : null}
				{more.map((item) => (
					<button className="inbox-next" key={cardId(item)} type="button" onClick={() => select(cardId(item))}>
						<span><strong>{item.proposal.title}</strong><span>{item.proposal.line}</span><Statuses statuses={item.statuses} /></span>
						<ChevronRight size={18} aria-hidden="true" />
					</button>
				))}
				{receipts.length ? (
					<section className="inbox-tiles" aria-label="回條">
						{receipts.map((item) => {
							const topic = item.proposal.topic ?? item.evidence?.kind ?? (item.proposal.action?.kind === "send" ? "send" : "receipt");
							const { icon, tone } = TILE[topic];
							return (
								<button className="inbox-tile" data-tone={tone} key={cardId(item)} type="button" onClick={() => select(cardId(item))}>
									<img src={`${icons}#tile-${icon}`} width={62} height={62} alt="" />
									<strong>{item.proposal.title}</strong>
									<Statuses statuses={item.statuses} compact />
								</button>
							);
						})}
					</section>
				) : null}
			</div>
		</div>
	);
}
