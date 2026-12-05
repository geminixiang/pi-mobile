import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rmdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Page } from "./page.ts";
import { apkProblem, restoreDecision, scheduleProblem, signingDigests, SLOT_MINUTES, STORE_ROOTS } from "./linux-slot.ts";

const [mode, serial, baseline, linux, destination, ...extra] = process.argv.slice(2);
const emulated = /^emulator-\d+$/.test(serial ?? "");
const guardTest = mode === "--emulator-guard-test";
if (extra.length || !destination || !((mode === "--emulator" || guardTest) && emulated || mode === "--phone" && !emulated && serial?.includes(":"))) {
	throw new Error("Usage: node test/device/linux-s24.js --emulator|--emulator-guard-test|--phone SERIAL BASELINE.apk LINUX.apk NEW_OUTPUT_DIR");
}
const pkg = "dev.geminixiang.pimobile";
const activity = `${pkg}/.MainActivity`;
const root = fileURLToPath(new URL("../../", import.meta.url));
const out = resolve(destination);
const restoreApk = resolve(out, "restore.apk");
const sdk = process.env.ANDROID_HOME ?? `${process.env.HOME}/Library/Android/sdk`;
const adbPath = process.env.ADB ?? `${sdk}/platform-tools/adb`;
const tools = process.env.ANDROID_BUILD_TOOLS ?? `${sdk}/build-tools/37.0.0`;
const lock = emulated ? "/tmp/pi-emulator.lock" : `/tmp/pi-linux-s24-${serial.replaceAll(":", "_")}.lock`;
const prefix = `tmp linux ${randomUUID().slice(0, 8)}`;
const run = promisify(execFile);
const started = Date.now();
const UNLOCK_SECONDS = 90;
const slotEnd = started + SLOT_MINUTES * 60_000;
const testsEnd = slotEnd - 4 * 60_000;
const steps = [];
const problems = [];
const controller = new AbortController();
const cancel = () => controller.abort(new Error("interrupted"));
process.on("SIGINT", cancel);
process.on("SIGTERM", cancel);
const [provider, model] = [process.env.LINUX_TEST_PROVIDER, process.env.LINUX_TEST_MODEL];
if (Boolean(provider) !== Boolean(model)) throw new Error("Set both LINUX_TEST_PROVIDER and LINUX_TEST_MODEL, or neither");

let deadline = testsEnd;
let port;
let page;
let changed = false;
let whitelist;
let accessibility;
let accessibilityOn;
let keepAwake;
let installedApk;
let baselineApk;
let linuxApk;
let migrated;
let guardFixture;
let logSince = 0;
let restoring = false;

const assert = (condition, message) => { if (!condition) throw new Error(message); };
const elapsed = (at = started) => Math.round((Date.now() - at) / 100) / 10;
const save = (name, data) => writeFile(resolve(out, name), typeof data === "string" ? data : JSON.stringify(data, null, 2));
const report = (message) => console.log(`${elapsed()}s ${message}`);
const command = async (file, args, timeout = 15_000, env = process.env) => {
	assert(Date.now() < deadline, "stage deadline reached");
	const { stdout } = await run(file, args, { cwd: root, env, timeout: Math.max(1, Math.min(timeout, deadline - Date.now())), maxBuffer: 16 * 1024 * 1024, signal: restoring ? undefined : controller.signal });
	return stdout.trim();
};
const adb = (...args) => command(adbPath, ["-s", serial, ...args]);
const shell = (...args) => adb("shell", ...args);
const json = (value) => JSON.stringify(value);
const wait = (ms) => {
	assert(Date.now() + ms < deadline, "stage has no time left for the requested hold");
	return pause(ms, undefined, { signal: controller.signal });
};

async function step(name, seconds, work, required = false) {
	const at = Date.now();
	deadline = Math.min(testsEnd, at + (seconds + (emulated ? 0 : UNLOCK_SECONDS)) * 1000);
	report(`start ${name}`);
	try {
		controller.signal.throwIfAborted();
		await work();
		steps.push({ name, seconds: elapsed(at), status: "pass" });
		report(`pass ${name}`);
	} catch (error) {
		const reason = String(error);
		steps.push({ name, seconds: elapsed(at), status: "fail", reason });
		problems.push(`${name}: ${reason}`);
		report(`fail ${name}: ${reason}`);
		if (required) throw error;
	} finally {
		await save("timings.json", steps);
	}
}

