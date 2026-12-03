import { App } from "@capacitor/app";
import { KeepAlive } from "./plugins/keep-alive.ts";
import { native } from "./native.ts";
import { orLogged } from "pi-mobile-base/promise";

const available = native.has("KeepAlive");
const activity = new Set<() => void>();
const changed = () => {
	for (const listener of activity) listener();
};

if (available) {
	void App.addListener("appStateChange", ({ isActive }) => {
		if (isActive) void KeepAlive.clearNotification();
		changed();
	});
} else if (typeof document !== "undefined") document.addEventListener("visibilitychange", changed);

export async function inForeground(): Promise<boolean> {
	return available ? (await App.getState()).isActive : typeof document !== "undefined" && document.visibilityState === "visible";
}

export const connectionActivity = {
	allowed: async () => running || await inForeground(),
	onChange: (listener: () => void) => {
		activity.add(listener);
		return () => void activity.delete(listener);
	},
};

let running = false;
let finishing: Promise<unknown> = Promise.resolve();

export function stayAwakeFor(work: Promise<unknown>): void {
	finishing = Promise.allSettled([finishing, work]).then(() => undefined);
}

const ASKED_KEY = "pi-mobile.notificationsAsked";

export function setWorking(titles: string[]): void {
	const wasRunning = running;
	running = titles.length > 0;
	if (running !== wasRunning) changed();
	if (!available) return;
	if (!running) {
		if (!wasRunning) return;
		void finishing.then(() => {
			if (!running) void KeepAlive.stop();
		});
		return;
	}
	if (!localStorage.getItem(ASKED_KEY)) {
		localStorage.setItem(ASKED_KEY, "1");
		void KeepAlive.requestNotifications();
	}
	void orLogged(KeepAlive.start({ text: titles.length === 1 ? (titles[0] ?? "") : `${titles.length} 個對話執行中` }), "keep_alive.start_failed", undefined);
}

export function releaseIfIdle(): void {
	if (available && !running) void KeepAlive.stop();
}

export async function away(): Promise<boolean> {
	return available && !(await inForeground());
}
