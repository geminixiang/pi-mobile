import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { checkedFiles } from "./no-comments.ts";

// why: release notes record their day, so a file they name may since be gone
const FROZEN = "docs/releases/";
// why: paths a doc names on purpose though no file is there, each only in the doc that tells its story
const ELSEWHERE: { in: string; why: string; paths: string[] }[] = [
	{ in: "docs/design/ui-package.md", why: "where the UI package came from, a report on the solid-trial branch, and design drafts kept out of git", paths: ["src/ui", "src/ui/", "src/ui/sideGesture.ts", "docs/research/solid-trial.md", ".pi/design/"] },
	{ in: "docs/architecture.md", why: "the design doc on the helpers branch", paths: ["docs/design/helpers.md"] },
	{ in: "docs/tools.md", why: "the log row that records its removal", paths: ["test/extensions.snapshot.json"] },
	{ in: "docs/research/just-bash.md", why: "files of cloudflare/computer", paths: ["packages/computer/src/backends/worker-shell/adapter.ts", "docs/12_worker_backend.md"] },
	{ in: "docs/research/mcp-2026-07-28.md", why: "a folder of the MCP specification's repo", paths: ["docs/specification/2026-07-28/"] },
	{ in: "docs/research/pi-durable-and-env.md", why: "files of pi's own repo", paths: ["packages/durable/docs/spec.md", "packages/env/docs/protocol.md", "packages/ai/README.md", "packages/env/README.md"] },
];
// why: what a build or a perf run leaves behind; git ignores these folders, so a clean checkout has none of them
const BUILT = ["android/app/build/", "ios/App/build/", "test/perf/out/"];

const files = checkedFiles();
const ROOTS = new Set(files.filter((file) => file.includes("/")).map((file) => file.split("/")[0] ?? ""));
const FOLDERS = new Set(files.flatMap((file) => file.split("/").slice(0, -1).map((_, index, parts) => parts.slice(0, index + 1).join("/"))));
const TRACKED = new Set(files);

function inRepo(path: string): boolean {
	const clean = normalize(path).replace(TRAILING_SLASH, "");
	return TRACKED.has(clean) || FOLDERS.has(clean);
}
const FENCE = "```";
const CODE = /`([^`\n]+)`/g;
const LINK = /\]\(([^)\s]+)\)/g;
const SPACES = /\s+/;
const NOT_ONE_PATH = /[*<>{}$…|=]/;
const PATH = /^[\w@.+/-]+/;
const TRAILING_DOTS = /\.+$/;
const TRAILING_SLASH = /\/$/;

function pathsIn(text: string): string[] {
	return text
		.split(SPACES)
		.filter((word) => !NOT_ONE_PATH.test(word))
		.map((word) => (PATH.exec(word.startsWith("./") ? word.slice(2) : word)?.[0] ?? "").replace(TRAILING_DOTS, ""))
		.filter((path) => path.includes("/") && ROOTS.has(path.split("/")[0] ?? ""));
}

function linksIn(line: string): string[] {
	return [...line.matchAll(LINK)].map(([, to = ""]) => to.split("#")[0] ?? "").filter((to) => to !== "" && !to.includes(":"));
}

type Named = { file: string; line: number; path: string; found: boolean };

function namedIn(file: string): Named[] {
	const fences = { open: false };
	return readFileSync(file, "utf8")
		.split("\n")
		.flatMap((text, index) => {
			if (text.trimStart().startsWith(FENCE)) {
				fences.open = !fences.open;
				return [];
			}
			const paths = fences.open ? pathsIn(text) : [...text.matchAll(CODE)].flatMap(([, code = ""]) => pathsIn(code));
			const links = fences.open ? [] : linksIn(text);
			return [
				...paths.map((path) => ({ file, line: index + 1, path, found: inRepo(path) || inRepo(join(dirname(file), path)) })),
				...links.map((path) => ({ file, line: index + 1, path, found: inRepo(join(dirname(file), path)) })),
			];
		});
}

const docs = files.filter((file) => file.endsWith(".md") && !file.startsWith(FROZEN));
const named = docs.flatMap(namedIn);
const excused = (name: Named) => BUILT.some((folder) => name.path.startsWith(folder)) || ELSEWHERE.some((entry) => entry.in === name.file && entry.paths.includes(name.path));
const missing = named.filter((name) => !name.found && !excused(name));
const stale = ELSEWHERE.flatMap((entry) => entry.paths.filter((path) => !named.some((name) => name.file === entry.in && name.path === path && !name.found)).map((path) => `${path} (${entry.in})`));

if (missing.length > 0 || stale.length > 0) {
	for (const { file, line, path } of missing)
		console.error(`${file}:${line}: ${path} is not in the repo. Write where it is now (git log --diff-filter=R --name-status finds a move); if the doc means a file that is gone, built, or in another repo, say so in the sentence and add the path to ELSEWHERE in test/doc-paths.ts with the reason`);
	if (stale.length > 0) console.error(`doc-paths: ELSEWHERE excuses paths its doc no longer names, or that exist again: ${stale.join(", ")}; remove them`);
	console.error(`doc-paths: ${missing.length} of ${named.length} paths and links in ${docs.length} docs lead nowhere`);
	process.exit(1);
}
console.log(`doc-paths: ${named.length} paths and links in ${docs.length} docs lead to a file in the repo, ${ELSEWHERE.flatMap((entry) => entry.paths).length} named on purpose though they are elsewhere`);
