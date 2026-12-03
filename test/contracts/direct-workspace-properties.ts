import assert from "node:assert/strict";
import fc from "fast-check";
import { HostSandbox } from "../../src/agent/sandbox/host.ts";
import type { Check } from "./setup.ts";

export const checks: Check[] = [
	[
		"property: a host without an engine cannot expose its home as a removable workspace",
		async () => {
			await fc.assert(fc.asyncProperty(fc.constantFrom("darwin", "linux", "windows"), fc.constantFrom("arm64", "x64"), fc.string({ maxLength: 24 }), async (os, arch, folder) => {
				const home = os === "windows" ? "C:/Users/personal" : "/home/personal";
				const host = { os, arch, home, id: "test-computer", name: "test", address: "device.invalid", key: "contract", user: "personal" };
				const workspace = new HostSandbox(host, "container", { minted: {} });
				try {
					assert.equal(workspace.direct, true, "an engine-less computer must be direct even with a stale container choice");
					assert.equal(workspace.root(folder), home);
					await assert.rejects(workspace.remove(folder), { message: "直接操作的電腦不會刪除檔案" });
				} finally {
					workspace.close();
				}
			}), { seed: 5381, numRuns: 32, includeErrorInReport: true });
		},
	],
];
