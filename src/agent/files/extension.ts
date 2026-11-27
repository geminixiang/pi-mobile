import { defineExtension } from "@earendil-works/pi-durable";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { appSection } from "../../section.ts";
import type { Workplace } from "../workplaces.ts";

export const SHOWN_AS_FILE =
	"To give the user something to look at or send on (a report, a comparison, a chart, a small tool), write a self-contained .html file after reading the html-page skill. The conversation draws it in place, working, and the user can open and share it: do not link it, name the file, or repeat what it shows; say in a line what to notice.";

const MISSING = "The computer you were set to work on was removed from the user's settings, so read, write, edit, and bash cannot run anywhere until the user picks a computer for you in your bot panel (電腦). Say so if a task needs them; everything else works.";

export function createFilesExtension(workplace: (conversationId: string) => Workplace | undefined) {
	const place = (conversationId: unknown) => workplace(String(conversationId));
	return defineExtension({
		name: "files",
		sections: [
			appSection("files", 1_500, (input) => {
				const found = place(input.conversationId);
				return found?.kind === "phone" ? found.describe() : undefined;
			}, { about: CodingTools.tools ?? [] }),
			appSection("workplace", 400, (input) => (place(input.conversationId)?.kind === "missing" ? MISSING : undefined)),
		],
	});
}
