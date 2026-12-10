import { execFileSync } from "node:child_process";

const BOT = "測試效能";
const BASE_URL = process.env.PERF_BASE_URL ?? "http://localhost:8399";
const PROVIDER = { kind: "custom", id: "perf", name: "perf", baseUrl: BASE_URL };
const KEY = "capacitor-storage_provider.perf.apiKey";
const ANSWERS = 30;

const [command, serial] = process.argv.slice(2);
if ((command !== "setup" && command !== "teardown") || !serial) throw new Error("Usage: node test/perf/fixture.ts setup|teardown <adb serial | ios>");
const ios = serial === "ios";
if (ios && !process.env.PERF_BASE_URL) throw new Error("The iPhone reaches the fixture model over the tailnet: set PERF_BASE_URL=http://<this Mac's tailnet name>:8399 and start the server with PERF_HOST=<this Mac's tailnet IP>");

const ui = (body: string) => execFileSync("./test/device/ui.sh", [`async () => { ${body} }`], { encoding: "utf8", env: process.env });
const reloadAndWait = () => {
	ui(`setTimeout(() => location.reload(), 500); return true;`);
	execFileSync("sleep", ["6"]);
	ui(`await until(() => window.piRuntime && window.piController, 30000); return true;`);
};

if (command === "setup") {
	if (!ios) execFileSync(process.env.ADB ?? `${process.env.HOME}/Library/Android/sdk/platform-tools/adb`, ["-s", serial, "reverse", "tcp:8399", "tcp:8399"]);
	const models = await fetch(`${ios ? BASE_URL : "http://127.0.0.1:8399"}/v1/models`).then(
		(response) => response.ok,
		() => false,
	);
	if (!models) throw new Error("Start the fixture model first: node test/perf/server.ts");
	ui(`
		const settings = JSON.parse(localStorage["pi-mobile.settings"]);
		const providers = [...JSON.parse(settings.providers).filter((p) => p.id !== "perf"), ${JSON.stringify(PROVIDER)}];
		settings.providers = JSON.stringify(providers);
		localStorage["pi-mobile.settings"] = JSON.stringify(settings);
		localStorage.removeItem("pi-mobile.models:${BASE_URL}");
		await window.Capacitor.Plugins.SecureStorage.internalSetItem({ prefixedKey: "${KEY}", data: JSON.stringify("perf"), sync: false, access: 0 });
		const bots = await window.piRuntime.bots();
		const id = bots.find((b) => b.name === "${BOT}")?.id ?? (await window.piRuntime.createBot({ name: "${BOT}", job: "", avatar: "🧪" }));
		localStorage["pi-mobile.lastBot"] = String(id);
		return id;
	`);
	reloadAndWait();
	console.log(
		ui(`
			const c = window.piController;
			const own = (await window.piRuntime.bots()).find((b) => b.name === "${BOT}");
			if (!own || String(c.id) !== String(own.id)) throw new Error("pi opened another bot after the reload, so nothing was changed in it: a notification or a link pi was opened from wins over the last bot. Restart pi from its icon (or adb shell am force-stop, then am start), then run setup again.");
			if (!window.piRuntime.models.some((model) => model.provider === "perf" && model.id === "perf-fixture")) throw new Error("The fixture model is not available; check its server and reload pi.");
			await c.setModel("perf", "perf-fixture");
			await c.setThinking("off");
			const have = document.querySelectorAll(".answer").length;
			for (let n = have + 1; n <= ${ANSWERS}; n++) {
				await c.send([{ type: "text", text: "build " + n }]);
				await sleep(600);
				if (!await until(() => document.querySelectorAll(".answer:not(.streaming)").length >= n && !busy(), 30000)) throw new Error("Fixture answer " + n + " did not finish: " + messages().slice(-4).join("; "));
			}
			return { bot: c.id, answers: document.querySelectorAll(".answer:not(.streaming)").length };
		`),
	);
} else {
	console.log(
		ui(`
			const bots = await window.piRuntime.bots();
			const bot = bots.find((b) => b.name === "${BOT}");
			if (bot) await window.piRuntime.removeBot(bot.id);
			const settings = JSON.parse(localStorage["pi-mobile.settings"]);
			settings.providers = JSON.stringify(JSON.parse(settings.providers).filter((p) => p.id !== "perf"));
			if (settings.defaultProvider === "perf") delete settings.defaultProvider;
			localStorage["pi-mobile.settings"] = JSON.stringify(settings);
			localStorage.removeItem("pi-mobile.models:${BASE_URL}");
			await window.Capacitor.Plugins.SecureStorage.internalRemoveItem({ prefixedKey: "${KEY}", sync: false });
			if (bot && localStorage["pi-mobile.lastBot"] === String(bot.id)) localStorage.removeItem("pi-mobile.lastBot");
			return { removed: bot?.id ?? null };
		`),
	);
	reloadAndWait();
}
