import { Inbox, MessageCircle, Bot } from "lucide-react";

export const TABS = [
	{ key: "inbox", label: "收件匣", Icon: Inbox },
	{ key: "chat", label: "對話", Icon: MessageCircle },
	{ key: "bots", label: "Bot", Icon: Bot },
] as const;

export type Tab = (typeof TABS)[number]["key"];
export type Route = Tab | "workspace" | "settings" | "info" | "memory";
export type Navigation = { type: "go"; to: Route } | { type: "back" };

const PARENT: Record<Route, Route> = {
	inbox: "inbox",
	chat: "inbox",
	bots: "inbox",
	workspace: "chat",
	settings: "bots",
	info: "bots",
	memory: "info",
};

export function routeStep(route: Route, action: Navigation): Route {
	return action.type === "go" ? action.to : PARENT[route];
}

export function rootOf(route: Route, phone: boolean): "info" | "settings" | "workspace" | undefined {
	if (route === "memory") return "info";
	if (route === "workspace") return phone ? route : undefined;
	return route === "info" || route === "settings" ? route : undefined;
}

export function indigoStatusBar(route: Route | undefined): boolean {
	return route === "inbox" || route === "chat" || route === "bots" || route === "info";
}

export function tabOf(route: Route): Tab {
	if (route === "inbox" || route === "chat" || route === "bots") return route;
	return tabOf(PARENT[route]);
}
