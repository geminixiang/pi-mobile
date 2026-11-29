import { streamFetch } from "../../net/stream-fetch.ts";
import type { HttpRequest, HttpResponse } from "./protocol.ts";
import { headerRecord } from "../../net/http.ts";
import { authorization, githubAuth } from "../../github-hosts.ts";

export interface FolderNetwork {
	githubToken?: string;
}

function reachable(url: string): URL | undefined {
	if (!URL.canParse(url)) return undefined;
	const parsed = new URL(url);
	if (parsed.protocol !== "https:") return undefined;
	return githubAuth(parsed.hostname) ? parsed : undefined;
}

function withCredentials(url: URL, headers: Record<string, string>, token: string | undefined): Record<string, string> {
	const supplied = Object.keys(headers).some((name) => name.toLowerCase() === "authorization");
	const signed = token && !supplied ? authorization(githubAuth(url.hostname), token) : undefined;
	return signed ? { ...headers, Authorization: signed } : headers;
}

export async function sendFromFolder(request: HttpRequest, network: FolderNetwork): Promise<HttpResponse> {
	const url = reachable(request.url);
	if (!url) throw new Error(`network: the phone folder reaches only GitHub over https, not ${request.url}`);
	const response = await streamFetch(url.href, {
		method: request.method,
		headers: withCredentials(url, request.headers, network.githubToken),
		...(request.body && request.body.length > 0 ? { body: request.body } : {}),
	});
	return { status: response.status, headers: headerRecord(response.headers), body: new Uint8Array(await response.arrayBuffer()) };
}
