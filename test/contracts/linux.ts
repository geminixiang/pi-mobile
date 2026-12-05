import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { withAbortSignal } from "@earendil-works/chord/context";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { localDaemon } from "@earendil-works/pi-env";
import type { PhoneApp } from "../../src/agent/platform.ts";
import { Workspace } from "../../src/agent/sandbox/workspace.ts";
import { linuxPhone } from "../../src/agent/sandbox/linux.ts";
import type { OpenDaemon } from "../../src/agent/sandbox/phone-connection.ts";
import { AgentRuntime } from "../../src/runtime/runtime.ts";
import { budgetOf } from "../../src/section.ts";
import { context, toolResults, turn } from "./fixtures.ts";
import { type Check, logged, platform, settings, settle } from "./setup.ts";

function daemons() {
	const counts = { opened: 0, exited: 0 };
	const github: (string | undefined)[] = [];
	const open = async (token: string, handlers: Parameters<OpenDaemon>[1], signedAs?: string) => {
		const child = spawn(localDaemon(), ["serve", "--token", token], { stdio: ["pipe", "pipe", "ignore"] });
		counts.opened += 1;
		github.push(signedAs);
		child.stdout.on("data", (data: Buffer) => handlers.onData(new Uint8Array(data)));
		child.on("exit", () => {
			counts.exited += 1;
			handlers.onClose({ kind: "disconnected", message: "the daemon exited" });
		});
		return { send: (data: Uint8Array) => void child.stdin.write(data), close: () => void child.stdin.end() };
	};
	return { open, counts, github };
}

async function allExited(counts: { opened: number; exited: number }): Promise<void> {
	for (let waited = 0; counts.exited < counts.opened && waited < 3000; waited += 20) await settle();
	assert.equal(counts.exited, counts.opened, "a daemon was still running after the work ended");
}

async function inWorkspace(run: (workspace: string) => Promise<void>): Promise<void> {
	const workspace = mkdtempSync(join(tmpdir(), "pi-linux-"));
	try {
		await run(workspace);
	} finally {
		rmSync(workspace, { recursive: true, force: true });
	}
}

function folderPhone(directory: string): PhoneApp {
	const folder = (name: string) => new NodeExecutionEnv({ cwd: join(directory, name) });
	return {
		folder,
		workspace: (name) => new Workspace(folder(name), join(directory, name), { git: false }),
		describe: () => "",
		folders: async () => readdirSync(directory),
		removeFolder: async (name) => rmSync(join(directory, name), { recursive: true, force: true }),
	};
}

function oldFolder(directory: string): Uint8Array {
	const big = Uint8Array.from({ length: 18 * 1024 * 1024 }, (_, i) => (i * 7) % 256);
	mkdirSync(join(directory, "bot", "sub", "deep"), { recursive: true });
	writeFileSync(join(directory, "bot", "notes.md"), "hello");
	writeFileSync(join(directory, "bot", "名字.txt"), "名字");
	writeFileSync(join(directory, "bot", "sub", "deep", "data.bin"), big);
	return big;
}

const ok = <T>(result: { ok: true; value: T } | { ok: false; error: Error }): T => {
	if (!result.ok) throw result.error;
	return result.value;
};

