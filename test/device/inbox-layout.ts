import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Page } from "./page.ts";

const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });
const page = await Page.connect();
const sizes = [[360, 780], [412, 892]] as const;
const failures: string[] = [];
try {
	await page.command("Emulation.setSafeAreaInsetsOverride", { insets: { top: 24, bottom: 24, left: 0, right: 0 } });
	for (const [width, height] of sizes) {
		await page.command("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
		const measured = await page.eval<{ size: number[]; dockGap: number; safeBottom: number; lastClearance: number; scrollEnd: number; maxLines: number; boxOverflow: number; clippedLabels: number }>(`
			if (!await until(() => innerWidth === ${width} && innerHeight === ${height}, 6000)) throw new Error("Viewport override did not apply");
			document.querySelector("[data-tab=inbox]").click();
			const tiles = () => [...document.querySelectorAll(".inbox-tile")];
			if (!await until(() => tiles().length === 4 && document.querySelector(".inbox-hero"), 6000)) throw new Error("Open a fixture with one decision and four published receipts");
			const scroller = document.querySelector(".inbox-scroll");
			const dock = document.querySelector(".tab-bar");
			await document.fonts.ready;
			scroller.scrollTop = 0;
			await sleep(300);
			const bottom = scroller.getBoundingClientRect().bottom;
			const lastTile = () => Math.max(...tiles().map(tile => tile.getBoundingClientRect().bottom));
			const lastClearance = bottom - lastTile();
			const dockRect = dock.getBoundingClientRect();
			const chips = [...document.querySelectorAll(".inbox-tile .brief-state")];
			if (chips.length < 4) throw new Error("The fixture must include chips across all four tiles");
			const chipLayout = chips.map(chip => {
				const box = chip.getBoundingClientRect();
				const tile = chip.closest(".inbox-tile").getBoundingClientRect();
				const range = document.createRange();
				const walker = document.createTreeWalker(chip, NodeFilter.SHOW_TEXT);
				const rects = [];
				for (let text = walker.nextNode(); text; text = walker.nextNode()) {
					range.selectNodeContents(text);
					rects.push(...range.getClientRects());
				}
				return { lines: new Set(rects.map(rect => Math.round(rect.top))).size,
					overflow: Math.max(0, tile.left - box.left, box.right - tile.right, box.bottom - tile.bottom),
					clipped: chip.innerText.includes("…") || rects.some(rect => rect.left < box.left - 1 || rect.right > box.right + 1 || rect.bottom > box.bottom + 1) };
			});
			scroller.scrollTop = scroller.scrollHeight;
			await sleep(200);
			const scrollEnd = bottom - lastTile();
			scroller.scrollTop = 0;
			await sleep(200);
			return { size: [innerWidth, innerHeight], dockGap: dockRect.top - bottom, safeBottom: innerHeight - dockRect.bottom,
				lastClearance, scrollEnd, maxLines: Math.max(...chipLayout.map(chip => chip.lines)),
				boxOverflow: Math.max(...chipLayout.map(chip => chip.overflow)), clippedLabels: chipLayout.filter(chip => chip.clipped).length };
		`);
		const label = `${width}x${height}`;
		console.log(label, JSON.stringify(measured));
		if (out) {
			const screenshot = await page.command("Page.captureScreenshot", { format: "png" });
			assert("data" in screenshot && typeof screenshot.data === "string", "DevTools did not return a screenshot");
			writeFileSync(join(out, `${label}.png`), Buffer.from(screenshot.data, "base64"));
		}
		if (measured.dockGap < 4 || measured.safeBottom < 23) failures.push(`${label}: the scrolling viewport or nav overlaps its safe area`);
		if (measured.lastClearance < 4 || measured.scrollEnd < 8) failures.push(`${label}: four tiles do not clear the bottom edge`);
		if (measured.maxLines > 2 || measured.boxOverflow > 1 || measured.clippedLabels) failures.push(`${label}: a tile chip exceeds two visible lines or its bounds`);
	}
} finally {
	await page.command("Emulation.clearDeviceMetricsOverride", {});
	await page.command("Emulation.setSafeAreaInsetsOverride", { insets: {} });
	page.close();
}
assert.deepEqual(failures, []);
