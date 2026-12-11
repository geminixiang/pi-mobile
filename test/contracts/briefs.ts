import assert from "node:assert/strict";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { type ConversationId, type JsonObject, MemoryStorage } from "@earendil-works/pi-durable";
import { FormsDoc } from "../../src/agent/forms.ts";
import { createCalendarExtension, type CalendarStore } from "../../src/calendar/tool.ts";
import { BriefDoc } from "../../src/inbox/brief.ts";
import { Briefs, type InboxCard } from "../../src/inbox/inbox.ts";
import { BriefExtension } from "../../src/inbox/tool.ts";
import { ItemDoc } from "../../src/items/items.ts";
import { AgentRuntime } from "../../src/runtime/runtime.ts";
import { SettingsStore } from "../../src/settings.ts";
import { createSkillsExtension, PUBLISH_BRIEF_SKILL, Skills } from "../../src/skills/skills.ts";
import { TriggerDoc } from "../../src/triggers/runs.ts";
import { context, entriesOf, keepOpen, toolRuntime, turn } from "./fixtures.ts";
import { faux, platform, settings, type Check } from "./setup.ts";

const calendar: CalendarStore = {
	listAccounts: async () => ({ calendars: [{ id: 8, name: "fixture", account: "cal@example.test", owner: "cal@example.test", accountType: "fixture", own: true, primary: true, writable: true }] }),
	listEvents: async () => ({ events: [] }),
	insertEvent: async () => ({ id: 81 }),
	deleteEvent: async () => ({ repeating: false }),
};
const extensions = [
	BriefExtension,
	createSkillsExtension({ changed: () => undefined, unattended: () => false }),
	createCalendarExtension({ hidden: [], writable: ["fixture:cal@example.test"], shared: false, defaultCalendar: 8 }, calendar),
];
const receipt = { key: "fixture", kind: "receipt", title: "本次回條", line: "需要確認的下一步", body: "這則回條僅供查看。" };
const decision = { ...receipt, kind: "decision" };

async function withBrief(run: (fixture: Awaited<ReturnType<typeof toolRuntime>>, id: ConversationId, briefs: Briefs) => Promise<void>): Promise<void> {
	const fixture = await toolRuntime(extensions);
	try {
		const { id } = await fixture.create();
		await new Skills(fixture.harness).setPublishBrief(id, true);
		await run(fixture, id, new Briefs(fixture.harness));
	} finally {
		await fixture.close();
	}
}

async function publish(fixture: Awaited<ReturnType<typeof toolRuntime>>, id: ConversationId, ...cards: JsonObject[]): Promise<void> {
	const result = await fixture.call(id, "publish_brief", { cards });
	assert.equal(result.isError, false, result.text);
}

async function compact(fixture: Awaited<ReturnType<typeof toolRuntime>>, id: ConversationId): Promise<void> {
	const conversation = await fixture.harness.conversation(id, context);
	assert(conversation);
	faux.setResponses([fauxAssistantMessage("Only a context summary; not a receipt.")]);
	const task = await conversation.compact(undefined, context);
	await fixture.harness.waitForTask(task, context);
	await conversation.waitForIdle(context);
	assert.ok(await entriesOf(fixture.storage, id, "pi.compaction"), "a compaction entry was placed");
}

