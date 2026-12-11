import { useCallback, useSyncExternalStore } from "react";
import { Briefcase, Inbox, MessageCircle } from "lucide-react";
import { isBack } from "pi-mobile-ui/platform";
import { useSubscribed } from "pi-mobile-ui/store";
import { messageOf } from "pi-mobile-base/promise";
import type { Bot } from "../agent/bots.ts";
import { ArtifactsPage } from "../artifacts/ArtifactsPage.tsx";
import { InboxPage } from "../inbox/InboxPage.tsx";
import type { AgentRuntime, ConversationId } from "../runtime/runtime.ts";
import { useLayout } from "../workbench/layout.ts";
import { type MainTab, notify, open, selectTab, session, watchSession } from "./session.ts";

const TABS = [
	{ key: "inbox", name: "收件匣", Icon: Inbox },
	{ key: "chat", name: "對話", Icon: MessageCircle },
	{ key: "artifacts", name: "成果", Icon: Briefcase },
] as const;

export function PhoneTabs() {
	const runtime = useSyncExternalStore(watchSession, () => session().runtime);
	const tab = useSyncExternalStore(watchSession, () => session().tab);
	const covered = useSyncExternalStore(watchSession, () => {
		const { overlay, sharing, openItem } = session();
		return overlay !== undefined || sharing !== undefined || openItem !== undefined;
	});
	const layout = useLayout();
	const bots = useSubscribed<Bot[] | undefined>(undefined, (changed) => layout === "phone" ? runtime?.subscribeBots(changed) : undefined, [layout, runtime]);
	if (!runtime || layout !== "phone") return null;
	return (
		<>
			{tab !== "chat" ? <TabContent key={tab} tab={tab} runtime={runtime} bots={bots} /> : null}
			<nav className="tab-bar" aria-label="主導覽" hidden={covered}>
				{TABS.map(({ key, name, Icon }) => (
					<button key={key} type="button" data-tab={key} aria-current={key === tab ? "page" : undefined} onClick={() => selectTab(key)}>
						<Icon size={19} aria-hidden="true" />{name}
					</button>
				))}
			</nav>
		</>
	);
}

function TabContent({ tab, runtime, bots }: { tab: Exclude<MainTab, "chat">; runtime: AgentRuntime; bots: readonly Bot[] | undefined }) {
	const workspace = useCallback((bot: ConversationId) => runtime.workspace(bot), [runtime]);
	return (
		<div className="tab-content" data-back onKeyDown={(event) => { if (isBack(event)) selectTab("chat"); }}>
			{!bots ? <div className="tab-page"><p>讀取中…</p></div> : tab === "inbox" ? (
				<InboxPage briefs={runtime.briefs} bots={bots} onChat={(bot) => void open(bot).catch((error: unknown) => notify(messageOf(error)))} />
			) : (
				<ArtifactsPage bots={bots} shelf={runtime.artifacts} workspace={workspace} />
			)}
		</div>
	);
}
