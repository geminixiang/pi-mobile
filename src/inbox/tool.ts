import { defineExtension } from "@earendil-works/pi-durable";
import { Type } from "typebox";
import { defineAppTool, text } from "../agent/tools/common.ts";
import { CalendarReceipts } from "../calendar/receipts.ts";
import { itemsOf } from "../items/items.ts";
import { check } from "../parse.ts";
import { BotSkillsDoc, PUBLISH_BRIEF_SKILL } from "../skills/skills.ts";
import { BriefDoc, Cards } from "./brief.ts";

export const BriefExtension = defineExtension({
	name: "inbox_brief",
	tools: [defineAppTool({
		name: "publish_brief",
		groups: "always",
		effect: "direct",
		description: "Replace this Bot's read-only inbox brief. Only for Bots with the publish-brief skill. It creates no approval, delivery, or submission.",
		parameters: Type.Object({ cards: Type.Unknown({ description: "Card proposals in the installed publish-brief skill's format." }) }, { additionalProperties: false }),
		execute: async ({ cards }, api, context) => {
			const skills = await api.snapshot(BotSkillsDoc, api.conversationId, context);
			if (!skills?.skills.some((skill) => skill.name === PUBLISH_BRIEF_SKILL)) throw new Error("This Bot does not have the publish-brief skill installed.");
			const checked = check(Cards, cards, "回條");
			if (!checked.ok) throw new Error(checked.problem);
			if (new Set(checked.value.map((card) => card.key)).size !== checked.value.length) throw new Error("Card keys must be unique within a brief.");
			const refs = checked.value.flatMap((card) => card.fact ? [card.fact] : []);
			const [calendar, items] = await Promise.all([
				refs.some((ref) => ref.kind === "calendar") ? api.snapshot(CalendarReceipts, api.conversationId, context) : undefined,
				refs.some((ref) => ref.kind === "item") ? itemsOf(api, context) : [],
			]);
			const missing = refs.find((ref) => ref.kind === "calendar"
				? !calendar?.added.some((receipt) => receipt.id === ref.id)
				: !items.some((item) => item.bot === api.conversationId && item.id === ref.id));
			if (missing) throw new Error(`No own ${missing.kind} record for ${missing.id}. Omit the reference if unverified.`);
			await api.commit(async (tx) => {
				(await tx.doc(BriefDoc, api.conversationId)).latest = { publishedAt: api.now(), cards: checked.value };
			}, context);
			return text("Published the read-only brief. No external action was taken.");
		},
	})],
});