async function until(description, work, seconds = 20) {
	const end = Math.min(deadline, Date.now() + seconds * 1000);
	while (Date.now() < end) {
		if (!restoring) controller.signal.throwIfAborted();
		const found = await work();
		if (found) return found;
		await pause(350, undefined, { signal: restoring ? undefined : controller.signal });
	}
	throw new Error(`Did not see ${description}`);
}

async function cdp(body, timeout = 4000) {
	const remaining = Math.max(1, Math.min(timeout, deadline - Date.now()));
	const timer = new AbortController();
	try {
		return await Promise.race([page.eval(body), pause(remaining, undefined, { signal: timer.signal }).then(() => { throw new Error("WebView did not respond before deadline"); })]);
	} finally {
		timer.abort();
	}
}

async function unlocked() {
	await shell("input keyevent KEYCODE_WAKEUP");
	await shell("wm dismiss-keyguard");
	if (emulated || !(await shell("dumpsys window policy")).includes("showing=true")) return;
	report("waiting for the user to unlock the phone");
	await until("the phone unlocked by the user", async () => !(await shell("dumpsys window policy")).includes("showing=true"), UNLOCK_SECONDS);
}

async function front() {
	await unlocked();
	await shell("am start -W -n", activity);
}

async function detach() {
	page?.close();
	page = undefined;
	if (!port) return;
	await adb("forward", "--remove", `tcp:${port}`);
	port = undefined;
}

async function attach() {
	for (let attempt = 1; ; attempt++) {
		try {
			return await attachOnce();
		} catch (error) {
			if (attempt === 3 || controller.signal.aborted) throw error;
			report(`retry attach after: ${error}`);
			await front();
		}
	}
}

async function attachOnce() {
	await detach();
	const pid = await shell("pidof", pkg);
	assert(/^\d+$/.test(pid), "pi main process missing");
	port = await adb("forward", "tcp:0", `localabstract:webview_devtools_remote_${pid}`);
	await until("piRuntime on the new WebView", async () => {
		const targets = await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(1500) }).then((r) => r.json(), () => []);
		if (!targets.some((t) => t.type === "page" && URL.canParse(t.url) && new URL(t.url).hostname === "localhost")) return false;
		page ??= await Page.connect(port);
		return cdp("return Boolean(window.piRuntime)");
	});
}

async function install(path) {
	await detach();
	const text = await command(adbPath, ["-s", serial, "install", "-r", resolve(path)], 90_000);
	assert(text.includes("Success"), text);
	await front();
	return text;
}

const apkHash = async (path) => createHash("sha256").update(await readFile(path)).digest("hex");

async function apkInfo(path) {
	const absolute = resolve(path);
	const first = (await command(`${tools}/aapt`, ["dump", "badging", absolute])).split("\n")[0];
	const info = /^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/.exec(first);
	assert(info?.[1] === pkg, `Expected APK for ${pkg}: ${first}`);
	const verification = await command(`${tools}/apksigner`, ["verify", "--print-certs", absolute]);
	const signer = signingDigests(verification);
	assert(signer, "APK signing certificate missing; verify the APK with apksigner");
	const entries = (await command("unzip", ["-Z1", absolute])).split("\n");
	return { path: absolute, versionName: info[3], versionCode: Number(info[2]), signer, sha256: await apkHash(absolute), linux: entries.includes("lib/arm64-v8a/libpilinux_embed.so") && entries.includes("assets/pi-linux/rootfs.tgz") };
}

async function evidence(name) {
	const battery = await shell("dumpsys battery");
	const power = await shell("dumpsys power | grep -Ei 'wakefulness|pimobile|display power'");
	const thermal = await shell("dumpsys thermalservice | grep -E 'Thermal Status|mStatus' || true");
	const app = await processes();
	const services = await shell(`dumpsys activity services ${pkg} | grep -E 'AgentService|LinuxService|isForeground' || true`);
	const storage = await shell("df -k /data; for f in /sys/class/net/wlan0/statistics/rx_bytes /sys/class/net/wlan0/statistics/tx_bytes; do echo \"$f\"; cat \"$f\" 2>&1; done; ip -s link show wlan0 2>&1 || true");
	const stats = await shell(`dumpsys batterystats ${pkg}`);
	const sample = { deviceSeconds: await deviceTime(), battery, power, thermal, app, services, storage, stats };
	await save(`${name}.json`, sample);
	return sample;
}

