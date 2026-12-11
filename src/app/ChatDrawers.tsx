import { type ReactNode, type TouchEvent, useMemo } from "react";
import { nextFrame } from "pi-mobile-base/time";
import { haptic } from "pi-mobile-ui/platform";
import { intentOf, Motion, positionAfter, type Sample, sampled, type Side, settlesOpen, towardOpen, velocityOf } from "pi-mobile-ui/gesture";
import { BackIcon } from "pi-mobile-ui/elements";
import { back, go, session, watchSession } from "./session.ts";
import { drawerOf } from "./route.ts";
import { layout } from "../workbench/layout.ts";
import { BotList, type BotListProps } from "./bots/BotList.tsx";
import { ownsSidewaysDrag } from "./gestureTargets.ts";

const EDGE = 28;

class DrawerMotion extends Motion {
	#open = false;

	constructor(readonly side: Side, readonly deck: HTMLElement, readonly panel: HTMLElement) {
		super();
	}

	follow(open: boolean): void {
		if (open === this.#open) return;
		this.#open = open;
		this.settle(open);
		if (open) nextFrame(() => { if (!this.panel.inert) this.panel.focus({ preventScroll: true }); });
	}

	detach(): void {
		this.stop();
		this.render(0);
	}

	protected reveal(shown: boolean): void {
		this.panel.toggleAttribute("data-shown", shown);
	}

	protected render(position: number): void {
		this.deck.style.setProperty(this.side === "left" ? "--drawer-left" : "--drawer-right", String(position));
	}
}

type Drag = { motion: DrawerMotion; from: number; x: number; width: number; samples: Sample[] };
type Gesture = { x: number; y: number; at: number; ignored: boolean; drag?: Drag };

export function ChatDrawers({ side, phone, list, info, children }: { side: Side | undefined; phone: boolean; list: BotListProps; info: ReactNode; children: ReactNode }) {
	const handlers = useMemo(() => {
		const panels = new Map<Side, DrawerMotion>();
		const attach = (side: Side) => (panel: HTMLDivElement) => {
			const deck = panel.parentElement;
			if (!deck) return;
			const motion = new DrawerMotion(side, deck, panel);
			panels.set(side, motion);
			const follow = () => motion.follow(drawerOf(session().route, layout.read() === "phone") === side);
			const stops = [watchSession(follow), layout.subscribe(follow)];
			follow();
			return () => {
				stops.forEach((stop) => stop());
				panels.delete(side);
				motion.detach();
			};
		};
		const touch: { gesture?: Gesture } = {};
		const release = (cancelled: boolean, at: number) => {
			const drag = touch.gesture?.drag;
			delete touch.gesture;
			if (!drag) return;
			const { motion } = drag;
			const route = session().route;
			const active = drawerOf(route, layout.read() === "phone");
			const wasOpen = active === motion.side;
			const mayChange = !cancelled && (route === "chat" || route === "chat-bots" || route === "chat-info");
			const open = mayChange ? settlesOpen(motion.position(), towardOpen(motion.side, velocityOf(drag.samples, at))) : wasOpen;
			if (open === wasOpen) return motion.settle(open);
			haptic(open ? "press" : "tick");
			if (!open) return back();
			go(motion.side === "left" ? "chat-bots" : "chat-info");
		};
		return {
			left: attach("left"),
			right: attach("right"),
			start: (event: TouchEvent) => {
				const point = event.touches[0];
				if (!panels.size || !point || event.touches.length !== 1) return release(true, event.timeStamp);
				const route = session().route;
				if (route !== "chat" && route !== "chat-bots" && route !== "chat-info") return;
				touch.gesture = { x: point.clientX, y: point.clientY, at: event.timeStamp, ignored: false };
			},
			move: (event: TouchEvent) => {
				const point = event.touches[0];
				const gesture = touch.gesture;
				if (!gesture || !point || gesture.ignored) return;
				if (!gesture.drag) {
					const dx = point.clientX - gesture.x;
					const intent = intentOf({ dx, dy: point.clientY - gesture.y, elapsedMs: event.timeStamp - gesture.at, selecting: !(document.getSelection()?.isCollapsed ?? true) });
					if (intent === "undecided") return;
					const active = drawerOf(session().route, layout.read() === "phone");
					const fromEdge = gesture.x <= EDGE ? "left" : gesture.x >= innerWidth - EDGE ? "right" : undefined;
					const side = active ?? fromEdge;
					const motion = side && (towardOpen(side, dx) > 0) === !active ? panels.get(side) : undefined;
					if (intent !== "swipe" || !motion || ownsSidewaysDrag(event.target, dx) || !motion.panel.offsetWidth) {
						gesture.ignored = true;
						return;
					}
					gesture.drag = { motion, from: motion.position(), x: point.clientX, width: motion.panel.offsetWidth, samples: [] };
				}
				event.stopPropagation();
				const { drag } = gesture;
				drag.samples = sampled(drag.samples, point.clientX, event.timeStamp);
				drag.motion.drag(positionAfter(drag.motion.side, drag.from, point.clientX - drag.x, drag.width));
			},
			end: (event: TouchEvent) => {
				if (touch.gesture?.drag) event.stopPropagation();
				release(false, event.timeStamp);
			},
			cancel: (event: TouchEvent) => release(true, event.timeStamp),
		};
	}, []);
	return (
		<div className="drawer-deck" onTouchStart={handlers.start} onTouchMove={handlers.move} onTouchEnd={handlers.end} onTouchCancel={handlers.cancel}>
			{phone ? (
				<>
					<div ref={handlers.left} className="drawer-pane drawer-left" tabIndex={-1} inert={side !== "left"} role="region" aria-label="Bot 列表側欄">
						<header className="tab-head"><h2>Bot</h2><button type="button" className="icon-button" aria-label="返回對話" onClick={back}><BackIcon /></button></header>
						<BotList look="rows" {...list} />
					</div>
					{info ? <div ref={handlers.right} className="drawer-pane drawer-right" tabIndex={-1} inert={side !== "right"} role="region" aria-label="Bot 資訊側欄">{info}</div> : null}
				</>
			) : null}
			<div className="drawer-card">
				<div className="drawer-chat" inert={side !== undefined}>{children}</div>
				{side ? <button type="button" className="drawer-shield" aria-label="關閉側欄" onClick={back} /> : null}
			</div>
		</div>
	);
}
