import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import {
	type BinaryReader,
	type DirReader,
	type ExecutionEnv,
	type ExecutionError,
	type FileChange,
	type FileError,
	type FileInfo,
	type FileListing,
	type FileWatcher,
	getOrThrow,
	type ListFilesOptions,
	ok,
	type Result,
	type ShellExecOptions,
	type ShellExecResult,
	type TextLineReader,
	type WatchTarget,
} from "@earendil-works/pi-durable/env";
import { RemoteExecutionEnv } from "@earendil-works/pi-env";
import { log } from "pi-mobile-base/log";
import { messageOf, orLogged, sharedUntilFailure } from "pi-mobile-base/promise";
import { after, type Cancel, DAY } from "pi-mobile-base/time";
import { fromBase64, toBase64 } from "../../encoding.ts";
import { baseName } from "../../mime.ts";
import { Linux } from "../../plugins/linux.ts";
import { shellQuote } from "../../shell.ts";
import { SHOWN_AS_FILE } from "../files/extension.ts";
import type { FolderNetwork } from "../files/folder-network.ts";
import type { PhoneApp } from "../platform.ts";
import { importedMarker, importFolder, stagingOf, wasImported } from "./linux-import.ts";
import { type OpenDaemon, PhoneConnection } from "./phone-connection.ts";
import { WORKSPACE, Workspace } from "./workspace.ts";

const ENV_ID = "linux";
const OUTPUT = "/var/tmp/pi-output";
const STATE = "/var/lib/pi-mobile";
const HOME = "/root";
const CACHES = [".cache/go-build", ".cache/pip", ".npm/_cacache", ".cache/pnpm"];
const CACHE_DAYS = 14;

const describe = (root: string) =>
	[
		`read, write, edit, and bash run in Alpine Linux (aarch64) on this phone, as root, with internet. Your folder is ${root}: bash starts there and relative paths resolve there; it is private and kept across conversations. Put there what the user will want as a file or what is too long for the conversation; short facts go in memory. A file the user names is probably there already: ls before saying it is missing. Your folder used to be /, so /notes.md in earlier messages is notes.md in your folder now.`,
		"Only BusyBox and apk come installed: `apk add` what you need first (git, go, python3, nodejs…); it stays installed.",
		"Each bash call starts clean: what it left running is stopped and /tmp may be emptied, so keep files in your folder and start no servers or background jobs.",
		"Commands run several times slower than on a computer (a cold go build or go test takes minutes): give a long command no timeout and wait.",
		"git and gh over https act as the user (GH_TOKEN is a placeholder; never auth login); if unset, set git user.name and user.email from `gh api user`. A GitHub 401/403 means the user must add GitHub in 設定 › 帳號.",
		SHOWN_AS_FILE,
	].join(" ");

type OpenLinux = (...args: [...Parameters<OpenDaemon>, github: string | undefined]) => ReturnType<OpenDaemon>;

const githubOf = (network: FolderNetwork | undefined) => (network ? (network.githubToken ?? "") : undefined);

interface Lease {
	env(cwd: string): RemoteExecutionEnv;
	release(): void;
}

class Session {
	readonly connection: PhoneConnection;
	users = 0;

	constructor(open: OpenLinux, github: string | undefined) {
		this.connection = new PhoneConnection({
			open: (token, handlers) => open(token, handlers, github),
			onLog: (text) => log.warn("linux.daemon_output", { text }),
			onStatus: (status) => log.info("linux.connection", { status: status.kind, ...(status.kind === "lost" ? { reason: status.reason } : {}) }),
		});
	}
}

class Sessions {
	readonly #open: OpenLinux;
	#current: Session | undefined;
	#closing: Cancel | undefined;

	constructor(open: OpenLinux) {
		this.#open = open;
	}

	lease(network?: FolderNetwork): Lease {
		this.#closing?.();
		this.#closing = undefined;
		const session = this.#current ?? new Session(this.#open, githubOf(network));
		this.#current = session;
		session.users += 1;
		const held = { released: false };
		return {
			env: (cwd) => new RemoteExecutionEnv({ connection: session.connection, id: ENV_ID, cwd }),
			release: () => {
				if (held.released) return;
				held.released = true;
				this.#release(session);
			},
		};
	}

