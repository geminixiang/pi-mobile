import { readdirSync, readFileSync } from "node:fs";

// why: files and folders (ending in /) under test/ that the check script does not name, each with what runs it instead
const NOT_A_CHECK: Record<string, string> = {
	"test/snapshot.ts": "helper for the snapshot checks",
	"test/fake-cliproxy.ts": "the CLIProxyAPI stand-in test/cliproxyapi.ts talks to",
	"test/bash/run.ts": "runs on a phone over DevTools",
	"test/screen/branches.ts": "reads the native step dispatch for test/plugins-node.ts",
	"test/contracts/": "found and run by test/contracts/run.ts, which the check script names",
	"test/device/": "scripts run against a phone or an emulator",
	"test/perf/": "measured on the S24",
	"test/manager/": "a model evaluation run by hand against real models (docs/research/manager-eval.md)",
};

const scripts = Object.values(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).scripts).join(" ");
const tests = readdirSync(new URL(".", import.meta.url), { recursive: true, encoding: "utf8" })
	.filter((file) => file.endsWith(".ts"))
	.map((file) => `test/${file.split("\\").join("/")}`);
const excused = (test: string) => Object.keys(NOT_A_CHECK).some((path) => test === path || (path.endsWith("/") && test.startsWith(path)));
const checks = tests.filter((test) => !excused(test));
const missing = checks.filter((test) => !scripts.includes(test));
const gone = Object.keys(NOT_A_CHECK).filter((path) => !tests.some((test) => test === path || (path.endsWith("/") && test.startsWith(path))));
if (missing.length > 0 || gone.length > 0) {
	if (missing.length > 0) console.error(`registered: ${missing.join(", ")} never run; add each to the check script in package.json, or to NOT_A_CHECK in test/registered.ts with what runs it instead`);
	if (gone.length > 0) console.error(`registered: NOT_A_CHECK names what is no longer there: ${gone.join(", ")}; remove it`);
	process.exit(1);
}
console.log(`registered: ${checks.length} test files run in npm run check`);
