import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import { isRetryableAssistantError } from "@earendil-works/pi-ai/utils/retry";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import fc from "fast-check";
import { waitingForNetwork } from "../../src/net/network.ts";
import { createReach } from "../../src/net/reach.ts";
import { createTraffic } from "../../src/net/traffic.ts";
import type { Check } from "./setup.ts";

export const checks: Check[] = [
	[
		"property: connectivity loss interrupts streamed answers as retryable, but a user stop stays a stop",
		async () => {
			await fc.assert(fc.asyncProperty(fc.integer({ min: 6, max: 20 }), fc.boolean(), async (length, userStops) => {
				const provider = fauxProvider({ tokensPerSecond: 100, tokenSize: { min: 1, max: 1 } });
				provider.setResponses([fauxAssistantMessage("話".repeat(length))]);
				const route = new EventTarget();
				let online = true;
				const network = {
					online: () => online,
					onChange: (listener: () => void) => {
						route.addEventListener("change", listener);
						return () => route.removeEventListener("change", listener);
					},
				};
				const stop = new AbortController();
				const reach = createReach("local", async () => assert.fail("the streaming provider needed no reachability probe"), network);
				const guarded = waitingForNetwork(provider.provider, { network, reach, traffic: createTraffic() });
				const stream = guarded.streamSimple(provider.getModel(), normalizeContext({ messages: [] }), { signal: stop.signal });
				let interrupted = false;
				for await (const event of stream) {
					if (event.type !== "text_delta" || interrupted) continue;
					interrupted = true;
					if (userStops) stop.abort();
					online = false;
					route.dispatchEvent(new Event("change"));
				}
				assert(interrupted, "the answer never started streaming");
				const answer = await stream.result();
				assert.equal(answer.stopReason, userStops ? "aborted" : "error");
				assert.equal(isRetryableAssistantError(answer), !userStops);
			}), { seed: 86448, numRuns: 12, includeErrorInReport: true });
		},
	],
];
