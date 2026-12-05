import type { When } from "../../src/triggers/plugin.ts";

export const SLOT_MINUTES = 30;
const SCHEDULE_BUFFER_MINUTES = 15;

export function signingDigests(output: string): string {
	const line = /^(?:Signer #\d+|V\d+ Signer(?: #\d+)?):? certificate SHA-256 digest: ([a-f0-9]{64})$/gm;
	return [...new Set([...output.matchAll(line)].map((match) => match[1]))].sort().join(",");
}

type Apk = { versionName: string; versionCode: number; signer: string; sha256: string; linux: boolean };

export function apkProblem(installed: Apk, baseline: Apk, linux: Apk, restoreSha: string | null): string | null {
	if (!restoreSha || restoreSha !== installed.sha256) return "Restore APK copy is missing or differs from the installed SHA-256; pull and verify the installed APK before changing it.";
	if ([baseline, linux].some((apk) => apk.signer !== installed.signer)) return "APK signer differs from the installed app; rebuild both test APKs with the installed app's signing key.";
	if ([baseline, linux].some((apk) => apk.versionCode !== installed.versionCode || apk.versionName !== installed.versionName)) {
		return `Rebuild both test APKs with installed versionName ${installed.versionName} and versionCode ${installed.versionCode} (test codes: ${baseline.versionCode}, ${linux.versionCode}); do not upgrade or downgrade during the slot.`;
	}
	if (baseline.linux || !linux.linux) return "Build the baseline with piLinux=false and the Linux APK with piLinux=true.";
	return null;
}

type BotId = number | string;
type SlotWhen = { kind: "once"; at: number } | { kind: Exclude<When["kind"], "once"> };
type ScheduleSnapshot = {
	bots: readonly { id: BotId; name: string }[];
	items: readonly { id: string; conversationId: BotId; name: string; state: "on" | "paused" | "fired"; when: SlotWhen }[];
	next: Readonly<Record<string, number>>;
	open: readonly { bot: BotId; title: string; state: "todo" | "waiting"; wake?: object; nextAt?: number }[];
	busy: readonly BotId[];
	now: number;
};

export function scheduleProblem({ bots, items, next, open, busy, now }: ScheduleSnapshot): string | null {
	const cutoff = now + (SLOT_MINUTES + SCHEDULE_BUFFER_MINUTES) * 60_000;
	const names = new Map(bots.map((bot) => [bot.id, bot.name]));
	const when = (at: number) => new Date(at).toISOString();
	const running = busy.find((id) => names.has(id));
	if (running !== undefined) return `Bot 「${names.get(running)}」在 ${when(now)} 正在執行；等它結束後再重跑預檢。`;
	for (const { id, conversationId, name, state, when: rule } of items) {
		if (state !== "on" || !names.has(conversationId)) continue;
		const due = next[id] ?? (rule.kind === "once" ? rule.at : undefined);
		const label = `Bot 「${names.get(conversationId)}」的排程「${name}」`;
		if (rule.kind !== "once" && rule.kind !== "daily") return `${label}可隨事件觸發（${when(now)} 檢查，無固定時間）；請用隔離測試裝置，不要暫停使用者排程。`;
		if (due === undefined || !Number.isFinite(due)) return `${label}沒有可驗證的下次時間（${when(now)} 檢查）；請先查排程狀態。`;
		if (due <= cutoff) return `${label}將在 ${when(due)} 到期；請另選時段（預檢到 ${when(cutoff)}）。`;
	}
	for (const item of open) {
		if (!names.has(item.bot)) continue;
		const label = `Bot 「${names.get(item.bot)}」的待辦「${item.title}」`;
		if (item.state === "waiting" && item.wake) return `${label}可隨通知觸發（${when(now)} 檢查，無固定時間）；請用隔離測試裝置。`;
		if (item.nextAt !== undefined && item.nextAt <= cutoff) return `${label}將在 ${when(item.nextAt)} 到期；請另選時段（預檢到 ${when(cutoff)}）。`;
	}
	return null;
}

export const STORE_ROOTS = ["/workspace", "/var/lib/pi-mobile/imported", "/var/lib/pi-mobile/staging"];

type StoreEntry = { path: string; folder: string; mtime: number };
type RestoreDecision = { kind: "restore" } | { kind: "keep-linux"; folders: StoreEntry[] };

export function restoreDecision(output: string, temporaryFolders: readonly string[]): RestoreDecision {
	const entries = output.trimEnd().split("\n").filter(Boolean).map((line) => {
		const [, mtime, root, folder] = /^(\d+) (.+)\/([^/]+)$/.exec(line) ?? [];
		if (!mtime || !root || !folder || !STORE_ROOTS.includes(root)) throw new Error(`Unreadable Linux store entry: ${line}`);
		return { path: `${root}/${folder}`, folder, mtime: Number(mtime) };
	});
	const folders = entries.filter(({ folder }) => !temporaryFolders.includes(folder));
	return folders.length === 0 ? { kind: "restore" } : { kind: "keep-linux", folders };
}
