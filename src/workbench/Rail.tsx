import { BotList, type BotListProps } from "../app/bots/BotList.tsx";
import { type ReactNode } from "react";
import { PiMark } from "pi-mobile-ui/elements";

export function Rail({ busy, list, navigation }: { busy: boolean; list: BotListProps; navigation: ReactNode }) {
	return (
		<nav className="rail" aria-label="Bot 列表">
			<span className="rail-logo">
				<PiMark size={26} />
				{busy ? <i className="busy-dot rail-busy" aria-label="執行中" /> : null}
			</span>
			<BotList look="rail" {...list} />
			{navigation}
		</nav>
	);
}
