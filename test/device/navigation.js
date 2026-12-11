import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { Page, touches } from "./page.ts";

const serial = process.env.ANDROID_SERIAL;
assert(serial?.startsWith("emulator-"), "Set ANDROID_SERIAL to the test emulator");
const device = touches(serial);
assert.equal(device.adb("settings", "get", "secure", "navigation_mode").trim(), "2", "Enable gesture navigation on the emulator first");
const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });
const page = await Page.connect();
const baseline = process.argv.includes("--baseline");

const screenshot = (name) => {
	if (!out) return;
	const shot = execFileSync(process.env.ADB ?? `${process.env.HOME}/Library/Android/sdk/platform-tools/adb`, ["-s", serial, "exec-out", "screencap", "-p"]);
	writeFileSync(join(out, `${name}.png`), shot);
};
try {
	const geometry = await page.eval(`
		document.querySelector("[data-tab=chat]")?.click();
		if (!await until(() => transcript()?.clientHeight && document.querySelector(".composer"), 5000)) throw new Error("Open the configured app first");
		const article = document.createElement("article");
		article.className = "answer";
		article.dataset.swipeFixture = "";
		Object.assign(article.style, { position: "absolute", top: "29%", left: "16px", right: "16px", zIndex: "2" });
		article.innerHTML = '<div class="markdown"><p>對話手勢測試</p><div class="code"><pre><code></code></pre></div></div>';
		const pre = article.querySelector("pre");
		pre.style.whiteSpace = "pre";
		pre.style.overflowX = "auto";
		pre.style.overflowWrap = "normal";
		pre.querySelector("code").textContent = "const artifact = existingViewer; ".repeat(20);
		document.querySelector(".side-swipe").append(article);
		await sleep(400);
		const plain = article.querySelector("p");
		const start = innerWidth * 0.4;
		const y = (element) => element.getBoundingClientRect().top + element.offsetHeight / 2;
		if (pre.scrollWidth <= pre.clientWidth || !pre.contains(document.elementFromPoint(start, y(pre))) || !plain.contains(document.elementFromPoint(start, y(plain)))) throw new Error("Swipe targets are not visible and scrollable");
		return { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, plain: y(plain), code: y(pre) };
	`);
	const { width, height, dpr } = geometry;
	const swipe = (y, end, duration) => device.swipe(Math.round(width * dpr * 0.4), Math.round(y * dpr), Math.round(width * dpr * end), Math.round(y * dpr), duration);
	console.log(`Android mode 2, WebView ${width}×${height} CSS at ${dpr}×`);
	swipe(geometry.code, 0.12, 230);
	const scroll = await page.eval(`const pre = document.querySelector("[data-swipe-fixture] pre"); await until(() => pre.scrollLeft > 0, 1800); return pre.scrollLeft;`);
	assert(scroll > 0 && !(await page.eval(`return !!document.querySelector(".side-viewport[data-open]");`)), "Wide code must scroll instead of opening a drawer");
	console.log(`Wide code scrolled ${scroll} CSS px, with both drawers closed`);
	for (const [side, end, durations] of [["left", 0.96, [260]], ["right", 0.03, [150, 195, 240]]]) {
		const opened = async (remaining) => {
			const [duration, ...next] = remaining;
			if (!duration) return false;
			swipe(geometry.plain, end, duration);
			if (await page.eval(`return until(() => document.querySelector(".side-${side}[data-back]:not([inert])"), 1300);`)) return true;
			console.log(`${side} ${duration}ms: the swipe settled closed`);
			return opened(next);
		};
		assert(await opened(durations), `${side} drawer did not open from 40%`);
		await page.eval(`await sleep(280); return true;`);
		if (!baseline) assert(await page.eval(`const dock = document.querySelector(".tab-bar"); return dock.hidden || getComputedStyle(dock).visibility === "hidden";`), "Dock stayed visible with a drawer open");
		screenshot(side);
		device.input("keyevent", "4");
		assert(await page.eval(`return until(() => !document.querySelector(".side-viewport[data-open]"), 2500);`), `Back did not close the ${side} drawer`);
		console.log(`${side} drawer opened from 40%; Android Back closed it`);
	}
	if (!baseline) {
		for (const tab of ["inbox", "artifacts"]) {
			assert(await page.eval(`document.querySelector("[data-tab=${tab}]").click(); return until(() => document.querySelector(".${tab}-page") && transcript().getBoundingClientRect().height === 0, 2500);`), `${tab} did not replace the chat view`);
		}
		device.input("keyevent", "4");
		assert(await page.eval(`return until(() => document.querySelector("[data-tab=chat][aria-current=page]") && transcript().clientHeight, 2500);`), "Back did not return to chat");
	}
} finally {
	await page.eval(`
		document.querySelector("[data-swipe-fixture]")?.remove();
		return true;
	`);
	page.close();
}
