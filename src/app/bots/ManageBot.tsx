import type { Bot } from "../../agent/bots.ts";
import type { AgentRuntime } from "../../runtime/runtime.ts";
import { messageOf, orLogged } from "pi-mobile-base/promise";
import type { DialogRequest } from "pi-mobile-ui/shell";
import { choose, leave, notify, open } from "../session.ts";
import { clearDraft } from "../chat/drafts.ts";
import { BotSheet, type BotEdit } from "./BotSheet.tsx";

export function ManageBot({ edit, runtime, bots, close, ask }: { edit: BotEdit | undefined; runtime: AgentRuntime; bots: readonly Bot[]; close: () => void; ask: (request: DialogRequest) => Promise<boolean> }) {
	return (
		<BotSheet
			edit={edit}
			canDelete={bots.length > 1}
			bots={bots}
			onClose={close}
			onError={notify}
			onSave={async (change) => {
				try {
					if (edit?.kind === "edit") {
						await runtime.updateBot(edit.bot.id, change);
						close();
						return;
					}
					const id = await runtime.createBot(change);
					close();
					await open(id, { focus: true });
				} catch (error) {
					notify(messageOf(error));
				}
			}}
			onMemory={(bot) => {
				close();
				choose(bot.id, "memory");
			}}
			onDelete={async (bot) => {
				close();
				const sure = await ask({
					title: `刪除 ${bot.name}`,
					body: "它的記憶、自動化、附件和資料夾都會刪除，無法復原。對話紀錄不再顯示，但還留在手機的資料庫裡。",
					confirm: "刪除",
					danger: true,
				});
				if (!sure) return;
				try {
					await runtime.removeBot(bot.id);
					await orLogged(clearDraft(String(bot.id)), "drafts.clear_failed", undefined);
					leave(bot.id);
				} catch (error) {
					notify(messageOf(error));
				}
			}}
		/>
	);
}