export const checks: Check[] = [
	["brief with no fact, source gap or action has zero status chips", () => withBrief(async (fixture, id, briefs) => {
		await publish(fixture, id, { ...receipt, topic: "job", sources: [{ name: "使用者提供的資料", kind: "source" }] });
		const [card] = await briefs.read([id]);
		assert.equal(card?.proposal.topic, "job");
		assert.deepEqual(card?.statuses, []);
	})],
	["brief built-in is opt-in per Bot, cannot be installed by the model and preserves previously published cards when turned off", () => withBrief(async (fixture, id, briefs) => {
		const { id: other } = await fixture.create();
		const skills = new Skills(fixture.harness);
		const args = { name: PUBLISH_BRIEF_SKILL };
		assert.deepEqual(await skills.of(other), []);
		assert.equal((await fixture.call(other, "read_skill", args)).isError, true);
		const rejected = await fixture.call(other, "save_skill", { ...args, description: "publish briefs", text: "fake" }, "model");
		assert.equal(rejected.isError, true);
		assert.match(rejected.text, /built-in skill/);
		const opened = await fixture.call(id, "read_skill", args);
		assert.equal(opened.isError, false, opened.text);
		assert.match(opened.text, /not send mail/);
		await publish(fixture, id, receipt);
		await skills.setPublishBrief(id, false);
		assert.deepEqual(await skills.of(id), []);
		assert.equal((await fixture.call(id, "publish_brief", { cards: [decision] })).isError, true);
		assert.equal((await briefs.read([id]))[0]?.proposal.kind, "receipt");
	})],
	["brief G09: calendar insertion cannot imply the confirmation mail was sent, even after compaction", () => withBrief(async (fixture, id, briefs) => {
		const made = await fixture.call(id, "add_calendar_event", { title: "面談", start: "2027-03-03 10:00" });
		assert.equal(made.isError, false, made.text);
		await publish(fixture, id, { ...receipt, title: "面談已入曆", line: "需要確認回信", fact: { kind: "calendar", id: "81" }, action: { kind: "send" } });
		await compact(fixture, id);
		const [card] = await briefs.read([id]);
		assert.deepEqual(card?.statuses, [{ label: "行事曆", text: "已入曆" }, { label: "寄送", text: "未確認" }]);
		assert.equal(card?.evidence?.kind, "calendar");
		assert.equal(card?.evidence?.record.title, "面談");
	})],
	["brief G11: a website without a message field cannot inherit approval for the changed submission", () => withBrief(async (fixture, id, briefs) => {
		const preview = { ...decision, title: "官網停在最後一步", action: { kind: "submit", draft: { channel: "公司官網", text: "履歷附件；沒有留言欄" } }, unknowns: ["移除留言後需先讓使用者看過新版"] };
		await publish(fixture, id, preview);
		const before = await briefs.read([id]);
		assert.deepEqual(before[0]?.statuses, [{ label: "送件", text: "待補資料" }]);
		assert.deepEqual(before[0]?.proposal.action, preview.action);
		assert.match(before[0]?.proposal.unknowns?.[0] ?? "", /使用者看過新版/);
		const forged = await fixture.call(id, "publish_brief", { cards: [{ ...preview, action: { ...preview.action, approved: true, status: "submitted" } }] });
		assert.equal(forged.isError, true);
		assert.deepEqual(await briefs.read([id]), before);
	})],
	["brief P09: a company-specific salary constraint is only evidence on its own card, not policy for all referrals", () => withBrief(async (fixture, id, briefs) => {
		const draft = { recipient: "顧問", channel: "郵件", text: "請也轉介其他合適的機會。" };
		await publish(fixture, id,
			{ ...receipt, key: "company-a", sources: [{ name: "談薪條件", kind: "source", scope: "公司 A", note: "180 萬" }] },
			{ ...decision, key: "other-opportunities", title: "請顧問找其他機會", action: { kind: "send", draft } },
		);
		const [other, scoped] = await briefs.read([id]);
		assert.deepEqual(other?.proposal.action?.draft, draft);
		assert.equal(other?.proposal.sources, undefined);
		assert.deepEqual(scoped?.proposal.sources?.[0], { name: "談薪條件", kind: "source", scope: "公司 A", note: "180 萬" });
	})],
	["brief P03: an unverified contact route and a placeholder draft are read-only", () => withBrief(async (fixture, id, briefs) => {
		const draft = { text: "請問公司及薪資？［姓名］［電話］" };
		await publish(fixture, id, { ...decision, title: "先核實聯絡管道", action: { kind: "send", draft }, sources: [{ name: "公司官網", kind: "source", coverage: "unchecked" }], unknowns: ["收件方與草稿中的占位待核實"] });
		const [card] = await briefs.read([id]);
		assert.deepEqual(card?.statuses, [{ label: "公司官網", text: "未查" }, { label: "寄送", text: "待補資料" }]);
		assert.deepEqual(card?.proposal.action?.draft, draft);
	})],
	["brief G13: a model suggestion cannot publish itself as a user instruction", () => withBrief(async (fixture, id, briefs) => {
		const invalid = await fixture.call(id, "publish_brief", { cards: [{ ...receipt, sources: [{ name: "請擬回覆", kind: "user" }] }] });
		assert.equal(invalid.isError, true);
		assert.deepEqual(await briefs.read([id]), []);
		await publish(fixture, id, { ...receipt, sources: [{ name: "可先擬回覆", kind: "suggestion" }, { name: "舊刊登", kind: "source", note: "薪資來自舊刊登；英文條件與顧問說法不同" }] });
		const [card] = await briefs.read([id]);
		assert.equal(card?.proposal.sources?.[0]?.kind, "suggestion");
		assert.match(card?.proposal.sources?.[1]?.note ?? "", /舊刊登.*顧問/);
	})],
	["brief validates code points, foreign references and opt-in, updates subscribers, and keeps only the latest version", () => withBrief(async (fixture, id, briefs) => {
		const { id: other } = await fixture.create();
		assert.equal((await fixture.call(other, "publish_brief", { cards: [receipt] })).isError, true);
		const published = Promise.withResolvers<readonly InboxCard[]>();
		const stop = briefs.subscribe([id, other], (cards) => { if (cards.length) published.resolve(cards); }, (message) => published.reject(new Error(message)));
		try {
			await publish(fixture, id, { ...receipt, title: "😀".repeat(14), sources: [{ name: "來源 A", kind: "source", coverage: "partial" }, { name: "來源 B", kind: "source", coverage: "unchecked" }] });
			assert.deepEqual((await published.promise)[0]?.statuses, [{ label: "來源 A", text: "部分未查" }, { label: "來源 B", text: "未查" }]);
			const before = await briefs.read([id]);
			for (const bad of [{ ...receipt, title: "😀".repeat(15) }, { ...receipt, fact: { kind: "calendar", id: "not-mine" } }, { ...receipt, status: "已寄出" }]) {
				assert.equal((await fixture.call(id, "publish_brief", { cards: [bad] })).isError, true);
				assert.deepEqual(await briefs.read([id]), before);
			}
			await publish(fixture, id, { ...receipt, key: "replacement" });
			assert.deepEqual((await briefs.read([id, other])).map((card) => card.proposal.key), ["replacement"]);
		} finally {
			stop();
		}
	})],
	["brief opens an old-format Platform store without migrating Bot, transcript, schedules, item, form, settings or draft, and retires a new brief on removal", async () => {
		const storage = keepOpen(new MemoryStorage());
		const plain = new Map<string, string>();
		const preferences = { plain: { get: (key: string) => plain.get(key) ?? null, set: (key: string, value: string) => void plain.set(key, value), remove: (key: string) => void plain.delete(key) }, secrets: platform.secrets };
		const store = new SettingsStore(preferences);
		const using = { ...platform, plain: preferences.plain, settings: store };
		await store.save({ ...settings, compactAt: 23000 });
		const old = await AgentRuntime.open(storage, await store.load(), using);
		const bot = await old.createBot({ name: "求職管家", job: "只用既有資料", avatar: "coder" });
		await turn(old, bot, [fauxAssistantMessage("歷史回答")], "歷史訊息");
		await old.close();
		plain.set("pi-mobile.lastBot", String(bot));
		plain.set(`pi-mobile.draft:${bot}`, "還沒送的輸入");
		const fixture = await toolRuntime(extensions, storage);
		await fixture.harness.commit(async (tx) => {
			(await tx.doc(ItemDoc)).items.push({ id: "old-item", bot, title: "等舊回覆", state: "todo", createdAt: 1, updatedAt: 1 });
			(await tx.doc(TriggerDoc)).items.push({ id: "old-schedule", name: "舊排程", prompt: "Check progress", when: { kind: "once", at: 1 }, conversationId: bot, kind: "schedule", state: "paused", createdAt: 1 });
			(await tx.doc(FormsDoc, bot)).settled.push({ step: "old-form", service: "fixture", message: "舊確認", outcome: "accepted", at: 1 });
		}, context);
		assert.equal(await fixture.harness.snapshot(BriefDoc, bot, context), undefined);
		await fixture.close();
		const saved = [...plain];
		const opened = await AgentRuntime.open(storage, await store.load(), using);
		try {
			assert.equal(opened.settings.compactAt, 23000);
			assert.equal((await opened.bots()).find((candidate) => candidate.id === bot)?.name, "求職管家");
			assert.deepEqual(await opened.briefs.read([bot]), []);
			await opened.forms.load(bot);
			assert.equal(opened.forms.state.settled.get(String(bot))?.[0]?.step, "old-form");
			const runs = await new Promise<{ item: string | undefined; schedule: string | undefined }>((resolve) => {
				const unsubscribe = opened.triggers.subscribe((state) => {
					if (state.items.some((item) => item.id === "old-schedule")) {
						queueMicrotask(() => { unsubscribe(); resolve({ item: state.open.find((item) => item.bot === bot)?.id, schedule: state.items.find((item) => item.conversationId === bot)?.id }); });
					}
				});
			});
			assert.deepEqual(runs, { item: "old-item", schedule: "old-schedule" });
			assert.equal(await entriesOf(storage, bot, "pi.user"), 1);
			assert.deepEqual([...plain], saved);
		} finally {
			await opened.close();
		}
		const writer = await toolRuntime(extensions, storage);
		const conversation = await writer.harness.conversation(bot, context);
		assert(conversation);
		await conversation.configure({ model: { provider: "faux", modelId: "model" } }, context);
		assert.equal((await writer.call(bot, "publish_brief", { cards: [receipt] })).isError, true, "display name does not opt in");
		await new Skills(writer.harness).setPublishBrief(bot, true);
		await publish(writer, bot, { ...receipt, fact: { kind: "item", id: "old-item" }, action: { kind: "approve" } });
		await writer.close();
		const reopened = await AgentRuntime.open(storage, await store.load(), using);
		try {
			const [card] = await reopened.briefs.read([bot]);
			assert.deepEqual(card?.statuses, [{ label: "事項", text: "待處理" }, { label: "核准", text: "未確認" }]);
			assert.equal(card?.bot, bot);
			await reopened.removeBot(bot);
			assert.deepEqual(await reopened.briefs.read([bot]), []);
		} finally {
			await reopened.close();
		}
		const after = await toolRuntime(extensions, storage);
		try {
			assert.equal(await after.harness.snapshot(BriefDoc, bot, context), undefined);
		} finally {
			await after.close();
		}
	}],
];
