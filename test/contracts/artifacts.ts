import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { ResultsDoc } from "../../src/agent/results.ts";
import { context, keepOpen, openRuntime, toolRuntime } from "./fixtures.ts";
import type { Check } from "./setup.ts";

export const checks: Check[] = [["artifacts read old files and result cards across Bots without touching their conversations", async () => {
	const storage = keepOpen(new MemoryStorage());
	const initial = await openRuntime(storage);
	const a = await initial.runtime.createBot({ name: "手冊", job: "", avatar: "coder" });
	const b = await initial.runtime.createBot({ name: "日報", job: "", avatar: "coder" });
	await initial.runtime.close();
	const seeded = await toolRuntime([], storage);
	await seeded.harness.commit(async (tx) => {
		for (const [bot, title] of [[a, "手冊頁面"], [b, "日報頁面"]] as const) {
			const call = fauxToolCall("write", { path: "report.html", content: `<title>${title}</title><p>用原檔案預覽</p>` });
			await tx.appendEntry(bot, { kind: "pi.assistant", model: [fauxAssistantMessage(call, { stopReason: "toolUse" })] });
			await tx.appendEntry(bot, { kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: call.id, toolName: call.name, isError: false, content: [{ type: "text", text: "saved" }], timestamp: 1 }] });
		}
		(await tx.doc(ResultsDoc, b)).cards.push({ kind: "alert", step: "evidence", source: "測試報告", quote: "這是已儲存的結果卡。" });
	}, context);
	await seeded.close();
	const { runtime } = await openRuntime(storage);
	try {
		const ids = [a, b];
		const before = await Promise.all(ids.map((id) => storage.scanEntries({ conversationId: id }, 100, undefined, context)));
		const [first, second] = await Promise.all(ids.map(runtime.artifacts));
		assert.deepEqual(first?.map(({ bot, title, label, target }) => ({ bot, title, label, target })), [
			{ bot: a, title: "手冊頁面", label: "HTML 頁面", target: { kind: "file", path: "report.html" } },
		]);
		assert.deepEqual(second?.map(({ bot, title, label }) => ({ bot, title, label })), [
			{ bot: b, title: "日報頁面", label: "HTML 頁面" },
			{ bot: b, title: "測試報告", label: "提醒" },
		]);
		assert.notEqual(first?.[0]?.key, second?.[0]?.key);
		assert.deepEqual(await Promise.all(ids.map((id) => storage.scanEntries({ conversationId: id }, 100, undefined, context))), before);
	} finally {
		await runtime.close();
	}
}]];
