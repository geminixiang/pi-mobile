import assert from "node:assert/strict";
import { apkProblem, restoreDecision, scheduleProblem, signingDigests } from "../device/linux-slot.ts";
import type { Check } from "./setup.ts";

const installed = { versionCode: 2174, versionName: "0.21.74-personal", signer: "owner", sha256: "installed", linux: false };
const baseline = { ...installed, sha256: "baseline" };
const linux = { ...installed, sha256: "linux", linux: true };

export const checks: Check[] = [
	["Linux slot reads signer SHA-256 from both apksigner output formats", async () => {
		const digest = "a".repeat(64);
		assert.equal(signingDigests(`Signer #1 certificate SHA-256 digest: ${digest}`), digest);
		assert.equal(signingDigests(`V2 Signer: certificate SHA-256 digest: ${digest}\nV3 Signer: certificate SHA-256 digest: ${digest}`), digest);
	}],
	["Linux slot only accepts test APKs matching the backed-up package version and signing key", async () => {
		assert.equal(apkProblem(installed, baseline, linux, installed.sha256), null);
		assert.match(apkProblem(installed, { ...baseline, versionCode: 2100 }, linux, installed.sha256) ?? "", /Rebuild.*2174/);
		assert.match(apkProblem(installed, baseline, { ...linux, versionCode: 2200 }, installed.sha256) ?? "", /Rebuild.*2174/);
		assert.match(apkProblem(installed, baseline, { ...linux, versionName: "other" }, installed.sha256) ?? "", /Rebuild.*0\.21\.74-personal/);
		assert.match(apkProblem(installed, baseline, { ...linux, signer: "other" }, installed.sha256) ?? "", /signing key/);
		assert.match(apkProblem(installed, baseline, linux, null) ?? "", /Restore APK copy is missing/);
		assert.match(apkProblem(installed, baseline, linux, "different") ?? "", /installed SHA-256/);
	}],
	["Linux slot refuses real Bot activity or automation due through the end of its buffer", async () => {
		const now = Date.parse("2026-12-01T12:00:00Z");
		const due = Date.parse("2026-12-01T12:45:00Z");
		const check = { bots: [{ id: 1, name: "日常" }], items: [], next: {}, open: [], busy: [], now };
		const task: Parameters<typeof scheduleProblem>[0]["items"][number] = { id: "daily", conversationId: 1, state: "on", name: "午間", when: { kind: "daily" } };
		assert.match(scheduleProblem({ ...check, items: [task], next: { daily: due } }) ?? "", /日常.*12:45:00/);
		assert.equal(scheduleProblem({ ...check, items: [task], next: { daily: due + 1 } }), null);
		assert.equal(scheduleProblem({ ...check, items: [{ ...task, state: "paused" }], next: { daily: due } }), null);
		assert.equal(scheduleProblem({ ...check, items: [{ ...task, conversationId: 2 }], next: { daily: due } }), null);
		assert.match(scheduleProblem({ ...check, items: [{ ...task, when: { kind: "unlock" } }] }) ?? "", /日常.*可隨事件觸發/);
		assert.match(scheduleProblem({ ...check, items: [task] }) ?? "", /日常.*下次時間/);
		assert.match(scheduleProblem({ ...check, open: [{ bot: 1, title: "提醒", state: "todo", nextAt: due }] }) ?? "", /日常.*12:45:00/);
		assert.match(scheduleProblem({ ...check, busy: [1] }) ?? "", /日常.*正在執行/);
	}],
	["Linux slot holds restore for any non-temporary workspace, import marker or staging entry", async () => {
		assert.deepEqual(restoreDecision("1 /workspace/temporary\n2 /var/lib/pi-mobile/imported/temporary", ["temporary"]), { kind: "restore" });
		assert.deepEqual(restoreDecision("", []), { kind: "restore" });
		for (const parent of ["/workspace", "/var/lib/pi-mobile/imported", "/var/lib/pi-mobile/staging"]) {
			const path = `${parent}/real`;
			assert.deepEqual(restoreDecision(`1 /workspace/temporary\n42 ${path}`, ["temporary"]), { kind: "keep-linux", folders: [{ path, folder: "real", mtime: 42 }] });
		}
		assert.throws(() => restoreDecision("unreadable", []), /Unreadable Linux store entry/);
	}],
];
