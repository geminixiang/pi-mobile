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
	const slower = Promise.withResolvers<void>();
	const held = { active: false };
	const gated = new Proxy(storage, {
		get(target, key) {
			if (key === "scanEntries") return async (...args: Parameters<MemoryStorage["scanEntries"]>) => {
				if (held.active && args[0].conversationId === b) await slower.promise;
				return target.scanEntries(...args);
			};
			return Reflect.get(target, key, target);
		},
	});
	const { runtime } = await openRuntime(gated);
	const ids = [a, b];
	const before = await Promise.all(ids.map((id) => storage.scanEntries({ conversationId: id }, 100, undefined, context)));
	held.active = true;
	const showing = runtime.artifacts.view(ids);
	const partial = Promise.withResolvers<void>();
	const complete = Promise.withResolvers<void>();
	const stop = showing.subscribe(() => {
		const state = showing.read();
		if (state.rows.some((row) => row.bot === a)) partial.resolve();
		if (!state.loading) complete.resolve();
	});
	try {
		await partial.promise;
		assert.equal(showing.read().loading, true);
		assert.deepEqual(showing.read().rows.map((row) => row.bot), [a], "a local Bot renders before the other Bot finishes reading");
		slower.resolve();
		await complete.promise;
		const [first, second] = ids.map((id) => showing.read().rows.filter((row) => row.bot === id));
		assert.equal(runtime.artifacts.view(ids).read().rows.length, 3, "the next visit renders the cached rows before subscribing");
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
		slower.resolve();
		stop();
		await runtime.close();
	}
}]];
