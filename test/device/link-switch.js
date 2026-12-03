import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import { Page } from "./page.ts";

const [serial, port, output] = process.argv.slice(2);
if (!serial || !/^\d+$/.test(port ?? "") || Number(port) < 1 || Number(port) > 65535 || !output) {
	console.error("Usage: node test/device/link-switch.js SERIAL CDP_PORT OUTPUT_DIR (USB adb, mobile data enabled)");
	process.exit(2);
}

const COUNT = 960;
const SETTLE_MS = 20_000;
const run = randomUUID();
const botName = `tmp-link-${run}`;
const slot = JSON.stringify(botName);
const directory = `dir=\"\${TMPDIR:-/tmp}/pi-link-${run}\"`;
const command = `${directory}
mkdir "$dir" || exit 1
trap 'rm -f "$dir/stop"; rmdir "$dir"' EXIT
printf 'LINK_TEST_START pid=%s\\n' "$$"
i=1
while [ "$i" -le ${COUNT} ] && [ ! -e "$dir/stop" ]; do
  printf '%s pid=%s seq=%s\\n' "$(date +%s)" "$$" "$i"
  i=$((i + 1))
  sleep 1
done`;
const stopCommand = `${directory}
if [ -d "$dir" ]; then
  touch "$dir/stop" || exit 1
  i=0
  while [ -d "$dir" ] && [ "$i" -lt 5 ]; do i=$((i + 1)); sleep 1; done
  [ ! -d "$dir" ]
fi`;
const adbPath = process.env.ADB ?? `${process.env.HOME}/Library/Android/sdk/platform-tools/adb`;
const exec = promisify(execFile);
const interrupted = new AbortController();
const signals = Object.fromEntries(["SIGINT", "SIGTERM"].map((name) => [name, () => interrupted.abort(new Error(name))]));
for (const [name, stop] of Object.entries(signals)) process.once(name, stop);

await mkdir(output, { recursive: true });
const marks = [];
const cleanup = {};
let page;
let sample;
let failure;
let ownsUsb = false;
let madeBot = false;

async function adb(...args) {
	try {
		const { stdout } = await exec(adbPath, ["-s", serial, ...args], { timeout: 10_000 });
		return stdout.trim();
	} catch {
		throw new Error(`adb failed: ${args.join(" ")}`);
	}
}

async function bounded(work, ms, label) {
	const cancel = new AbortController();
	try {
		return await Promise.race([work, wait(ms, undefined, { signal: cancel.signal, ref: false }).then(() => { throw new Error(label); })]);
	} finally {
		cancel.abort();
	}
}

function readSample() {
	return bounded(page.eval(`const s = window[${slot}]; if (s) return { lines: s.lines, starts: s.starts, invalid: s.invalid, end: s.end };`), 5000, "could not save the last sample");
}

async function toggle(label, args) {
	interrupted.signal.throwIfAborted();
	const at = await bounded(page.eval("return Date.now();"), 5000, "CDP did not answer before toggle");
	marks.push({ label, at });
	await adb("shell", ...args);
}