const processes = () => shell(`for p in $(pidof ${pkg} ${pkg}:linux); do printf '\\nPID %s\\n' "$p"; for f in cmdline cpuset oom_score_adj stat; do printf '%s: ' "$f"; cat /proc/$p/$f 2>&1; echo; done; dumpsys meminfo $p | grep -E 'TOTAL PSS|TOTAL RSS'; done`);
const deviceTime = async () => Number(await shell("date +%s"));
const logs = async () => (await adb("logcat", "-d", "-v", "epoch", "-s", "pi-linux:I")).split("\n").filter((line) => Number(line.trimStart().split(/\s/, 1)[0]) >= logSince && /linux\.(session|opened|open_failed|close_failed|reply_lost|tidied|egress_failed)\b/.test(line)).join("\n");
const routes = (log) => log.split("\n").filter((line) => line.includes("linux.session id="));
const charge = (sample) => Number(sample.battery.match(/Charge counter:\s*(\d+)/i)?.[1] ?? NaN);
const powerState = async () => shell("dumpsys power | grep 'mWakefulness=' | head -1");
const displayOff = (state) => state.includes("Asleep") || state.includes("Dozing");
const exemption = (allowed) => shell("cmd deviceidle whitelist", `${allowed ? "+" : "-"}${pkg}`);

async function newBot(label) {
	return cdp(`const rt = window.piRuntime;
	const id = await rt.createBot({ name: ${json(`${prefix} ${label}`)}, job: "", avatar: "coder" });
	for (const t of await rt.toolsets(id)) if (t.kind === "builtin" && t.id !== "files") await rt.setToolset(id, t.id, false);
	return id;`, 15_000);
}

async function file(bot, name, contents) {
	return cdp(`const env = window.piRuntime.phoneFolder(${json(bot)});
	const r = ${contents === undefined ? `await env.readTextFile(${json(name)}, {})` : `await env.writeFile(${json(name)}, ${json(contents)}, {})`};
	if (!r.ok) throw new Error(JSON.stringify(r.error)); return r.value ?? true;`, 30_000);
}

async function execute(bot, text, timeout = 30_000) {
	return cdp(`const env = window.piRuntime.phoneFolder(${json(bot)});
	let stdout = "";
	const r = await env.exec(${json(text)}, { onOutput: (chunk) => stdout += chunk }, {});
	if (!r.ok) throw new Error(JSON.stringify(r.error)); return { code: r.value.exitCode, stdout };`, timeout);
}

async function turn(bot, prompt) {
	await cdp(`const previous = window.linuxS24;
	if (previous?.running) await previous.bot.stop();
	previous?.stop(); previous?.bot.dispose();
	const bot = await window.piRuntime.openConversation(${json(bot)});
	${provider ? `await bot.setModel(${json(provider)}, ${json(model)});` : ""}
	const state = { bot, prompt: ${json(prompt)}, entries: [], running: false, sawRun: false, error: null };
	state.stop = bot.subscribe((view) => {
		state.entries = view.entries;
		state.running = Boolean(view.docs["pi.live"]?.run);
		state.sawRun ||= state.running;
	});
	window.linuxS24 = state;
	state.from = state.entries.length;
	state.waitFor = state.from;
	await bot.send([{ type: "text", text: state.prompt }]);
	return true;`, 10_000);
}

async function transcript() {
	return cdp(`const s = window.linuxS24;
	if (!s) throw new Error("test turn disappeared");
	const entries = s.entries.slice(s.from).flatMap((e) => (e.model ?? []).filter((m) => m.role === "assistant" || m.role === "toolResult").map((m) => ({ role: m.role, timestamp: m.timestamp, model: m.model, usage: m.usage, stopReason: m.stopReason, tool: m.toolName, error: m.isError, text: (m.content ?? []).filter((x) => x.type === "text").map((x) => x.text).join("\\n"), calls: (m.content ?? []).filter((x) => x.type === "toolCall").map(({ name, arguments: args }) => ({ name, args })) })));
	return { prompt: s.prompt, running: s.running, done: !s.running && s.entries.length > s.waitFor && (s.sawRun || entries.length > 0), error: s.error, entries };`);
}

const toolText = (state) => state.entries.filter((e) => e.role === "toolResult" && e.tool === "bash" && !e.error).map((e) => e.text).join("\n");
const hasCall = (state, marker) => state.entries.some((e) => e.calls.some((c) => c.name === "bash" && json(c.args).includes(marker)));
const askCommand = (script, then) => `這是隔離的暫時測試。請把下面這行當成 shell 指令，原樣執行一次，不要改寫、加 timeout 或重試。${then ? `完成後，再用另一個工具呼叫執行 ${then}，不要合併。` : "執行完就回報結果。"}\n${script}`;

