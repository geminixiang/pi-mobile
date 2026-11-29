import { type Command, defineCommand, type IFileSystem } from "just-bash/browser";
import { Type } from "typebox";
import { check } from "../../parse.ts";
import type { FolderFetch } from "./folder-fetch.ts";
import { GIT_HOST } from "../../github-hosts.ts";

const WRITES_COMMITS = new Set(["commit", "merge", "rebase", "cherry-pick", "revert", "tag", "stash", "pull"]);
const TAKES_VALUE = new Set(["-C", "-c"]);

function subcommand(args: readonly string[]): string | undefined {
	for (let at = 0; at < args.length; at++) {
		const arg = args[at];
		if (arg === undefined) return undefined;
		if (TAKES_VALUE.has(arg)) at++;
		else if (!arg.startsWith("-")) return arg;
	}
	return undefined;
}

const Account = Type.Object({ login: Type.String(), id: Type.Number(), name: Type.Union([Type.String(), Type.Null()]) });

async function githubIdentity(fetch: FolderFetch): Promise<{ name: string; email: string } | undefined> {
	const response = await fetch("https://api.github.com/user", { headers: { Accept: "application/vnd.github+json" } });
	if (!response.ok) return undefined;
	const account = check(Account, await response.json(), "GitHub /user");
	if (!account.ok) return undefined;
	const { name, login, id } = account.value;
	return { name: name || login, email: `${id}+${login}@users.noreply.github.com` };
}

const NO_LINKS = new Set<PropertyKey>(["symlink", "readlink", "link"]);

function withoutLinks(fs: IFileSystem): IFileSystem {
	return new Proxy(fs, {
		get(target, key) {
			if (NO_LINKS.has(key)) return undefined;
			const value: unknown = Reflect.get(target, key);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
}

export function gitCommand(fetch: FolderFetch): Command {
	return defineCommand("git", async (args, ctx) => {
		const { createGit } = await import("just-git");
		const command = subcommand(args);
		const identity = WRITES_COMMITS.has(command ?? "") ? await githubIdentity(fetch) : undefined;
		const git = createGit({ network: { allowed: [GIT_HOST], fetch }, ...(identity ? { identity } : {}) });
		return git.execute(args, { ...ctx, fs: withoutLinks(ctx.fs) });
	});
}
