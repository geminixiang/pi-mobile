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
	const swipe = async (target, xs, moved) => {
		const send = (name, x) => {
			const event = new Event(name, { bubbles: true, cancelable: true });
			Object.defineProperty(event, "touches", { value: [{ clientX: x, clientY: 90 }] });
			target.dispatchEvent(event);
		};
		send("touchstart", xs[0]);
		for (const x of xs.slice(1)) {
			await sleep(30);
			send("touchmove", x);
			moved?.(x);
		}
		await sleep(150);
		send("touchend", xs.at(-1));
	};
	await wait(() => window.piController, "Open the configured app before running navigation tests");
	const controller = window.piController;
	tap("[data-tab=chat]");
	await wait(() => current() === "chat", "Chat did not open");
	const tabs = one(".tab-bar").getBoundingClientRect();
	const offset = () => one(".drawer-card").getBoundingClientRect().left;
	const drawer = (side) => one(`.drawer-${side}[data-shown]:not([inert])`);
	await swipe(one(".transcript"), [80, 110, 220, 300]);
	check(!drawer("left") && offset() === 0, "An interior swipe opened a drawer");
	await swipe(one(".transcript"), [12, 32, 120, innerWidth * 0.71], (x) => {
		check(Math.abs(offset() - (x - 32)) < 2, "Left drag did not follow movement since recognition");
		check(one(".tab-bar").getBoundingClientRect().left === tabs.left, "Bottom tabs moved with the drawer");
	});
	await wait(() => drawer("left"), "Left edge did not open the Bot 列表側欄");
	tap(".drawer-left .bot-row-open[data-current]");
	await wait(() => !one(".drawer-left[data-shown]"), "Picking the current Bot did not close its drawer");
	check(window.piController === controller && current() === "chat", "Drawer returned to a different conversation");
	await swipe(one(".transcript"), [innerWidth - 12, innerWidth - 32, innerWidth * 0.3, innerWidth - 44]);
	await wait(() => !one(".drawer-right[data-shown]"), "Reversed drag did not close the right drawer");
	await swipe(one(".transcript"), [innerWidth - 12, innerWidth - 32, innerWidth * 0.25]);
	await wait(() => drawer("right"), "Right edge did not open the Bot 資訊側欄");
	tap(".drawer-right .links-tap.model");
	await wait(() => one(".layer-sheet[data-back]"), "Model sheet did not open from the drawer");
	back();
	await wait(() => !one(".layer-sheet[data-back]"), "Back did not dismiss the drawer's sheet first");
	check(drawer("right"), "Dismissing the model sheet also closed the drawer");
	const drawerMemory = [...drawer("right").querySelectorAll(".panel-rows button")].find((button) => button.textContent.startsWith("記憶"));
	check(drawerMemory, "No drawer Memory action");
	drawerMemory.click();
	await wait(() => one(".stack-top[data-shown]"), "Memory did not open from the drawer");
	back();
	await wait(() => !one(".stack-top[data-shown]") && drawer("right"), "Back did not return to the right drawer");
	back();
	await wait(() => !one(".drawer-right[data-shown]"), "Back did not close the right drawer");
	tap('.chat-bar button[aria-label="Bot 列表側欄"]');
	await wait(() => drawer("left"), "Avatar did not open the left drawer");
	tap("[data-tab=inbox]");
	await wait(() => !drawer("left") && current() === "inbox", "Tabs did not leave the drawer");
	tap("[data-tab=chat]");
	await wait(() => !one(".drawer-left[data-shown]"), "Drawer reopened on tab return");
	tap("[data-tab=inbox]");
	await wait(() => one(".inbox-empty") || one(".inbox-cards"), "Inbox did not render");
	if (one(".inbox-empty")) {
		check(one(".inbox-empty p")?.textContent === "還沒有回條", "Missing honest inbox empty state");
		check(!document.body.innerText.includes("今天沒事"), "Empty inbox claims no work");
	}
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
	return "navigation: fixed tabs, drawer edge tracking and reversal, shared Bot list and info, sheets, memory, settings, and Back";
}
