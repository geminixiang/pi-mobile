import type { PhoneApp } from "../platform.ts";
import { Workspace } from "../sandbox/workspace.ts";
import { SHOWN_AS_FILE } from "./extension.ts";
import { GH_USAGE } from "./gh-command.ts";
import { PhoneEnv, phoneFolderOwners, removePhoneFolder } from "./phone-env.ts";

const FOLDER = [
	"read, write, edit, and bash work in your own folder on this phone; / is its root and nothing outside it exists, and bash starts there, so todo.md and /todo.md are the same file. It is private and kept across conversations: put there what the user will want as a file, or what is too long for the conversation; short facts go in memory. A file the user names is probably already there: ls before saying it is missing, and work on it with bash rather than reading it whole.",
	SHOWN_AS_FILE,
	`bash runs built-in commands only (cat, ls, find, grep, sed, awk, jq, sort, uniq, wc, head, tail, cut, tr, diff, cp, mv, rm, mkdir, date, xargs, gzip…); no python or other programs: compute with awk or jq. git and gh reach GitHub as the user (gh has ${GH_USAGE}; clone with --depth 1); nothing else reaches the network.`,
].join(" ");

export const builtinPhone: PhoneApp = {
	folder: (folder, network) => new PhoneEnv(folder, network),
	workspace: (folder, network) => new Workspace(new PhoneEnv(folder, network), "/", { git: false }),
	describe: () => FOLDER,
	folders: phoneFolderOwners,
	removeFolder: removePhoneFolder,
};
