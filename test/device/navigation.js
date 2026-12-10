async () => {
	const check = (condition, message) => {
		if (!condition) throw new Error(message);
	};
	const wait = async (condition, message) => check(await until(condition, 5000), message);
	const one = (selector) => document.querySelector(selector);
	const tap = (selector) => {
		const element = one(selector);
		check(element && !element.closest("[inert], [hidden]"), `Not available: ${selector}`);
		element.click();
	};
	const current = () => one(".tab-bar [aria-current=page]")?.dataset.tab;
	const back = () => [...document.querySelectorAll("[data-back]")].at(-1)?.dispatchEvent(new KeyboardEvent("keydown", { key: "pi-back", bubbles: true }));
	const swipe = async (target, xs) => {
		const send = (name, x) => {
			const event = new Event(name, { bubbles: true, cancelable: true });
			Object.defineProperty(event, "touches", { value: [{ clientX: x, clientY: 90 }] });
			target.dispatchEvent(event);
		};
		send("touchstart", xs[0]);
		for (const x of xs.slice(1)) {
			await sleep(30);
			send("touchmove", x);
		}
		await sleep(150);
		send("touchend", xs.at(-1));
	};
	await wait(() => window.piController, "Open the configured app before running navigation tests");
	const controller = window.piController;
	tap("[data-tab=chat]");
	await wait(() => current() === "chat", "Chat did not open");
	check(!one('.chat-bar button[aria-label="Bot 列表"], .chat-bar button[aria-label="Bot 資訊"]'), "Old navigation buttons are still in the header");
	await swipe(one(".transcript"), [20, 55, 220, 300]);
	check(current() === "chat" && !one(".side-popup"), "A transcript swipe opened navigation");
	tap("[data-tab=inbox]");
	await wait(() => one(".inbox-empty p")?.textContent === "還沒有回條", "Missing honest inbox empty state");
	check(!document.body.innerText.includes("今天沒事"), "Empty inbox claims no work");
	tap("[data-tab=bots]");
	await wait(() => current() === "bots", "Bot did not open");
	tap('.tab-head button[aria-label="設定"]');
	await wait(() => one(".stack-top[data-shown] .screen"), "Settings did not open");
	back();
	await wait(() => !one(".stack-top"), "Back did not close Settings");
	check(current() === "bots", "Settings did not return to Bot");
	tap(".bot-row-open[data-current]");
	await wait(() => one(".bot-info-head")?.getBoundingClientRect().left < 1, "Bot 資訊 did not open");
	check(window.piController === controller, "Selecting the current Bot changed conversations");
	tap(".links-tap.model");
	await wait(() => one(".layer-sheet[data-back]"), "Model sheet did not open");
	back();
	await wait(() => !one(".layer-sheet[data-back]"), "Back did not dismiss the sheet first");
	check(one(".bot-info-head"), "Dismissing the sheet also closed Bot 資訊");
	await swipe(one(".bot-info-head"), [20, 55, 260, 45]);
	await wait(() => one(".bot-info-head")?.getBoundingClientRect().left < 1, "Reversed drag did not settle open");
	const memory = [...document.querySelectorAll(".panel-rows button")].find((button) => button.textContent.startsWith("記憶"));
	check(memory, "No Memory action");
	memory.click();
	await wait(() => one(".stack-top .stack-top[data-shown]"), "Memory did not open as a child of Bot 資訊");
	back();
	await wait(() => !one(".stack-top .stack-top"), "Back did not close Memory first");
	await swipe(one(".bot-info-head"), [20, 55, innerWidth * 0.8]);
	await wait(() => !one(".bot-info-head"), "Swipe did not return to Bot");
	check(current() === "bots", "Back from Bot 資訊 did not return to Bot");
	tap("[data-tab=chat]");
	await wait(() => current() === "chat", "Chat did not reopen");
	check(window.piController === controller, "Tab switch changed conversations");
	back();
	await wait(() => current() === "inbox", "Back from 對話 did not return to 收件匣");
	return "navigation: tabs, empty inbox, no side swipe, settings, Bot 資訊, model sheet, memory, reverse drag, and back";
}