export const checks: Check[] = [
	[
		"on a Linux phone a bot's bash, its prompt and its file view all use its folder in the Linux workspace",
		() =>
			inWorkspace(async (workspace) => {
				const { open, counts } = daemons();
				const phone = linuxPhone(open, { workspace });
				const storage = new MemoryStorage();
				const runtime = await AgentRuntime.open(storage, settings, { ...platform, phone }, { onReport: () => undefined });
				try {
					const [bot] = await runtime.bots();
					assert(bot);
					const folder = join(workspace, bot.folder);
					await turn(runtime, bot.id, [fauxAssistantMessage([fauxToolCall("bash", { command: "pwd && echo hi > made.txt" })], { stopReason: "toolUse" }), fauxAssistantMessage("done")]);
					const bash = (await toolResults(storage, bot.id)).find((result) => result.name === "bash");
					assert.equal(bash?.isError, false);
					assert.equal(readFileSync(join(folder, "made.txt"), "utf8"), "hi\n");
					const prompt = phone.describe(bot.folder);
					assert(prompt.includes(`Your folder is ${folder}`));
					assert(linuxPhone(open).describe(bot.folder).length <= (budgetOf("files") ?? 0), "the Linux text does not fit the files section");
					const view = await runtime.workspace(bot.id);
					assert(view?.git);
					assert.deepEqual((await view.list(folder)).map((entry) => entry.name), ["made.txt"]);
					assert.equal(runtime.phoneFolder(bot.id)?.id, "linux");
					await allExited(counts);
				} finally {
					await runtime.close();
				}
			}),
	],
	[
		"a bot's Linux sessions carry the phone's GitHub token to Linux, an empty one when there is none, and a background one leaves it as it is",
		() =>
			inWorkspace(async (workspace) => {
				const { open, counts, github } = daemons();
				const phone = linuxPhone(open, { workspace });
				ok(await phone.folder("bot", { githubToken: "ghp_phone" }).exec("true", undefined, context));
				await allExited(counts);
				assert(github.length > 0 && github.every((value) => value === "ghp_phone"), `the folder's sessions passed ${JSON.stringify(github)}`);
				github.length = 0;
				await phone.workspace("bot", {}).list(join(workspace, "bot"));
				await allExited(counts);
				assert.deepEqual(github, [""]);
				github.length = 0;
				await phone.folders();
				await allExited(counts);
				assert.deepEqual(github, [undefined]);
				assert(phone.describe("bot").includes("GH_TOKEN is a placeholder"));
			}),
	],
	[
		"each operation opens its own daemon session, closed as soon as the operation ends",
		() =>
			inWorkspace(async (workspace) => {
				const { open, counts } = daemons();
				const env = linuxPhone(open, { workspace }).folder("bot", {});
				ok(await env.writeFile("note.txt", "one", context));
				await allExited(counts);
				assert.equal(ok(await env.readTextFile("note.txt", context)), "one");
				await allExited(counts);
				assert.equal(counts.opened, 2);
			}),
	],
	[
		"operations at the same time share one session",
		() =>
			inWorkspace(async (workspace) => {
				const { open, counts } = daemons();
				const env = linuxPhone(open, { workspace }).folder("bot", {});
				const results = await Promise.all(["a", "b", "c"].map((text) => env.exec(`sleep 0.2; echo ${text}`, undefined, context)));
				assert(results.every((result) => result.ok && result.value.exitCode === 0));
				assert.equal(counts.opened, 1);
				await allExited(counts);
			}),
	],
	[
		"an open reader keeps its session until it is closed",
		() =>
			inWorkspace(async (workspace) => {
				const { open, counts } = daemons();
				const env = linuxPhone(open, { workspace }).folder("bot", {});
				ok(await env.writeFile("big.bin", new Uint8Array(4096).fill(7), context));
				await allExited(counts);
				const reader = ok(await env.openBinaryReader("big.bin", undefined, context));
				ok(await env.fileInfo("big.bin", context));
				await settle(100);
				assert.equal(counts.opened - counts.exited, 1, "the reader's session closed under it");
				assert.equal(ok(await reader.read(0, 16, context)).length, 16);
				await reader.close(context);
				await allExited(counts);
			}),
	],
	[
		"output spilled to a file can still be read after its session is gone, and kept output older than a day is removed",
		() =>
			inWorkspace(async (workspace) => {
				const { open, counts } = daemons();
				const output = join(workspace, "output");
				mkdirSync(output);
				const [old, fresh] = [join(output, "old.log"), join(output, "fresh.log")];
				writeFileSync(old, "two days old");
				writeFileSync(fresh, "an hour old");
				utimesSync(old, new Date(Date.now() - 2 * 86_400_000), new Date(Date.now() - 2 * 86_400_000));
				utimesSync(fresh, new Date(Date.now() - 3_600_000), new Date(Date.now() - 3_600_000));
				const env = linuxPhone(open, { workspace, output }).folder("bot", {});
				const result = ok(await env.exec("seq 1 2000", { spill: { afterBytes: 100, afterLines: 10 } }, context));
				const kept = result.spillPath;
				assert(kept !== undefined && kept.startsWith(`${output}/`), `spilled to ${kept}`);
				await allExited(counts);
				assert((await env.readTextFile(kept, context)).ok);
				assert.deepEqual([existsSync(old), existsSync(fresh)], [false, true]);
			}),
	],
	[
		"an aborted command stops and its session closes",
		() =>
			inWorkspace(async (workspace) => {
				const { open, counts } = daemons();
				const env = linuxPhone(open, { workspace }).folder("bot", {});
				const result = await env.exec("sleep 30", undefined, withAbortSignal(AbortSignal.timeout(300), context));
				assert.equal(result.ok ? "finished" : result.error.code, "aborted");
				await allExited(counts);
			}),
	],
	[
		"a bot's folder is listed and removed through Linux",
		() =>
			inWorkspace(async (workspace) => {
				const { open, counts } = daemons();
				const phone = linuxPhone(open, { workspace });
				ok(await phone.folder("kept", {}).writeFile("a.txt", "a", context));
				ok(await phone.folder("gone", {}).writeFile("b.txt", "b", context));
				assert.deepEqual((await phone.folders()).sort(), ["gone", "kept"]);
				await phone.removeFolder("gone");
				assert.equal(existsSync(join(workspace, "gone")), false);
				assert.deepEqual(await phone.folders(), ["kept"]);
				await allExited(counts);
			}),
	],
	[
		"when Linux cannot open, the operation fails with its reason instead of running elsewhere",
		() =>
			inWorkspace(async (workspace) => {
				const env = linuxPhone(async () => {
					throw new Error("pi-linux is not built into this app yet");
				}, { workspace }).folder("bot", {});
				await assert.rejects(env.exec("true", undefined, context), /pi-linux is not built into this app yet/);
			}),
	],
	[
		"a bot's existing phone folder is copied into Linux once and verified, the phone copy stays, and later Linux edits are never copied over",
		() =>
			inWorkspace(async (workspace) => {
				const { open, counts } = daemons();
				const [old, state, linux] = ["old", "state", "linux"].map((name) => join(workspace, name));
				assert(old && state && linux);
				const big = oldFolder(old);
				const phone = () => linuxPhone(open, { workspace: linux, state, previous: folderPhone(old) });
				const env = phone().folder("bot", {});
				assert.equal(ok(await env.readTextFile("notes.md", context)), "hello");
				assert.deepEqual(new Uint8Array(readFileSync(join(linux, "bot", "sub", "deep", "data.bin"))), big);
				assert.equal(readFileSync(join(linux, "bot", "名字.txt"), "utf8"), "名字");
				assert.equal(readFileSync(join(old, "bot", "notes.md"), "utf8"), "hello");
				assert(existsSync(join(state, "imported", "bot")));
				ok(await env.writeFile("notes.md", "edited", context));
				assert.equal(ok(await phone().folder("bot", {}).readTextFile("notes.md", context)), "edited");
				await allExited(counts);
			}),
	],
	[
		"an import cut short starts over from the phone folder",
		() =>
			inWorkspace(async (workspace) => {
				const { open, counts } = daemons();
				const [old, state, linux] = ["old", "state", "linux"].map((name) => join(workspace, name));
				assert(old && state && linux);
				oldFolder(old);
				mkdirSync(join(state, "staging", "bot"), { recursive: true });
				writeFileSync(join(state, "staging", "bot", "half.txt"), "left by a killed import");
				const env = linuxPhone(open, { workspace: linux, state, previous: folderPhone(old) }).folder("bot", {});
				assert.equal(ok(await env.readTextFile("notes.md", context)), "hello");
				assert.equal(existsSync(join(linux, "bot", "half.txt")), false);
				assert.equal(existsSync(join(state, "staging", "bot")), false);
				await allExited(counts);
			}),
	],
	[
		"removing an imported bot's folder removes its Linux folder, its import mark and the phone folder; folders left only on the phone are listed",
		() =>
			inWorkspace(async (workspace) => {
				const { open, counts } = daemons();
				const [old, state, linux] = ["old", "state", "linux"].map((name) => join(workspace, name));
				assert(old && state && linux);
				oldFolder(old);
				mkdirSync(join(old, "left"));
				const phone = linuxPhone(open, { workspace: linux, state, previous: folderPhone(old) });
				ok(await phone.folder("bot", {}).fileInfo("notes.md", context));
				assert.deepEqual((await phone.folders()).sort(), ["bot", "left"]);
				await phone.removeFolder("bot");
				assert.deepEqual([existsSync(join(linux, "bot")), existsSync(join(state, "imported", "bot")), existsSync(join(old, "bot"))], [false, false, false]);
				await allExited(counts);
			}),
	],
	[
		"a removed bot's import leftovers are listed for the sweep and removed with its folder",
		() =>
			inWorkspace(async (workspace) => {
				const { open, counts } = daemons();
				const [state, linux] = ["state", "linux"].map((name) => join(workspace, name));
				assert(state && linux);
				mkdirSync(join(state, "staging", "cut-short"), { recursive: true });
				writeFileSync(join(state, "staging", "cut-short", "half.txt"), "left by a killed import");
				mkdirSync(join(state, "imported"), { recursive: true });
				writeFileSync(join(state, "imported", "marked-only"), "imported");
				const phone = linuxPhone(open, { workspace: linux, state });
				assert.deepEqual((await phone.folders()).sort(), ["cut-short", "marked-only"]);
				await phone.removeFolder("cut-short");
				await phone.removeFolder("marked-only");
				assert.deepEqual(await phone.folders(), []);
				assert.deepEqual([existsSync(join(state, "staging", "cut-short")), existsSync(join(state, "imported", "marked-only"))], [false, false]);
				await allExited(counts);
			}),
	],
	[
		"once a day, regenerable caches untouched for 14 days are removed, tools and modules stay, and what was freed is logged",
		() =>
			inWorkspace(async (workspace) => {
				const { open, counts } = daemons();
				const home = join(workspace, "root");
				const day = 86_400_000;
				const plant = (path: string, daysOld: number) => {
					mkdirSync(join(home, path, ".."), { recursive: true });
					writeFileSync(join(home, path), new Uint8Array(64 * 1024).fill(1));
					const when = new Date(Date.now() - daysOld * day);
					utimesSync(join(home, path), when, when);
				};
				const stale = [".cache/go-build/aa/old-d", ".cache/pip/http/old", ".npm/_cacache/content-v2/old", ".cache/pnpm/store/old"];
				const kept = [".cache/go-build/bb/fresh-d", "go/pkg/mod/cache/download/old.zip", ".cache/unknown/old"];
				for (const path of stale) plant(path, 20);
				plant(kept[0] ?? "", 2);
				plant(kept[1] ?? "", 30);
				plant(kept[2] ?? "", 30);
				const before = logged.length;
				const env = linuxPhone(open, { workspace, output: join(workspace, "output"), home }).folder("bot", {});
				ok(await env.writeFile("note.txt", "x", context));
				assert.deepEqual(stale.filter((path) => existsSync(join(home, path))), [], "a stale cache file was kept");
				assert.deepEqual(kept.filter((path) => !existsSync(join(home, path))), [], "a fresh cache, a module or an unknown folder was removed");
				const line = logged.slice(before).find((entry) => entry.event === "linux.tidied");
				assert(line && Number(line.fields.bytes) >= stale.length * 64 * 1024, `freed bytes not logged: ${JSON.stringify(line)}`);
				await allExited(counts);
			}),
	],
	[
		"an absolute path from before the import that no longer exists opens from the imported folder; other bots and paths are left alone",
		() =>
			inWorkspace(async (workspace) => {
				const { open, counts } = daemons();
				const [old, state, linux] = ["old", "state", "linux"].map((name) => join(workspace, name));
				assert(old && state && linux);
				oldFolder(old);
				writeFileSync(join(workspace, "outside.txt"), "a real absolute path");
				const phone = linuxPhone(open, { workspace: linux, state, previous: folderPhone(old) });
				ok(await phone.folder("bot", {}).fileInfo("notes.md", context));
				ok(await phone.folder("fresh", {}).writeFile("notes.md", "fresh bot", context));
				const imported = phone.workspace("bot", {});
				const text = await imported.read("/notes.md");
				assert.equal(text.kind === "text" ? text.text : text.kind, "hello");
				assert.equal(new TextDecoder().decode(await imported.bytes("/sub/deep/data.bin")).length > 0, true);
				const outside = await imported.read(join(workspace, "outside.txt"));
				assert.equal(outside.kind === "text" ? outside.text : outside.kind, "a real absolute path");
				await assert.rejects(phone.workspace("fresh", {}).read("/notes.md"));
				await assert.rejects(imported.read("/never-there.md"));
				await allExited(counts);
			}),
	],
];
