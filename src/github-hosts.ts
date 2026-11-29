import list from "../sandbox/egress/github-hosts.json" with { type: "json" };
import { toBase64 } from "./encoding.ts";

type GitHubAuth = "basic" | "bearer" | "token" | "none";

function authOf(value: string): GitHubAuth {
	if (value === "basic" || value === "bearer" || value === "token" || value === "none") return value;
	throw new Error(`sandbox/egress/github-hosts.json: unknown auth ${value}`);
}

const HOSTS = new Map(list.hosts.map((entry) => [entry.host, authOf(entry.auth)]));
const SUFFIXES = list.suffixes.map((entry) => ({ suffix: entry.suffix, auth: authOf(entry.auth) }));

export const GIT_HOST = [...HOSTS].find(([, auth]) => auth === "basic")?.[0] ?? "";

export const SIGNED_HOSTS = [...HOSTS].flatMap(([host, auth]) => (auth === "none" ? [] : [host]));

export function githubAuth(hostname: string): GitHubAuth | undefined {
	return HOSTS.get(hostname) ?? SUFFIXES.find((entry) => hostname.endsWith(entry.suffix))?.auth;
}

export function authorization(auth: GitHubAuth | undefined, token: string): string | undefined {
	if (auth === "basic") return `Basic ${toBase64(new TextEncoder().encode(`x-access-token:${token}`))}`;
	if (auth === "bearer") return `Bearer ${token}`;
	if (auth === "token") return `token ${token}`;
	return undefined;
}
