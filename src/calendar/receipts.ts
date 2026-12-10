import { defineDoc } from "@earendil-works/pi-durable";
import { checkpointEvery64 } from "../doc-policy.ts";

export type CalendarReceipt = { id: string; title: string; begin: number; allDay: boolean };

export const CalendarReceipts = defineDoc<{ added: CalendarReceipt[] }>({
	kind: "app.calendar.receipts",
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ added: [] }),
	checkpointWhen: checkpointEvery64,
});
