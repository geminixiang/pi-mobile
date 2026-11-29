import { build, createLogger } from "vite";

// why: Node builtins that libraries import on paths the WebView never takes, so the bundle leaves them out; each read at the importing file in node_modules
const NEVER_RUN: Record<string, { builtins: string[]; why: string }> = {
	"@earendil-works/pi-mcp": { builtins: ["node:http", "node:process"], why: "its StdioTransport and its loopback sign-in server; pi reaches MCP over HTTP, a computer's over PipeTransport, and signs in through Platform.loopback" },
	"cross-spawn": { builtins: ["child_process", "fs", "path"], why: "starts the process of pi-mcp's StdioTransport" },
	which: { builtins: ["path"], why: "finds the command cross-spawn starts" },
	isexe: { builtins: ["fs"], why: "tells which whether a file can run" },
	"@earendil-works/pi-ai": { builtins: ["node:fs"], why: "reads /proc/self/environ only when process.versions.bun is set" },
};

const LEFT_OUT = /Module "([^"]+)" has been externalized for browser compatibility, imported by "[^"]*\/node_modules\/((?:@[^/"]+\/)?[^/"]+)\//;

function leftOutIn(message: string): string[] {
	const [, builtin, importer] = LEFT_OUT.exec(message) ?? [];
	return builtin && importer ? [`${importer} → ${builtin}`] : [];
}

const warnings: string[] = [];
const warn = (message: string) => void warnings.push(message);
const failure = await build({ customLogger: { ...createLogger("silent"), warn, warnOnce: warn }, logLevel: "warn", build: { write: false } }).then(
	() => undefined,
	(error: unknown) => (error instanceof Error ? error.message : String(error)),
);
if (failure !== undefined) {
	console.error(`bundle: the app does not build:\n${failure}`);
	process.exit(1);
}

const leftOut = new Set(warnings.flatMap(leftOutIn));
const known = new Set(Object.entries(NEVER_RUN).flatMap(([importer, { builtins }]) => builtins.map((builtin) => `${importer} → ${builtin}`)));
const unshimmed = [...leftOut].filter((pair) => !known.has(pair));
const stale = [...known].filter((pair) => !leftOut.has(pair));
if (unshimmed.length > 0 || stale.length > 0) {
	for (const pair of unshimmed)
		console.error(
			`bundle: ${pair} is left out of the bundle: the build passes, and the first call into it fails on the phone and nowhere else. Give the builtin a shim in src/shims/ with its alias in vite.config.ts (as node:util has); only if that code can never run in the WebView, add it to NEVER_RUN in test/bundle.ts with the reason`,
		);
	if (stale.length > 0) console.error(`bundle: NEVER_RUN lists what the bundle no longer leaves out: ${stale.join(", ")}; remove it (if Vite reworded its warning, update LEFT_OUT)`);
	process.exit(1);
}
console.log(`bundle: the app builds, and the ${known.size} Node builtins it leaves out are on paths the WebView never takes`);