	async run<T>(cwd: string, work: (env: RemoteExecutionEnv) => Promise<T>, network?: FolderNetwork): Promise<T> {
		const lease = this.lease(network);
		try {
			return await work(lease.env(cwd));
		} finally {
			lease.release();
		}
	}

	#release(session: Session): void {
		session.users -= 1;
		if (session.users > 0) return;
		// why: a tool's env calls follow one another within one task, so closing on the next turn of the event loop keeps them on one daemon without keeping it open while the model thinks
		this.#closing = after(0, () => {
			if (session.users > 0) return;
			session.connection.close();
			if (this.#current === session) this.#current = undefined;
		});
	}
}

class LinuxEnv implements ExecutionEnv {
	readonly id = ENV_ID;
	cwd: string;
	readonly #sessions: Sessions;
	readonly #ready: () => Promise<void>;
	readonly #output: string;
	readonly #network: FolderNetwork;
	readonly #running = new Set<RemoteExecutionEnv>();

	constructor(sessions: Sessions, root: string, output: string, network: FolderNetwork, ready: () => Promise<void>) {
		this.cwd = root;
		this.#sessions = sessions;
		this.#ready = ready;
		this.#output = output;
		this.#network = network;
	}

	async #use<T>(work: (env: RemoteExecutionEnv) => Promise<T>): Promise<T> {
		await this.#ready();
		return this.#sessions.run(this.cwd, work, this.#network);
	}

	async #hold<H, E>(open: (env: RemoteExecutionEnv) => Promise<Result<H, E>>, wrap: (handle: H, release: () => void) => H): Promise<Result<H, E>> {
		await this.#ready();
		const lease = this.#sessions.lease(this.#network);
		try {
			const opened = await open(lease.env(this.cwd));
			if (!opened.ok) lease.release();
			return opened.ok ? ok(wrap(opened.value, lease.release)) : opened;
		} catch (error) {
			lease.release();
			throw error;
		}
	}

	absolutePath(path: string, context: Context): Promise<Result<string, FileError>> {
		return this.#use((env) => env.absolutePath(path, context));
	}

	joinPath(parts: string[], context: Context): Promise<Result<string, FileError>> {
		return this.#use((env) => env.joinPath(parts, context));
	}

	readTextFile(path: string, context: Context): Promise<Result<string, FileError>> {
		return this.#use((env) => env.readTextFile(path, context));
	}

	openTextLineReader(path: string, context: Context): Promise<Result<TextLineReader, FileError>> {
		return this.#hold(
			(env) => env.openTextLineReader(path, context),
			(reader, release) => ({ readLine: (inner) => reader.readLine(inner), close: (inner) => reader.close(inner).finally(release) }),
		);
	}

	readTextLines(path: string, options: { maxLines?: number } | undefined, context: Context): Promise<Result<string[], FileError>> {
		return this.#use((env) => env.readTextLines(path, options, context));
	}

	readBinaryFile(path: string, context: Context): Promise<Result<Uint8Array, FileError>> {
		return this.#use((env) => env.readBinaryFile(path, context));
	}

	openBinaryReader(path: string, options: { noFollow?: boolean } | undefined, context: Context): Promise<Result<BinaryReader, FileError>> {
		return this.#hold(
			(env) => env.openBinaryReader(path, options, context),
			(reader, release) => ({
				info: (inner) => reader.info(inner),
				read: (offset, length, inner) => reader.read(offset, length, inner),
				scanLines: (range, inner) => reader.scanLines(range, inner),
				close: (inner) => reader.close(inner).finally(release),
			}),
		);
	}

	writeFile(path: string, content: string | Uint8Array, context: Context): Promise<Result<void, FileError>> {
		return this.#use((env) => env.writeFile(path, content, context));
	}

	appendFile(path: string, content: string | Uint8Array, context: Context): Promise<Result<void, FileError>> {
		return this.#use((env) => env.appendFile(path, content, context));
	}

	truncateFile(path: string, size: number, context: Context): Promise<Result<void, FileError>> {
		return this.#use((env) => env.truncateFile(path, size, context));
	}

	flushFile(path: string, context: Context): Promise<Result<void, FileError>> {
		return this.#use((env) => env.flushFile(path, context));
	}

	renameFile(sourcePath: string, destinationPath: string, context: Context): Promise<Result<void, FileError>> {
		return this.#use((env) => env.renameFile(sourcePath, destinationPath, context));
	}

	fileInfo(path: string, context: Context): Promise<Result<FileInfo, FileError>> {
		return this.#use((env) => env.fileInfo(path, context));
	}

	listDir(path: string, context: Context): Promise<Result<FileInfo[], FileError>> {
		return this.#use((env) => env.listDir(path, context));
	}

	listFiles(path: string, options: ListFilesOptions | undefined, context: Context): Promise<Result<FileListing, FileError>> {
		return this.#use((env) => env.listFiles(path, options, context));
	}

	openDirReader(path: string, context: Context): Promise<Result<DirReader, FileError>> {
		return this.#hold(
			(env) => env.openDirReader(path, context),
			(reader, release) => ({ next: (count, inner) => reader.next(count, inner), close: (inner) => reader.close(inner).finally(release) }),
		);
	}

	watch(targets: readonly WatchTarget[], onChange: (change: FileChange) => void, context: Context): Promise<Result<FileWatcher, FileError>> {
		return this.#hold(
			(env) => env.watch(targets, onChange, context),
			(watcher, release) => ({ mode: watcher.mode, stop: (inner) => watcher.stop(inner).finally(release) }),
		);
	}

	canonicalPath(path: string, context: Context): Promise<Result<string, FileError>> {
		return this.#use((env) => env.canonicalPath(path, context));
	}

	exists(path: string, context: Context): Promise<Result<boolean, FileError>> {
		return this.#use((env) => env.exists(path, context));
	}

	createDir(path: string, options: { recursive?: boolean } | undefined, context: Context): Promise<Result<void, FileError>> {
		return this.#use((env) => env.createDir(path, options, context));
	}

	remove(path: string, options: { recursive?: boolean; force?: boolean } | undefined, context: Context): Promise<Result<void, FileError>> {
		return this.#use((env) => env.remove(path, options, context));
	}

	createTempDir(prefix: string | undefined, context: Context): Promise<Result<string, FileError>> {
		return this.#use((env) => env.createTempDir(prefix, context));
	}

	createTempFile(options: { prefix?: string; suffix?: string } | undefined, context: Context): Promise<Result<string, FileError>> {
		return this.#use((env) => env.createTempFile(options, context));
	}

	exec(command: string | readonly string[], options: ShellExecOptions | undefined, context: Context): Promise<Result<ShellExecResult, ExecutionError>> {
		return this.#use(async (env) => {
			this.#running.add(env);
			try {
				return await kept(env, this.#output, await env.exec(command, options, context));
			} finally {
				this.#running.delete(env);
			}
		});
	}

	async cleanup(context: Context): Promise<void> {
		await Promise.all([...this.#running].map((env) => env.cleanup(context)));
	}
}

async function kept(env: RemoteExecutionEnv, output: string, result: Result<ShellExecResult, ExecutionError>): Promise<Result<ShellExecResult, ExecutionError>> {
	const spill = result.ok ? result.value.spillPath : result.error.spillPath;
	if (spill === undefined) return result;
	const path = `${output}/${baseName(spill)}`;
	const moved = await env.exec(`mkdir -p ${shellQuote(output)} && mv -f -- ${shellQuote(spill)} ${shellQuote(path)}`, undefined, BACKGROUND_CONTEXT);
	if (!moved.ok || moved.value.exitCode !== 0) {
		log.warn("linux.output_not_kept", { path: spill, problem: moved.ok ? `exit ${moved.value.exitCode}` : moved.error.message });
		return result;
	}
	if (result.ok) return ok({ ...result.value, spillPath: path });
	result.error.spillPath = path;
	return result;
}

export function linuxPhone(
	open: OpenLinux,
	{ workspace = WORKSPACE, state = STATE, output = OUTPUT, home = HOME, previous }: { workspace?: string; state?: string; output?: string; home?: string; previous?: PhoneApp } = {},
): PhoneApp {
	const sessions = new Sessions(open);
	const made = new Map<string, Promise<void>>();
	const tidied = { at: 0 };
	const root = (folder: string) => `${workspace}/${folder}`;
	const prepare = async (env: RemoteExecutionEnv, folder: string) => {
		if (previous) await importFolder(previous.folder(folder, {}), env, { state, folder, root: root(folder) });
		getOrThrow(await env.createDir(root(folder), { recursive: true }, BACKGROUND_CONTEXT));
	};
	const tidy = async (network: FolderNetwork) => {
		if (Date.now() - tidied.at < DAY) return;
		tidied.at = Date.now();
		const aged = [[output, 0], ...CACHES.map((cache) => [`${home}/${cache}`, CACHE_DAYS - 1] as const)] as const;
		const script = ["freed=0", ...aged.map(([dir, days]) => `if [ -d ${shellQuote(dir)} ]; then before=$(du -sk ${shellQuote(dir)} | cut -f1); find ${shellQuote(dir)} -type f -mtime +${days} -delete 2>/dev/null; freed=$((freed + before - $(du -sk ${shellQuote(dir)} | cut -f1))); fi`), "echo $freed"].join("\n");
		const said: string[] = [];
		const onOutput = (text: string, _context: unknown, info: { stream: string }) => {
			if (info.stream === "stdout") said.push(text);
		};
		const removed = await sessions.run("/", (env) => env.exec(script, { onOutput }, BACKGROUND_CONTEXT), network);
		if (!removed.ok) return log.warn("linux.not_tidied", { problem: removed.error.message });
		log.info("linux.tidied", { bytes: String(Number(said.join("").trim() || 0) * 1024) });
	};
	const ready = (folder: string, network: FolderNetwork) => async () => {
		await sharedUntilFailure(made, folder, () => sessions.run("/", (env) => prepare(env, folder), network));
		await tidy(network);
	};
	const folderEnv = (folder: string, network: FolderNetwork) => new LinuxEnv(sessions, root(folder), output, network, ready(folder, network));
	const movedFrom = async (folder: string, path: string) => {
		if (!path.startsWith("/") || path.startsWith(`${root(folder)}/`)) return undefined;
		return (await sessions.run("/", (env) => wasImported(env, state, folder))) ? `${root(folder)}${path}` : undefined;
	};
	const here = () =>
		sessions.run("/", async (env) => {
			const names = await Promise.all([workspace, `${state}/imported`, `${state}/staging`].map((path) => namesIn(env, path)));
			return names.flat();
		});
	return {
		folder: folderEnv,
		workspace: (folder, network) => new Workspace(folderEnv(folder, network), root(folder), { git: true, moved: (path) => movedFrom(folder, path) }),
		describe: (folder) => describe(root(folder)),
		folders: async () => [...new Set([...(await here()), ...((await previous?.folders()) ?? [])])],
		removeFolder: async (folder) => {
			made.delete(folder);
			await sessions.run("/", async (env) => {
				for (const path of [root(folder), importedMarker(state, folder), stagingOf(state, folder)]) getOrThrow(await env.remove(path, { recursive: true, force: true }, BACKGROUND_CONTEXT));
			});
			await previous?.removeFolder(folder);
		},
	};
}

async function namesIn(env: RemoteExecutionEnv, path: string): Promise<string[]> {
	const listed = await env.listDir(path, BACKGROUND_CONTEXT);
	if (!listed.ok && listed.error.code === "not_found") return [];
	return getOrThrow(listed).map((entry) => entry.name);
}

type Arrived = { kind: "data"; session: number; data: string } | { kind: "closed"; session: number; reason: string };

export const linuxDaemon: OpenLinux = async (token, handlers, github) => {
	const early: Arrived[] = [];
	const known: { session: number | undefined } = { session: undefined };
	const listening = Promise.all([
		Linux.addListener("data", (event) => deliver({ kind: "data", ...event })),
		Linux.addListener("closed", (event) => deliver({ kind: "closed", ...event })),
	]);
	const stop = () => void listening.then((handles) => Promise.all(handles.map((handle) => handle.remove())));
	const deliver = (event: Arrived) => {
		if (known.session === undefined) return void early.push(event);
		if (event.session !== known.session) return;
		if (event.kind === "data") return handlers.onData(fromBase64(event.data));
		stop();
		handlers.onClose({ kind: "disconnected", message: event.reason });
	};
	await listening;
	try {
		known.session = (await Linux.open(github === undefined ? { token } : { token, github })).session;
	} catch (error) {
		stop();
		throw error;
	}
	const session = known.session;
	for (const event of early.splice(0)) deliver(event);
	return {
		send: (data) => void Linux.write({ session, data: toBase64(data) }).catch((error: unknown) => handlers.onClose({ kind: "disconnected", message: `writing to Linux failed: ${messageOf(error)}` })),
		close: () => {
			stop();
			void orLogged(Linux.close({ session }), "linux.close_failed", undefined);
		},
	};
};