try {
	const path = await adb("get-devpath");
	if (!path.startsWith("usb:")) throw new Error("Use USB adb so the control connection survives the switches");
	ownsUsb = true;
	if ((await adb("shell", "settings", "get", "global", "airplane_mode_on")) !== "0" ||
		(await adb("shell", "settings", "get", "global", "wifi_on")) !== "1") throw new Error("Start with Wi-Fi on and airplane mode off");
	page = await bounded(Page.connect(port), 5000, "CDP connection timed out");
	madeBot = true;
	const started = await bounded(page.eval(`
		const rt = window.piRuntime;
		if (!rt) return "no runtime";
		const places = (await rt.bots()).map((bot) => rt.workplaces.at(String(bot.id)));
		const source = places.find((place) => place?.kind === "computer" && place.host.os === "darwin" && place.sandbox.direct);
		if (!source) return "no existing bot placed directly on a paired Mac";
		const state = { lines: [], starts: [], invalid: 0, abort: new AbortController(), ready: Promise.withResolvers(), end: { state: "opening" } };
		window[${slot}] = state;
		void (async () => {
			try {
				state.id = await rt.createBot({ name: ${slot}, job: "", avatar: "coder" });
				await rt.setComputer(state.id, source.computer.key);
				const place = rt.workplaces.at(String(state.id));
				if (place?.kind !== "computer") throw new Error("placement failed");
				const env = await place.env();
				state.end = { state: "running" };
				let tail = "";
				const result = await env.exec(${JSON.stringify(command)}, { timeout: ${COUNT + 75}, onOutput(text, _context, info) {
					if (info.stream !== "stdout") return;
					const at = Date.now();
					const lines = (tail + text).split("\\n");
					tail = lines.pop();
					for (const line of lines) {
						const data = /^(\\d+) pid=(\\d+) seq=(\\d+)$/.exec(line);
						if (data) {
							const [, sent, pid, seq] = data.map(Number);
							state.lines.push({ at, sent, pid, seq });
							if (state.lines.length === 10) state.ready.resolve(true);
						} else {
							const start = /^LINK_TEST_START pid=(\\d+)$/.exec(line);
							if (start) state.starts.push({ at, pid: Number(start[1]) });
							else state.invalid++;
						}
					}
				} }, { abortSignal: state.abort.signal });
				if (tail) state.invalid++;
				state.end = result.ok ? { state: "exited", code: result.value.exitCode } : { state: "failed", code: result.error.code };
			} catch {
				state.end = { state: "failed", code: "setup_or_exec" };
			} finally {
				state.ready.resolve(false);
			}
		})();
		return "started";
	`), 5000, "CDP could not start the fixture");
	if (started !== "started") throw new Error(started);
	if (!await bounded(page.eval(`return await window[${slot}].ready.promise;`), 60_000, "did not receive 10 baseline lines")) throw new Error("command ended before 10 baseline lines");

	for (let n = 1; n <= 3; n++) {
		await toggle(`wifi-off-${n}`, ["svc", "wifi", "disable"]);
		await wait(SETTLE_MS, undefined, { signal: interrupted.signal });
		await toggle(`wifi-on-${n}`, ["svc", "wifi", "enable"]);
		await wait(SETTLE_MS, undefined, { signal: interrupted.signal });
	}
	await toggle("before-airplane-cellular", ["svc", "wifi", "disable"]);
	await wait(SETTLE_MS, undefined, { signal: interrupted.signal });
	for (let n = 1; n <= 3; n++) {
		await toggle(`airplane-on-${n}`, ["cmd", "connectivity", "airplane-mode", "enable"]);
		await wait(30_000, undefined, { signal: interrupted.signal });
		await toggle(`airplane-off-${n}`, ["cmd", "connectivity", "airplane-mode", "disable"]);
		await wait(SETTLE_MS, undefined, { signal: interrupted.signal });
	}
	sample = await readSample();
} catch (error) {
	failure = error.message;
} finally {
	if (ownsUsb) {
		for (const [name, args] of [["airplane", ["cmd", "connectivity", "airplane-mode", "disable"]], ["wifi", ["svc", "wifi", "enable"]]]) {
			try {
				await adb("shell", ...args);
				cleanup[name] = "restored";
			} catch {
				cleanup[name] = "failed";
			}
		}
	}
	if (madeBot) {
		try {
			sample ??= await readSample();
		} catch {
			failure ??= "could not save the last sample";
		}
		try {
			page?.close();
			page = await bounded(Page.connect(port), 5000, "could not reconnect for cleanup");
			Object.assign(cleanup, await bounded(page.eval(`
				const rt = window.piRuntime;
				const state = window[${slot}];
				const id = state?.id ?? (await rt.bots()).find((bot) => bot.name === ${slot})?.id;
				state?.abort.abort();
				const result = { command: id ? "unconfirmed" : "not started", bot: id ? "unconfirmed" : "not created" };
				if (!id) return result;
				try {
					const place = rt.workplaces.at(String(id));
					if (place?.kind === "computer") {
						const env = await Promise.race([place.env(), sleep(15_000)]);
						const stopped = await env?.exec(${JSON.stringify(stopCommand)}, { timeout: 15 }, {});
						if (stopped?.ok && stopped.value.exitCode === 0) result.command = "stopped";
					}
				} finally {
					await rt.removeBot(id);
					if (!(await rt.bots()).some((bot) => bot.id === id)) result.bot = "removed";
					delete window[${slot}];
				}
				return result;
			`), 45_000, "cleanup did not finish"));
		} catch {
			cleanup.bot = "unconfirmed";
			cleanup.command = "unconfirmed";
		}
	}
	page?.close();
	for (const [name, stop] of Object.entries(signals)) process.removeListener(name, stop);
}

const { lines = [], starts = [], invalid = 0, end = { state: "unavailable" } } = sample ?? {};
const pid = starts[0]?.pid;
const seen = new Set();
const duplicates = [];
const outOfOrder = [];
const differentPid = [];
for (const [index, line] of lines.entries()) {
	if (seen.has(line.seq)) duplicates.push(line.seq);
	seen.add(line.seq);
	if (index && line.seq <= lines[index - 1].seq) outOfOrder.push(line.seq);
	if (line.pid !== pid) differentPid.push(line.seq);
}
const last = end.state === "exited" && end.code === 0 ? COUNT : Math.min(COUNT, Math.max(0, ...seen));
const missing = Array.from({ length: last }, (_, index) => index + 1).filter((seq) => !seen.has(seq));
const toggles = marks.map(({ label, at }, index) => {
	const next = marks[index + 1];
	const resuming = label.startsWith("airplane-on-") && next?.label.startsWith("airplane-off-");
	const until = (resuming ? marks[index + 2] : next)?.at ?? Infinity;
	const first = lines.find((line) => line.at >= (resuming ? next.at : at) && line.at < until);
	return { label, at, firstSeq: first?.seq ?? null, gapMs: first ? first.at - at : null };
});
const integrity = { starts, pid, invalid, duplicates, outOfOrder, differentPid, missing };
const filename = join(output, `link-switch-${run}.json`);
await writeFile(filename, JSON.stringify({ run, failure, toggles, integrity, final: end, cleanup, lines }, null, 2));
console.log(filename);
if (failure || starts.length !== 1 || invalid || duplicates.length || outOfOrder.length || differentPid.length || missing.length ||
	end.state === "failed" || (end.state === "exited" && end.code !== 0) ||
	toggles.some(({ label, gapMs }) => !label.startsWith("airplane-on-") && gapMs === null) ||
	Object.values(cleanup).some((value) => value === "failed" || value === "unconfirmed")) process.exitCode = 1;
