import { TABS, type Tab } from "./route.ts";

export function TabBar({ tab, onTab }: { tab: Tab; onTab: (tab: Tab) => void }) {
	return (
		<nav className="tab-bar" aria-label="主導覽">
			{TABS.map(({ key, label, Icon }) => (
				<button type="button" key={key} data-tab={key} aria-current={tab === key ? "page" : undefined} onClick={() => onTab(key)}>
					<Icon size={19} aria-hidden="true" />
					{label}
				</button>
			))}
		</nav>
	);
}
