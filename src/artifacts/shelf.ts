import type { ConversationId } from "@earendil-works/pi-durable";
import { messageOf } from "pi-mobile-base/promise";
import { cell, type Source } from "pi-mobile-ui/store";
import type { Workplace } from "../agent/workplaces.ts";
import type { Artifact } from "./artifacts.ts";

type Load = { kind: "loading" } | { kind: "ready" } | { kind: "failed"; message: string };
type Origin = { id: ConversationId; place: Workplace | undefined };
type Snapshot = { rows: readonly Artifact[]; loading: boolean; offline: boolean; problems: readonly { id: ConversationId; message: string }[] };

const local = ({ place }: Origin) => !place || place.kind === "phone" || (place.kind === "missing" && place.key === "phone");
const ready = (origin: Origin) => local(origin) || (origin.place?.kind === "computer" && origin.place.sandbox.status.kind === "connected");

export class ArtifactShelf {
	readonly #cached = new Map<ConversationId, readonly Artifact[]>();
	readonly #reading = new Map<ConversationId, Promise<readonly Artifact[]>>();

	readonly #collect: (bot: ConversationId) => Promise<readonly Artifact[]>;
	readonly #placeOf: (bot: ConversationId) => Workplace | undefined;

	constructor(collect: (bot: ConversationId) => Promise<readonly Artifact[]>, placeOf: (bot: ConversationId) => Workplace | undefined) {
		this.#collect = collect;
		this.#placeOf = placeOf;
	}

	read(bot: ConversationId): Promise<readonly Artifact[]> {
		const underway = this.#reading.get(bot);
		if (underway) return underway;
		const next = this.#collect(bot).then((items) => {
			this.#cached.set(bot, items);
			return items;
		}).finally(() => this.#reading.delete(bot));
		this.#reading.set(bot, next);
		return next;
	}

	view(ids: readonly ConversationId[]): Source<Snapshot> {
		const origins = ids.map((id) => ({ id, place: this.#placeOf(id) })).sort((a, b) => Number(local(b)) - Number(local(a)));
		const snapshot = (loads: ReadonlyMap<ConversationId, Load>): Snapshot => ({
			rows: origins.flatMap(({ id }) => this.#cached.get(id) ?? []),
			loading: origins.some((origin) => ready(origin) && (loads.get(origin.id)?.kind ?? "loading") === "loading"),
			offline: origins.some((origin) => !ready(origin)),
			problems: origins.flatMap(({ id }) => {
				const entry = loads.get(id);
				return entry?.kind === "failed" ? [{ id, message: entry.message }] : [];
			}),
		});
		const source = cell(snapshot(new Map()));
		return {
			read: source.read,
			subscribe: (changed) => {
				const stop = source.subscribe(changed);
				const loads = new Map<ConversationId, Load>();
				const life = { visible: true };
				const settle = (id: ConversationId, load: Load) => {
					if (!life.visible) return;
					loads.set(id, load);
					source.set(snapshot(loads));
				};
				const start = (origin: Origin) => {
					if (!ready(origin) || loads.has(origin.id)) return;
					loads.set(origin.id, { kind: "loading" });
					void this.read(origin.id).then(
						() => settle(origin.id, { kind: "ready" }),
						(error: unknown) => settle(origin.id, { kind: "failed", message: messageOf(error) }),
					);
				};
				const subscriptions = origins.flatMap((origin) => {
					start(origin);
					return origin.place?.kind === "computer" ? [origin.place.sandbox.subscribe(() => {
						start(origin);
						source.set(snapshot(loads));
					})] : [];
				});
				source.set(snapshot(loads));
				return () => {
					life.visible = false;
					subscriptions.forEach((unsubscribe) => unsubscribe());
					stop();
				};
			},
		};
	}
}