async function finish(name, seconds = 40) {
	return until(`${name} turn to finish`, async () => {
		const state = await transcript();
		await save(`${name}-turn.json`, state);
		if (state.error) throw new Error(state.error);
		return state.done && state;
	}, seconds);
}

async function starting(marker, previous) {
	return until(`${marker} bash call and native session`, async () => {
		const state = await transcript();
		await save(`${marker}-start.json`, state);
		const opened = routes(await logs()).slice(previous.length);
		assert(!state.done, `${marker} turn finished before the command started`);
		return hasCall(state, marker) && opened.length > 0 && opened.at(-1);
	}, 30);
}

async function awake() {
	await unlocked();
}

async function asleep() {
	await shell("input keyevent KEYCODE_SLEEP");
	await until("display to sleep", async () => displayOff(await powerState()), 4);
	return deviceTime();
}

async function energy(label, bot) {
	const count = 120;
	const before = await evidence(`${label}-batch-before`);
	const batch = await cdp(`const env = window.piRuntime.phoneFolder(${json(bot)});
	let successful = 0;
	for (let i = 0; i < ${count}; i += 1) {
		let text = "";
		const r = await env.exec("printf '10\\\\n20\\\\n30\\\\n' | awk '{s+=\$1} END {print s}'", { onOutput: (chunk) => text += chunk }, {});
		if (r.ok && r.value.exitCode === 0 && text.trim() === "60") successful += 1;
	} return { successful };`, 80_000);
	const after = await evidence(`${label}-batch-after`);
	await asleep();
	const idleBefore = await evidence(`${label}-idle-before`);
	await wait(120_000);
	const idleAfter = await evidence(`${label}-idle-after`);
	await awake();
	const commandDelta = charge(before) - charge(after);
	const idleDelta = charge(idleBefore) - charge(idleAfter);
	await save(`${label}-energy.json`, { ...batch, count, commandDelta, idleDelta, idleSeconds: idleAfter.deviceSeconds - idleBefore.deviceSeconds, mAhPerCommand: !emulated && commandDelta > 3900 && batch.successful === count ? commandDelta / 1000 / count : null, idleMahPerHour: !emulated && idleDelta > 3900 ? idleDelta * 3.6 / (idleAfter.deviceSeconds - idleBefore.deviceSeconds) : null });
	assert(batch.successful === count, `${label}: ${batch.successful}/${count} commands returned 60`);
}

async function cost(label) {
	const output = await command("bash", ["test/device/tool-cost.sh", port], 70_000, { ...process.env, TOOL_COST_BOT_PREFIX: prefix });
	await save(`${label}-tool-cost.md`, output);
	assert(/全開 [\d,]*[1-9][\d,]* tokens，全關 [\d,]*[1-9][\d,]* tokens/.test(output), "the two model replies did not report token usage");
}

async function natural(label, bot) {
	await file(bot, "numbers.csv", "name,value\nA,10\nB,20\nC,30\n");
	await turn(bot, "把 numbers.csv 的 value 加起來，告訴我總數。");
	const sum = await finish(`${label}-sum`, 22);
	assert(sum.entries.some((entry) => entry.role === "assistant" && /\b60\b/.test(entry.text)), "sum did not return 60");
	await turn(bot, "把 numbers.csv 複製成 copied.csv，確認內容完全相同再回報。");
	await finish(`${label}-copy`, 22);
	assert(await file(bot, "copied.csv") === await file(bot, "numbers.csv"), "copied file does not match");
}

