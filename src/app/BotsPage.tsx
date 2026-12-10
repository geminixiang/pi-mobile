import { GearIcon } from "pi-mobile-ui/elements";
import { BotList, type BotListProps } from "./bots/BotList.tsx";

export function BotsPage({ list, onSettings }: { list: BotListProps; onSettings: () => void }) {
	return (
		<section className="tab-page bots-page" aria-label="Bot 列表">
			<header className="tab-head">
				<h1>Bot</h1>
				<button type="button" className="icon-button" onClick={onSettings} aria-label="設定">
					<GearIcon />
				</button>
			</header>
			<BotList look="rows" {...list} />
		</section>
	);
}
