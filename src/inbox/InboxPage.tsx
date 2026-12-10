import { useState } from "react";
import { CalendarDays, ChevronRight, ClipboardList, FileText } from "lucide-react";
import { Sheet } from "pi-mobile-ui/shell";
import { useSubscribed } from "pi-mobile-ui/store";
import mascot from "pi-mobile-ui/candy/mascot.svg";
import type { Bot } from "../agent/bots.ts";
import type { Briefs, InboxCard, Status } from "./inbox.ts";

const STAMP = new Intl.DateTimeFormat("zh-TW", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
const DAY_STAMP = new Intl.DateTimeFormat("zh-TW", { year: "numeric", month: "numeric", day: "numeric", timeZone: "UTC" });
const LANES = [{ key: "decision", label: "待你決定" }, { key: "receipt", label: "回條" }] as const;

type Loaded = { state: "loading" } | { state: "ready"; cards: readonly InboxCard[] } | { state: "error"; message: string };

function Statuses({ statuses }: { statuses: readonly Status[] }) {
	return <span className="brief-states">{statuses.map(({ label, text }, index) => <span className="brief-state" key={index}>{label} · {text}</span>)}</span>;
}

function BriefDetails({ card, bot, onClose }: { card: InboxCard | undefined; bot: string | undefined; onClose: () => void }) {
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
							<ul>{proposal.sources.map((source, index) => <li key={index}><strong>{source.kind === "suggestion" ? "Bot 建議 · " : ""}{source.name}</strong>{source.scope ? `（僅適用：${source.scope}）` : ""}{source.note ? `：${source.note}` : ""}</li>)}</ul>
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
				</div>
			) : null}
		</Sheet>
	);
}

export function InboxPage({ briefs, bots }: { briefs: Briefs; bots: readonly Bot[] }) {
	const state = useSubscribed<Loaded>({ state: "loading" }, (listener) => briefs.subscribe(bots.map((bot) => bot.id), (cards) => listener({ state: "ready", cards }), (message) => listener({ state: "error", message })), [briefs, bots]);
	const [selected, select] = useState<string>();
	const cards = state.state === "ready" ? state.cards : [];
	const card = cards.find((item) => `${item.bot}:${item.proposal.key}` === selected);
	return (
		<section className="tab-page inbox-page" aria-labelledby="inbox-heading">
			<header className="tab-head"><h1 id="inbox-heading">收件匣</h1></header>
			{state.state === "loading" ? <p className="inbox-note">讀取回條中…</p> : null}
			{state.state === "error" ? <p className="inbox-note" role="alert">無法讀取回條：{state.message}</p> : null}
			{state.state === "ready" && cards.length === 0 ? <div className="inbox-empty"><img src={mascot} alt="" /><p>還沒有回條</p></div> : null}
			{cards.length ? (
				<div className="inbox-cards">
					{LANES.map(({ key, label }) => {
						const lane = cards.filter(({ proposal }) => proposal.kind === key);
						return lane.length ? (
							<section className="inbox-lane" key={key}>
								<h2>{label}</h2>
								{lane.map((item) => {
									const id = `${item.bot}:${item.proposal.key}`;
									const Icon = item.evidence?.kind === "calendar" ? CalendarDays : key === "decision" ? ClipboardList : FileText;
									return (
										<button className="brief-card" key={id} type="button" onClick={() => select(id)}>
											<span className="brief-icon"><Icon size={21} aria-hidden="true" /></span>
											<span className="brief-copy"><strong>{item.proposal.title}</strong><span>{item.proposal.line}</span><Statuses statuses={item.statuses} /></span>
											<ChevronRight size={17} aria-hidden="true" />
										</button>
									);
								})}
							</section>
						) : null;
					})}
				</div>
			) : null}
			<BriefDetails card={card} bot={bots.find((bot) => bot.id === card?.bot)?.name} onClose={() => select(undefined)} />
		</section>
	);
}