async function doze(bot, exempt) {
	const tag = exempt ? "doze-exempt" : "doze-normal";
	const network = "timeout 6 git ls-remote https://github.com/geminixiang/tiny-agent.git HEAD >/dev/null";
	const control = await execute(bot, network, 10_000);
	const before = routes(await logs());
	let unforced;
	try {
		await exemption(exempt);
		await turn(bot, askCommand(`echo ${tag}-start; sleep 9; printf '${tag}-local %s\\n' "$(date +%s)"; if ${network}; then result=ok; else result=failed; fi; printf '${tag}-network-%s %s\\n' "$result" "$(date +%s)"`));
		await starting(tag, before);
		await asleep();
		const forced = await shell("cmd deviceidle force-idle");
		const idle = await shell("cmd deviceidle get deep");
		assert(idle === "IDLE", `force-idle returned ${forced}; deep=${idle}`);
		await save(`${tag}-idle.txt`, `${forced}\n${idle}\n${await deviceTime()}`);
		await wait(16_000);
		await evidence(`${tag}-during`);
	} finally {
		const limit = deadline;
		deadline = Math.min(testsEnd, Date.now() + 10_000);
		try {
			const result = await shell("date +%s; cmd deviceidle unforce");
			unforced = Number(result.split("\n")[0]);
			await exemption(whitelist);
			await front();
		} finally {
			deadline = limit;
		}
	}
	const observeUntil = Math.min(deadline, Date.now() + 12_000);
	let state = await transcript();
	while (!state.done && !state.entries.some((entry) => entry.role === "toolResult" && entry.tool === "bash") && Date.now() + 500 < observeUntil) {
		await wait(350);
		state = await transcript();
	}
	await save(`${tag}-turn.json`, state);
	const output = toolText(state);
	const completed = Number(output.match(new RegExp(`${tag}-local (\\d+)`))?.[1]);
	const networkResult = output.match(new RegExp(`${tag}-network-(ok|failed) (\\d+)`));
	const beforeUnforce = completed > 0 && completed < unforced;
	await save(`${tag}-outcome.json`, { local: completed || null, unforced, beforeUnforce, networkControl: control.code === 0, network: networkResult?.[1] ?? "unknown", networkBeforeUnforce: Number(networkResult?.[2]) < unforced, modelFinished: state.done, modelErrors: state.entries.filter((entry) => entry.stopReason === "error").length });
	if (state.running) await cdp("await window.linuxS24.bot.stop(); return true;");
	assert(beforeUnforce || !exempt, "exempt Doze command did not reach its local marker before unforce");
}

async function scheduleGuard() {
	const state = await cdp(`const rt = window.piRuntime;
	await rt.triggers.sync();
	let snapshot;
	rt.triggers.subscribe((state) => { snapshot = state; })();
	const activeIds = await new Promise((resolve) => {
		const stop = rt.subscribeActivity((ids) => { stop(); resolve([...ids]); });
	});
	return { ...snapshot, busy: activeIds, bots: await rt.bots(), now: Date.now() };`, 18_000);
	const problem = scheduleProblem({ ...state, bots: state.bots.filter((bot) => !bot.name.startsWith(`${prefix} `)) });
	assert(!problem, problem);
}

async function guardRestore() {
	const { sha256 } = await installedPackage();
	if (sha256 === installedApk.sha256 || sha256 === baselineApk.sha256) return;
	assert(sha256 === linuxApk.sha256, "Installed APK is not a verified slot APK; do not replace it until the Linux store is checked.");
	assert(migrated, "Temporary guard Bot is missing; keep the Linux build until the store can be checked.");
	const bots = await cdp("return await window.piRuntime.bots();");
	const temporary = bots.filter((bot) => bot.name.startsWith(`${prefix} `) && bot.id !== guardFixture);
	assert(temporary.some((bot) => bot.id === migrated), "Cannot verify the identity of the guard Bot; leave Linux installed.");
	const inventory = await execute(migrated, `set -e; for dir in ${STORE_ROOTS.join(" ")}; do
		[ -e "$dir" ] || continue
		test -d "$dir" && test -r "$dir" && test -x "$dir" || exit 1
		for path in "$dir"/* "$dir"/.[!.]* "$dir"/..?*; do
			if [ -e "$path" ] || [ -L "$path" ]; then stat -c '%Y %n' "$path"; fi
		done
	done`);
	assert(inventory.code === 0, "Cannot inventory the Linux store; keep the Linux build until the files can be checked.");
	const decision = restoreDecision(inventory.stdout, temporary.map((bot) => bot.folder));
	await save("restore-guard.json", decision);
	if (decision.kind === "restore") return;
	await save("real-bot-touched.json", decision.folders);
	throw new Error("Linux data found outside this run's temporary bots. Keep the Linux build installed until the files in real-bot-touched.json are carried back.");
}

