import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { build } from "vite";
import type { Check } from "./setup.ts";

export const checks: Check[] = [
	[
		"property: a bundled daemon hash is available offline without loading its bytes",
		async () => {
			const targets = [["darwin", "arm64"], ["darwin", "x64"], ["linux", "arm64"], ["linux", "x64"]] as const;
			const hashes = Object.fromEntries(targets.map(([os, arch], index) => [`${os}-${arch}`, index.toString(16).repeat(64)]));
			const bundle = await build({
				configFile: false,
				logLevel: "silent",
				define: { __PI_ENV_DAEMONS__: JSON.stringify(hashes) },
				build: {
					write: false,
					lib: { entry: fileURLToPath(new URL("../../src/agent/sandbox/daemon.ts", import.meta.url)), formats: ["es"] },
				},
			});
			assert(Array.isArray(bundle));
			const entry = bundle[0]?.output.find((item) => item.type === "chunk" && item.isEntry);
			assert(entry?.type === "chunk");
			const daemon: unknown = (await import(`data:text/javascript,${encodeURIComponent(entry.code)}`)).daemon;
			assert(typeof daemon === "function");
			await fc.assert(fc.asyncProperty(fc.constantFrom(...targets), async ([os, arch]) => {
				const found: unknown = await daemon(os, arch);
				assert(found && typeof found === "object" && "sha" in found);
				assert.equal(found.sha, hashes[`${os}-${arch}`]);
			}), { seed: 64169, numRuns: 16, includeErrorInReport: true });
		},
	],
];
