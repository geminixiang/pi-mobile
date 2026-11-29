import { spawnSync } from "node:child_process";

const FLAG = "exactOptionalPropertyTypes";
// why: tsc has no way to turn a flag on for some files only (a second project still checks every file an included one imports), so this runs it with the flag and lets through the files below: the UI, whose props wait for a pass with the phone at hand. The list only shrinks
const NOT_YET_EXACT = new Set([
	"packages/pi-mobile-ui/src/elements/ChoiceRow.tsx",
	"src/app/App.tsx",
	"src/app/bots/BotPanel.tsx",
	"src/app/bots/Links.tsx",
	"src/app/chat/Chat.tsx",
	"src/app/chat/Composer.tsx",
	"src/app/session.ts",
	"src/app/settings/Settings.tsx",
	"src/calendar/CalendarGroup.tsx",
	"src/mcp/McpGroup.tsx",
	"src/triggers/TriggersGroup.tsx",
]);
const ERROR = /^(\S+?)\(\d+,\d+\): error TS\d+: /;
// why: tsc names a file relative to the folder it ran in by the file's real path, so a workspace package under a symlinked folder (macOS /tmp) comes out as ../../private/…; the end of the path is what is stable
const listed = (file: string) => [...NOT_YET_EXACT].find((path) => file === path || file.split("\\").join("/").endsWith(`/${path}`));

const run = spawnSync("npx", ["tsc", "--noEmit", "--pretty", "false", `--${FLAG}`], { encoding: "utf8" });
const errors = run.stdout.split("\n").flatMap((text) => {
	const file = ERROR.exec(text)?.[1];
	return file === undefined ? [] : [{ file, text }];
});
if (run.status !== 0 && errors.length === 0) {
	console.error(`exact-optional: tsc --${FLAG} failed without an error this check can read:\n${run.stdout}${run.stderr}`);
	process.exit(1);
}

const fresh = errors.filter(({ file }) => listed(file) === undefined);
const exact = [...NOT_YET_EXACT].filter((path) => !errors.some(({ file }) => listed(file) === path));
if (fresh.length > 0 || exact.length > 0) {
	for (const { text } of fresh) console.error(text);
	if (fresh.length > 0)
		console.error(
			`exact-optional: ${fresh.length} places pass undefined where a field is optional (tsc --${FLAG}). Leave the field out instead, ...(value === undefined ? {} : { key: value }); a value on its way into JSON or a native call may be typed Sparse<T> (src/parse.ts), since both drop the field`,
		);
	if (exact.length > 0)
		console.error(
			exact.length === NOT_YET_EXACT.size
				? `exact-optional: every file passes: put "${FLAG}": true in tsconfig.json and delete test/exact-optional.ts with its place in the check script`
				: `exact-optional: ${exact.join(", ")} no longer does it: remove it from NOT_YET_EXACT so the list only shrinks`,
		);
	process.exit(1);
}
console.log(`exact-optional: no file passes undefined for an optional field, except the ${NOT_YET_EXACT.size} UI files still listed`);
