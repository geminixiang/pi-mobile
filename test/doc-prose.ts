import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const SCOPE = ["README.md", "DESIGN.md", "AGENTS.md", ":(glob)docs/**/*.md", ":(glob).pi/skills/**/*.md", ":(exclude)docs/releases/**"];
const FENCE = /^ {0,3}(`{3,}(?!`)|~{3,}(?!~))(.*)$/;
const INLINE_CODE = /(?<!`)(`+)(?!`)[^\n]*?(?<!`)\1(?!`)/g;
const COMMENT = /<!--[\s\S]*?-->/g;
const LINK_TARGET = /(?<=\]\()[^\s)]+/g;
const AUTOLINK = /<https?:\/\/[^\s>]+>|https?:\/\/[^\s<>)]+/g;
const RANGES = /(?:\d[\d,.]*(?:ms|s|px|KB|MB|GB|KiB|MiB|[%kKmM])?–[-−]?\d|\b[A-Z]\d*–[A-Z]\d*\b)/g;
const RULES = [
	{ number: 7, pattern: /\b(?:additionally|crucial|delve|enhance|foster|landscape|pivotal|showcase|testament|underscore|vibrant)\b/gi, fix: "Use a plain word" },
	{ number: 13, pattern: /[—–]/g, fix: "Use a comma or a period; reserve en dashes for ranges" },
	{ number: 18, pattern: /(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]\uFE0F?\u20E3)\uFE0F?/gu, fix: "Remove decorative emoji" },
	{ number: 19, pattern: /[‘’“”]/g, fix: "Use straight quotes" },
	{ number: 26, pattern: /\b(?:substrate|wedge|vector|nexus|primitive|harness|surface|scaffolding|paradigm|ratchet|north star|flywheel)(?:s|es|ed|ing)?\b/gi, fix: "Name the actual thing or action" },
];
const LITERALS = [
	{ file: "DESIGN.md", text: "✓ ✕ ⏭", reason: "The status glyphs rendered by the app" },
	{ file: "docs/design/computer-host.md", text: "☃", reason: "Example of a character the keyboard layout cannot type" },
	{ file: "docs/research/references.md", text: "DeepSeek Harness", reason: "Product name" },
];

const files = execFileSync("git", ["ls-files", "-z", "--", ...SCOPE], { encoding: "utf8" }).split("\0").filter(Boolean);
const findings = files.flatMap((file) => {
	const literals = LITERALS.filter((literal) => literal.file === file);
	const fence = { marker: "" };
	return readFileSync(file, "utf8").replace(COMMENT, (match) => match.replace(/[^\n]/g, " ")).split("\n").flatMap((line, index) => {
		const [, marker, rest] = FENCE.exec(line) ?? [];
		if (fence.marker) {
			if (marker?.startsWith(fence.marker) && rest?.trim() === "") fence.marker = "";
			return [];
		}
		if (marker) {
			fence.marker = marker;
			return [];
		}
		const prose = literals.reduce((text, literal) => text.replaceAll(literal.text, " "), line)
			.replace(INLINE_CODE, " ").replace(LINK_TARGET, " ").replace(AUTOLINK, " ").replace(RANGES, " ");
		return RULES.flatMap(({ number, pattern, fix }) => [...prose.matchAll(pattern)].map(([match]) =>
			`${file}:${index + 1}: unslop rule ${number}: ${JSON.stringify(match)}. ${fix}.`));
	});
});

for (const finding of findings) console.error(finding);
if (findings.length > 0) process.exit(1);
console.log(`doc-prose: ${files.length} tracked Markdown files pass unslop rules 7, 13, 18, 19 and 26`);
