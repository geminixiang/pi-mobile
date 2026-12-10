const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const button = (label) =>
	[...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent.trim() === label);
const click = (label) => {
	const target = button(label);
	if (!target) throw new Error(`no button ${label}`);
	target.click();
};
const type = (text) => {
	const area = document.querySelector(".composer textarea");
	Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(area, text);
	area.dispatchEvent(new Event("input", { bubbles: true }));
};
const until = async (predicate, ms = 60000) => {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		if (predicate()) return true;
		await sleep(100);
	}
	return false;
};
const openBot = async (name) => {
	const tab = document.querySelector("[data-tab=bots]");
	if (!tab) throw new Error("Bot tab is missing");
	tab.click();
	if (!await until(() => document.querySelector(".bot-rows"), 5000)) throw new Error("Bot list did not open");
	const row = [...document.querySelectorAll(".bot-row-open")].find((item) => item.querySelector(".bot-name")?.textContent === name);
	if (!row) throw new Error("No Bot named " + name);
	row.click();
	if (!await until(() => document.querySelector(".bot-info-chat"), 5000)) throw new Error("Bot 資訊 did not open");
	document.querySelector(".bot-info-chat").click();
	if (!await until(() => document.querySelector(".composer textarea")?.getClientRects().length && !document.querySelector(".bot-info-chat"), 5000)) throw new Error("對話 did not open");
};
const busy = () => Boolean(button("停止") || button("插話"));
const messages = () => [...document.querySelectorAll(".prompt, .answer, .step, .divider")].map((e) => `${e.className}: ${e.textContent.replace(/\s+/g, " ").slice(0, 90)}`);