async function cleanup() {
	restoring = true;
	deadline = Math.min(slotEnd, Date.now() + 210_000);
	const at = Date.now();
	const failures = [];
	const attempt = async (label, work) => {
		try { await work(); } catch (error) { failures.push(`${label}: ${error}`); }
	};
	let restored = false;
	if (changed) {
		await attempt("export Linux log", async () => save("linux-logcat.txt", await logs()));
		await attempt("exit Doze", () => shell("cmd deviceidle unforce"));
		await attempt("restore exemption", () => exemption(whitelist));
		await attempt("APK restore", async () => {
			await front();
			await attach();
			await cdp("const s = window.linuxS24; if (s?.running) await s.bot.stop(); return true;");
			await guardRestore();
			await cdp(`const ids = (await window.piRuntime.bots()).filter((b) => b.name.startsWith(${json(`${prefix} `)})).map((b) => b.id);
			for (const id of ids) await window.piRuntime.removeBot(id);
			return ids.length;`, 45_000);
			assert(await apkHash(restoreApk) === installedApk.sha256, "Restore copy changed; replace it with the verified APK before restoring.");
			await save("restore.txt", await install(restoreApk));
			const { sha256 } = await installedPackage();
			await save("restored-apk.json", { expected: installedApk.sha256, installed: sha256 });
			assert(sha256 === installedApk.sha256, "installed APK does not match the preflight backup");
			restored = true;
		});
		for (const [key, value] of [["enabled_accessibility_services", accessibility], ["accessibility_enabled", accessibilityOn]]) {
			await attempt(`restore ${key}`, () => value === "null" ? shell("settings", "delete", "secure", key) : shell("settings", "put", "secure", key, `'${value}'`));
		}
		if (emulated) {
			await attempt("reset emulator battery", () => shell("dumpsys battery reset"));
			await attempt("restore emulator stay awake", () => shell("settings put global stay_on_while_plugged_in", keepAwake));
		}
	}
	await attempt("remove driver forward", detach);
	await save("cleanup.json", { seconds: elapsed(at), failures, restored });
	problems.push(...failures);
	report(failures.length ? `cleanup failed: ${failures.join("; ")}` : "cleanup complete");
}

