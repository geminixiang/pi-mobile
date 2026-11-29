import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { type ExecutionEnv, getOrThrow } from "@earendil-works/pi-durable/env";
import type { RemoteExecutionEnv } from "@earendil-works/pi-env";
import { log } from "pi-mobile-base/log";
import { sha256Hex } from "../../encoding.ts";
import { joinPath } from "../../mime.ts";
import { shellQuote } from "../../shell.ts";

const context = BACKGROUND_CONTEXT;

export const importedMarker = (state: string, folder: string) => `${state}/imported/${folder}`;

export const stagingOf = (state: string, folder: string) => `${state}/staging/${folder}`;

const NOTHING = "nothing imported";

export async function wasImported(env: RemoteExecutionEnv, state: string, folder: string): Promise<boolean> {
	const mark = await env.readTextFile(importedMarker(state, folder), context);
	return mark.ok && !mark.value.includes(NOTHING);
}

export async function importFolder(from: ExecutionEnv, to: RemoteExecutionEnv, { state, folder, root }: { state: string; folder: string; root: string }): Promise<void> {
	const marker = importedMarker(state, folder);
	if (getOrThrow(await to.exists(marker, context))) return;
	if (getOrThrow(await to.exists(root, context)) || !getOrThrow(await from.exists(from.cwd, context))) return mark(to, marker, NOTHING);
	const staging = stagingOf(state, folder);
	getOrThrow(await to.remove(staging, { recursive: true, force: true }, context));
	getOrThrow(await to.createDir(staging, { recursive: true }, context));
	const copied = new Map<string, string>();
	await copy(from, from.cwd, to, staging, "", copied);
	await verify(to, staging, copied);
	getOrThrow(await to.createDir(root.slice(0, root.lastIndexOf("/")), { recursive: true }, context));
	getOrThrow(await to.renameFile(staging, root, context));
	await mark(to, marker, `${copied.size} files`);
	log.info("linux.folder_imported", { folder, files: String(copied.size) });
}

async function copy(from: ExecutionEnv, source: string, to: RemoteExecutionEnv, target: string, relative: string, copied: Map<string, string>): Promise<void> {
	for (const entry of getOrThrow(await from.listDir(source, context))) {
		const path = relative ? `${relative}/${entry.name}` : entry.name;
		const into = `${target}/${entry.name}`;
		if (entry.kind === "directory") {
			getOrThrow(await to.createDir(into, undefined, context));
			await copy(from, joinPath(source, entry.name), to, into, path, copied);
			continue;
		}
		if (entry.kind !== "file") throw new Error(`cannot import ${path}: a ${entry.kind}`);
		const bytes = new Uint8Array(getOrThrow(await from.readBinaryFile(joinPath(source, entry.name), context)));
		getOrThrow(await to.writeFile(into, bytes, context));
		copied.set(path, await sha256Hex(bytes));
	}
}

async function verify(to: RemoteExecutionEnv, staging: string, copied: Map<string, string>): Promise<void> {
	const output: string[] = [];
	const listed = getOrThrow(await to.exec(`cd ${shellQuote(staging)} && find . -type f -exec sha256sum {} +`, {
			onOutput: (text, _context, info) => {
				if (info.stream === "stdout") output.push(text);
			},
		}, context));
	if (listed.exitCode !== 0) throw new Error(`checking the imported files failed with exit code ${listed.exitCode}`);
	const found = new Map(
		output
			.join("")
			.split("\n")
			.filter(Boolean)
			.map((line) => [line.slice(line.indexOf("  ./") + 4), line.slice(0, 64)] as const),
	);
	const wrong = [...copied].filter(([path, sha]) => found.get(path) !== sha).map(([path]) => path);
	if (wrong.length > 0 || found.size !== copied.size) throw new Error(`the imported copy differs from the phone folder (${wrong.slice(0, 3).join(", ") || `${found.size} files, expected ${copied.size}`}); the phone folder is unchanged`);
}

async function mark(to: RemoteExecutionEnv, marker: string, note: string): Promise<void> {
	getOrThrow(await to.createDir(marker.slice(0, marker.lastIndexOf("/")), { recursive: true }, context));
	getOrThrow(await to.writeFile(marker, `${new Date().toISOString()} ${note}\n`, context));
}
