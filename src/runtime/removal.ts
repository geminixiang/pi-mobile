import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { defineDoc, type Harness } from "@earendil-works/pi-durable";
import { orLogged } from "pi-mobile-base/promise";
import { type Bot, BotIndex } from "../agent/bots.ts";
import { FormsDoc } from "../agent/forms.ts";
import { BriefDoc } from "../inbox/brief.ts";
import { CalendarReceipts } from "../calendar/receipts.ts";
import { OutsideDoc } from "../agent/outside.ts";
import type { Platform } from "../agent/platform.ts";
import { ResultsDoc } from "../agent/results.ts";
import type { Workplaces } from "../agent/workplaces.ts";
import { deleteAttachments } from "../attachments/attachments.ts";
import { checkpointEvery64 } from "../doc-policy.ts";
import type { Jobs } from "../jobs/jobs.ts";
import { BotMemoryDoc } from "../memory/memory.ts";
import { BotSkillsDoc } from "../skills/skills.ts";
import type { TriggerRuns } from "../triggers/runs.ts";

const context = BACKGROUND_CONTEXT;

const LeftFolders = defineDoc<{ items: { folder: string; computer: string }[] }>({
	kind: "app.left-folders",
	version: 1,
	scope: "session",
	initial: () => ({ items: [] }),
	checkpointWhen: checkpointEvery64,
});

export type Leaving = {
	harness: Harness;
	platform: Pick<Platform, "phone" | "browser" | "reports">;
	workplaces: Pick<Workplaces, "hosts" | "containers">;
	jobs: Pick<Jobs, "stopOwned">;
	triggers: Pick<TriggerRuns, "removeBot">;
};

export async function finishRemoval(bot: Bot, { harness, platform, workplaces, jobs, triggers }: Leaving): Promise<void> {
	await jobs.stopOwned(workplaces.hosts(), bot.id, bot.folder);
	await triggers.removeBot(bot.id);
	await (await harness.conversation(bot.id, context))?.abort(context, { background: true });
	const { phone, browser, reports } = platform;
	if (phone) await orLogged(phone.removeFolder(bot.folder), "bot.remove_phone_folder_failed", undefined, { bot: bot.folder });
	if (browser) await orLogged(browser.forget(String(bot.id)), "bot.remove_browser_failed", undefined, { bot: String(bot.id) });
	if (reports) await orLogged(reports.forget(String(bot.id)), "bot.remove_reports_failed", undefined, { bot: String(bot.id) });
	await orLogged(deleteAttachments({ conversationId: String(bot.id) }), "bot.remove_attachments_failed", undefined, { bot: String(bot.id) });
	await harness.commit(async (tx) => {
		const items = (await tx.doc(BotIndex)).items;
		const at = items.findIndex((candidate) => candidate.id === bot.id);
		if (at >= 0) items.splice(at, 1);
		await tx.retireDoc(BotMemoryDoc, bot.id);
		await tx.retireDoc(BotSkillsDoc, bot.id);
		await tx.retireDoc(FormsDoc, bot.id);
		await tx.retireDoc(ResultsDoc, bot.id);
		await tx.retireDoc(BriefDoc, bot.id);
		await tx.retireDoc(CalendarReceipts, bot.id);
		await tx.retireDoc(OutsideDoc, bot.id);
		(await tx.doc(LeftFolders)).items.push(...workplaces.containers().map(({ key }) => ({ folder: bot.folder, computer: key })));
	}, context);
}

export async function clearLeftFolders({ harness, workplaces }: Pick<Leaving, "harness" | "workplaces">): Promise<void> {
	const left = (await harness.snapshot(LeftFolders, context))?.items ?? [];
	const containers = workplaces.containers();
	const cleared = new Set<string>();
	for (const computer of new Set(left.map((item) => item.computer))) {
		const sandbox = containers.find((candidate) => candidate.key === computer)?.sandbox;
		for (const { folder } of left.filter((item) => item.computer === computer)) {
			const removed = sandbox ? await orLogged(sandbox.remove(folder).then(() => true), "bot.remove_container_folder_failed", false, { bot: folder, computer }) : true;
			if (!removed) break;
			cleared.add(`${computer}\n${folder}`);
		}
	}
	if (cleared.size === 0) return;
	await harness.commit(async (tx) => {
		const items = (await tx.doc(LeftFolders)).items;
		const kept = items.filter((item) => !cleared.has(`${item.computer}\n${item.folder}`));
		items.splice(0, items.length, ...kept);
	}, context);
}
