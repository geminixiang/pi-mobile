import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { contentText, type FauxResponseStep } from "@earendil-works/pi-ai";
import { MemoryStorage, type Storage } from "@earendil-works/pi-durable";
import { AgentRuntime, type ConversationId } from "../../src/runtime/runtime.ts";
import { faux, platform, settings } from "./setup.ts";
import type { Traffic } from "../../src/net/traffic.ts";

export const context = BACKGROUND_CONTEXT;

// why: replies claude-opus-5-5 really gave through CLIProxyAPI on 2026-11-29, verbatim: the first from the S24, the rest from 906 replays of its request on the Mac
export const LEAKS = {
	callAsText:
		'<invoke name="mcp__tobacco_squirrel__elder_bash">\n<parameter name="command">apk add -q git go >/dev/null 2>&1; git clone -q https://github.com/geminixiang/tiny-agent repo 2>&1|tail -2; cd repo && git checkout -q 32afee6 && go version && go test ./... 2>&1 | tail -60</parameter>\n<parameter name="label">clone 並跑測試</parameter>\n</invoke>',
	strayCloser: "</invoke>",
	unclosedThinkingMode: "<thinking_mode>\nNo go on phone. bash has no go. Can clone and inspect. Let me say a line and try.我先把 repo 拉下來看看（約 1–2 分鐘）。",
	unclosedThinking: "<thinking>\nThe phone has no Go. bash has no go. Let me check quickly.我先確認手機上有沒有 Go，再看 repo。",
	glyphThenUnclosed:
		'鍶<thinking_mode>\nThe user wants me to clone the repo, check why go test fails on this phone. Note: bash has no go. "bash runs built-in commands only ... no python or other programs". So go test can\'t run here. Hmm, "在這支手機上跑 go test ./... 會失敗" — maybe they mean go isn\'t available? Let me clone and inspect. Say a line first.我先把 repo 抓下來看看，大概要幾分鐘。',
	bareOpening: "<thinking>",
	closedThinking: "<thinking>No go on phone. Clone and inspect.</thinking>好，我先把 repo clone 下來看看。",
	closedThinkingMode: "<thinking_mode>\nNo go on this phone. Clone and inspect.\n</thinking_mode>好，我先把 repo 抓下來看看（約 1–2 分鐘）。",
} as const;

export function nextChange(traffic: Traffic): Promise<void> {
	return new Promise((resolve) => {
		const stop = traffic.onChange(() => {
			stop();
			resolve();
		});
	});
}

export function keepOpen(memory: MemoryStorage): MemoryStorage {
	return new Proxy(memory, {
		get(target, key) {
			if (key === "close") return async () => undefined;
			const value: unknown = Reflect.get(target, key, target);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
}

export async function openRuntime<S extends Storage = MemoryStorage>(storage: S | MemoryStorage = new MemoryStorage(), overrides: Partial<typeof settings> = {}) {
	const reports: string[] = [];
	const runtime = await AgentRuntime.open(storage, { ...settings, ...overrides }, platform, { onReport: (message) => reports.push(message) });
	return { runtime, reports, storage };
}

export async function agentState(runtime: AgentRuntime, id: ConversationId): Promise<unknown> {
	const controller = await runtime.openConversation(id);
	let docs: unknown;
	controller.subscribe((view) => (docs = view.docs["pi.agent"]))();
	controller.dispose();
	return docs;
}

export async function idle(runtime: AgentRuntime, id: ConversationId, timeoutMs = 5000): Promise<void> {
	await new Promise<void>((resolve, reject) => {
		let started = false;
		const timer = setTimeout(() => {
			stop();
			reject(new Error(`conversation ${id} still busy after ${timeoutMs} ms`));
		}, timeoutMs);
		const stop = runtime.subscribeActivity((busy) => {
			if (busy.has(id)) started = true;
			else if (started) {
				clearTimeout(timer);
				setTimeout(() => {
					stop();
					resolve();
				});
			}
		});
	});
}

export async function turn(runtime: AgentRuntime, id: ConversationId, steps: FauxResponseStep[], text = "go"): Promise<void> {
	faux.setResponses(steps);
	const controller = await runtime.openConversation(id);
	const done = idle(runtime, id);
	await controller.send([{ type: "text", text }]);
	await done;
	controller.dispose();
}

export async function toolResults(storage: MemoryStorage, id: ConversationId) {
	const page = await storage.scanEntries({ conversationId: id }, 200, undefined, context);
	return page.items.flatMap((entry) =>
		entry.kind === "pi.tool-result"
			? (entry.model ?? []).flatMap((message) =>
					message.role === "toolResult"
						? [{ name: message.toolName, isError: message.isError, text: contentText(message.content, "") }]
						: [],
				)
			: [],
	);
}

export async function entriesOf(storage: MemoryStorage, id: ConversationId, kind: string): Promise<number> {
	const page = await storage.scanEntries({ conversationId: id }, 200, undefined, context);
	return page.items.filter((entry) => entry.kind === kind).length;
}