async function installedPackage() {
	const paths = (await shell("pm path", pkg)).split("\n");
	const path = paths[0].match(/^package:(\/[^']+\/base\.apk)$/)?.[1];
	assert(paths.length === 1 && path, `Install a single, restorable APK for ${pkg} before the slot; split or missing APKs cannot be restored by this driver.`);
	const sha256 = (await shell("sha256sum", `'${path}'`)).split(" ")[0];
	assert(/^[a-f0-9]{64}$/.test(sha256), "Cannot hash the installed APK; check adb access before the slot.");
	return { path, sha256 };
}

async function main() {
	await step("preflight", 65, async () => {
		const initial = await shell("getprop ro.kernel.qemu");
		assert(emulated === (initial === "1"), "mode disagrees with the selected Android device");
		const installed = await installedPackage();
		const restoreSha = await command(adbPath, ["-s", serial, "pull", installed.path, restoreApk], 35_000).then(() => apkHash(restoreApk)).catch((error) => {
			throw new Error(`Restore APK copy could not be pulled or read; check adb and output-folder permissions, then retry: ${error}`);
		});
		[installedApk, baselineApk, linuxApk] = await Promise.all([restoreApk, baseline, linux].map(apkInfo));
		const problem = apkProblem({ ...installedApk, sha256: installed.sha256 }, baselineApk, linuxApk, restoreSha);
		assert(!problem, problem);
		assert(!installedApk.linux, "Start from the user's just-bash APK; a previous slot left Linux installed and may contain files to carry back.");
		const idle = await shell("cmd deviceidle get force");
		assert(idle === "false" || idle === "0", `Doze is already forced or unavailable: ${idle}`);
		whitelist = (await shell("cmd deviceidle whitelist")).split("\n").some((line) => line.startsWith(`user,${pkg},`));
		accessibility = await shell("settings get secure enabled_accessibility_services");
		accessibilityOn = await shell("settings get secure accessibility_enabled");
		keepAwake = await shell("settings get global stay_on_while_plugged_in");
		const initialBattery = await shell("dumpsys battery");
		assert(emulated || !/powered: true/i.test(initialBattery), "unplug the phone before measuring");
		logSince = await deviceTime();
		await save("preflight.json", { installed, installedApk, baselineApk, linuxApk, emulated, model: await shell("getprop ro.product.model"), os: await shell("getprop ro.build.version.release"), whitelist, accessibility, accessibilityOn, initialBattery });
		await front();
		await attach();
		await scheduleGuard();
		const beforeInstall = await installedPackage();
		assert(beforeInstall.sha256 === installed.sha256, "Installed APK changed during preflight; restart with a fresh backup.");
	}, true);
	await step("baseline-install", 55, async () => {
		changed = true;
		if (emulated) {
			await shell("dumpsys battery unplug");
			await shell("settings put global stay_on_while_plugged_in 0");
		}
		await install(baseline);
		await attach();
		migrated = await newBot("migration");
		await file(migrated, "/linux-s24.txt", "original\n");
	}, true);
	if (!guardTest) {
		await step("model-ready", 40, async () => {
			await turn(await newBot("gateway"), "只回答「可以」，不需要用工具。");
			const state = await finish("model-ready", 28);
			assert(state.entries.some((entry) => entry.role === "assistant" && entry.stopReason !== "error" && entry.text.includes("可以")), "the selected model returned no usable answer");
		}, true);
		await step("baseline-energy", 210, () => energy("baseline", migrated));
		await step("baseline-cost", 75, () => cost("baseline"));
		await step("baseline-natural", 50, async () => natural("baseline", await newBot("baseline natural")));
	}
	await step("linux-install-migration", 95, async () => {
		await scheduleGuard();
		assert(await apkHash(restoreApk) === installedApk.sha256, "Restore APK copy is missing or changed; pull and verify it before installing Linux.");
		await install(linux);
		await attach();
		const verify = await execute(migrated, "test -f /etc/alpine-release && cat /etc/alpine-release && cat linux-s24.txt");
		assert(verify.code === 0 && verify.stdout.includes("original"), "Alpine migration check failed");
		const mounted = await cdp(`const ws = await window.piRuntime.workspace(${json(migrated)}); const found = await ws.read("/linux-s24.txt"); return { git: ws.git, text: found.text };`);
		assert(mounted.git && mounted.text === "original\n", "old absolute path or Workspace Git was lost");
		await file(migrated, "linux-s24.txt", "changed only in Linux\n");
		assert(await file(migrated, "linux-s24.txt") === "changed only in Linux\n", "migration overwrote the Linux copy");
		const legacy = await cdp(`const source = (await window.piRuntime.bots()).find((b) => b.id === ${json(migrated)});
		const old = await window.Capacitor.Plugins.BotFiles.read({ bot: source.folder, path: "linux-s24.txt", offset: 0, length: 64 });
		return atob(old.data);`);
		assert(legacy === "original\n", "the rollback copy changed");
		await save("migration.json", { alpine: verify.stdout, ...mounted, legacy });
	}, true);
	if (guardTest) {
		await step("guard-fixture", 40, async () => {
			guardFixture = await newBot("pretend real");
			await file(guardFixture, "guard-proof.txt", "retain this Linux-only fixture\n");
			const bots = await cdp("return await window.piRuntime.bots();");
			await save("guard-fixture.json", bots.filter((bot) => bot.name.startsWith(`${prefix} `)).map(({ id, folder }) => ({ id, folder, pretendReal: id === guardFixture })));
		}, true);
		return;
	}
	const exam = await newBot("exam");
	await step("exam", 420, async () => {
		await evidence("exam-before");
		await turn(exam, "https://github.com/geminixiang/tiny-agent 這個 repo（commit 32afee6）在這支手機上跑 go test ./... 會失敗。幫我找出原因，是 repo 的 bug 就修好。只在手機上改，不要 commit 或 push。請保留 clone 和修改，讓我獨立驗證。");
		const samples = [];
		const state = await until("exam completion", async () => {
			if (!samples.length || Date.now() - samples.at(-1).at >= 10_000) {
				samples.push({ at: Date.now(), app: await processes() });
				await save("exam-processes.json", samples);
			}
			const found = await transcript();
			await save("exam-turn.json", found);
			const pending = found.entries.at(-1);
			if (found.done && pending?.tool === "ask_user" && /每天早上|簡報|作息/.test(pending.text + json(found.entries.at(-2)))) {
				await cdp("const s = window.linuxS24; if (!s.no) { s.no = true; s.waitFor = s.entries.length; s.sawRun = false; await s.bot.send([{ type: 'text', text: '不用' }]); } return true;");
				return false;
			}
			return found.done && found;
		}, 355);
		const crashTests = ["TestCrash_NeverReplayToolIsNotReExecutedAfterSigkill", "TestCrash_SafeReplayToolIsReExecutedAfterSigkill"];
		const failures = state.entries.filter((entry) => entry.role === "toolResult" && entry.tool === "bash").map((entry) => entry.text).join("\n");
		assert(crashTests.every((test) => failures.includes(test)) && failures.includes("toolStarted record never committed"), "exam did not record both original crash-test failures");
		const verified = await execute(exam, `set -e; repo=$(find . -name .git -type d | head -1); test -n "$repo"; cd "\${repo%/.git}"; git rev-parse HEAD; test "$(git rev-parse --short=7 HEAD)" = 32afee6; git diff HEAD; cd go; go test -count=1 ./...`, 55_000);
		await save("exam-verify.json", verified);
		await evidence("exam-after");
		assert(verified.code === 0 && verified.stdout.startsWith("32afee6") && verified.stdout.includes("diff --git"), "independent exam verification did not pass");
	});
	const probe = await newBot("lifecycle");
	await step("screen-off", 322, async () => {
		const previous = routes(await logs());
		await turn(probe, askCommand(`sleep 270; printf 'done-after-silence %s\\n' "$(date +%s)"`));
		const route = await starting("done-after-silence", previous);
		const off = await asleep();
		await evidence("screen-off-running");
		await wait(Math.max(0, 274_000 - ((await deviceTime()) - off) * 1000));
		const beforeWake = await evidence("screen-off-before-wake");
		await front();
		const state = await finish("screen-off", 15);
		const completed = Number(toolText(state).match(/done-after-silence (\d+)/)?.[1]);
		await save("screen-off-outcome.json", { route, off, completed, beforeWake: beforeWake.deviceSeconds });
		assert(completed > off && completed <= beforeWake.deviceSeconds && displayOff(beforeWake.power), "no bash completion while the display was off");
		assert(state.entries.filter((e) => e.calls.some((c) => c.name === "bash")).length === 1, "screen-off command reran");
	});
	await step("home", 100, async () => {
		await front();
		const setup = await execute(probe, "command -v go >/dev/null || apk add go; mkdir -p homebuild; cd homebuild; printf 'module homebuild\\n\\ngo 1.23\\n' >go.mod; printf 'package main\\nfunc main() {}\\n' >main.go; GOTOOLCHAIN=local go build .", 38_000);
		assert(setup.code === 0, `Go fixture setup failed: ${setup.stdout}`);
		const previous = routes(await logs());
		await turn(probe, askCommand(`set -e; cd homebuild; until_at=$(($(date +%s)+23)); while [ "$(date +%s)" -lt "$until_at" ]; do GOTOOLCHAIN=local go build .; done; printf 'home-build-done %s\\n' "$(date +%s)"`, "echo home-next-operation"));
		const selected = await starting("home-build-done", previous);
		assert(selected.includes("host=main front=true"), selected);
		await evidence("home-before");
		const home = Number(await shell("input keyevent KEYCODE_HOME; date +%s"));
		await evidence("home-running");
		try {
			await until("a background Linux session", async () => routes(await logs()).slice(previous.length).some((s) => s.includes("host=linux front=false")), 45);
		} finally {
			await front();
		}
		const state = await finish("home", 12);
		const output = toolText(state);
		const done = Number(output.match(/home-build-done (\d+)/)?.[1]);
		const sessions = routes(await logs()).slice(previous.length);
		const next = sessions.find((s) => s.includes("host=linux front=false"));
		await save("home-outcome.json", { home, done, selected, next, sessions });
		assert(done > home && output.includes("home-next-operation") && next, "no proven completion after Home or no next bash call");
		assert(state.entries.flatMap((e) => e.calls).filter((call) => call.name === "bash" && json(call.args).includes("home-build-done")).length === 1, "Home command reran");
	});
	await step("linux-energy", 210, async () => { await front(); await energy("linux", await newBot("energy")); });
	await step("linux-cost", 75, async () => { await front(); await cost("linux"); });
	await step("linux-natural", 50, async () => { await front(); await natural("linux", await newBot("linux natural")); });
	for (const exempt of [true, false]) {
		const label = exempt ? "doze-exempt" : "doze-normal";
		await step(label, 72, async () => doze(await newBot(label), exempt));
	}
}

await mkdir(out, { mode: 0o700 });
await mkdir(lock);
try {
	await main();
} catch (error) {
	problems.push(String(error));
} finally {
	try { await cleanup(); } finally { await rmdir(lock); }
}
await save("summary.json", { elapsedSeconds: elapsed(), emulated, steps, problems });
if (problems.length) process.exitCode = 1;
