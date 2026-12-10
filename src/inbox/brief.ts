import { defineDoc, type ConversationId } from "@earendil-works/pi-durable";
import { Type, type Static } from "typebox";
import { oneOf } from "../parse.ts";
import { checkpointEvery64 } from "../doc-policy.ts";

const short = (maxLength: number) => Type.String({ minLength: 1, maxLength });
const strict = { additionalProperties: false };
const Source = Type.Object({
	name: short(40),
	kind: oneOf(["source", "suggestion"]),
	coverage: Type.Optional(oneOf(["partial", "unchecked"])),
	scope: Type.Optional(short(80)),
	note: Type.Optional(short(500)),
}, strict);

const Card = Type.Object({
	key: short(64),
	kind: oneOf(["receipt", "decision"]),
	topic: Type.Optional(oneOf(["item", "calendar", "send", "job"])),
	title: short(14),
	line: short(26),
	body: short(300),
	fact: Type.Optional(Type.Object({ kind: oneOf(["calendar", "item"]), id: short(200) }, strict)),
	action: Type.Optional(Type.Object({
		kind: oneOf(["send", "submit", "approve"]),
		draft: Type.Optional(Type.Object({ recipient: Type.Optional(short(240)), channel: Type.Optional(short(120)), text: short(12000) }, strict)),
	}, strict)),
	sources: Type.Optional(Type.Array(Source, { maxItems: 8 })),
	unknowns: Type.Optional(Type.Array(short(240), { maxItems: 8 })),
}, strict);

export const Cards = Type.Array(Card, { minItems: 1, maxItems: 10 });
export type Proposal = Static<typeof Card>;
type Brief = { publishedAt: number; cards: Proposal[] };

export const BriefDoc = defineDoc<{ latest: Brief | null }>({
	kind: "app.inbox.brief",
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ latest: null }),
	checkpointWhen: checkpointEvery64,
});

export type PublishedBrief = Brief & { bot: ConversationId };
