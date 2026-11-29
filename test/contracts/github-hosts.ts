import assert from "node:assert/strict";
import { authorization, githubAuth, GIT_HOST, SIGNED_HOSTS } from "../../src/github-hosts.ts";
import type { Check } from "./setup.ts";

export const checks: Check[] = [
	[
		"GitHub credentials follow the one host list the egress proxies also read",
		async () => {
			const signed = (host: string) => authorization(githubAuth(host), "t0k");
			assert.equal(signed("github.com"), `Basic ${btoa("x-access-token:t0k")}`);
			assert.equal(signed("api.github.com"), "Bearer t0k");
			assert.equal(signed("uploads.github.com"), "Bearer t0k");
			assert.equal(signed("raw.githubusercontent.com"), "token t0k");
			assert.equal(signed("codeload.github.com"), undefined);
			assert.equal(signed("objects.githubusercontent.com"), undefined);
			assert.equal(githubAuth("objects.githubusercontent.com"), "none");
			assert.equal(githubAuth("example.com"), undefined);
			assert.equal(GIT_HOST, "github.com");
			assert.deepEqual(SIGNED_HOSTS, ["github.com", "api.github.com", "uploads.github.com", "raw.githubusercontent.com"]);
		},
	],
];
