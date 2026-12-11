import { Inbox, MessageCircle, Bot } from "lucide-react";
import type { Side } from "pi-mobile-ui/gesture";

export const TABS = [
	{ key: "inbox", label: "收件匣", Icon: Inbox },
	{ key: "chat", label: "對話", Icon: MessageCircle },
	{ key: "bots", label: "Bot", Icon: Bot },
] as const;

export type Tab = (typeof TABS)[number]["key"];
export type Route = Tab | "workspace" | "settings" | "info" | "memory" | "chat-bots" | "chat-info" | "chat-memory";
export type Navigation = { type: "go"; to: Route } | { type: "back" } | { type: "wide" };

const PARENT: Record<Route, Route> = {
	inbox: "inbox",
	chat: "inbox",
	bots: "inbox",
	workspace: "chat",
	settings: "bots",
	info: "bots",
	memory: "info",
	"chat-bots": "chat",
	"chat-info": "chat",
	"chat-memory": "chat-info",
};

export function routeStep(route: Route, action: Navigation): Route {
	if (action.type === "wide") return drawerOf(route, true) ? "chat" : route;
	if (action.type === "back") return PARENT[route];
	return action.to === "memory" && route === "chat-info" ? "chat-memory" : action.to;
}

export function rootOf(route: Route, phone: boolean): "info" | "settings" | "workspace" | "memory" | undefined {
	if (route === "chat-memory") return "memory";
	if (route === "memory") return "info";
	if (route === "workspace") return phone ? route : undefined;
	return route === "info" || route === "settings" ? route : undefined;
}

export function drawerOf(route: Route, phone: boolean): Side | undefined {
	if (!phone) return undefined;
	if (route === "chat-bots") return "left";
	if (route === "chat-info" || route === "chat-memory") return "right";
	return undefined;
}

export function indigoStatusBar(route: Route | undefined): boolean {
	return route === "inbox" || route === "chat" || route === "bots" || route === "info" || route === "chat-bots" || route === "chat-info";
}

export function tabOf(route: Route): Tab {
	if (route === "inbox" || route === "chat" || route === "bots") return route;
	return tabOf(PARENT[route]);
}
