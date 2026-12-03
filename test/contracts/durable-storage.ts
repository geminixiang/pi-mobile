import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { JsonValue } from "@earendil-works/chord/json";
import { createModels } from "@earendil-works/pi-ai";
import {
	type ConversationId,
	createRegistry,
	type DocumentId,
	type EntryId,
	Harness,
	LiveDoc,
	MemoryStorage,
	type TaskId,
} from "@earendil-works/pi-durable";
import type { Check } from "./setup.ts";

type StoredTaskId = TaskId<JsonValue>;

const INDEXEDDB = new URL("../../node_modules/@earendil-works/pi-durable/dist/storage/indexeddb.js", import.meta.url);

const STORES = ["meta", "record_ids", "conversations", "entries", "tasks", "submissions", "documents", "document_revisions"];

const INDEXES = [
	"conversations_by_owner_conversation",
	"conversations_by_owner_task",
	"entries_by_conversation",
	"entry_heads_by_conversation",
	"tasks_by_status",
	"tasks_by_conversation",
	"tasks_by_kind",
	"tasks_by_abort_requested",
	"tasks_by_background",
	"submissions_by_request",
	"submissions_by_conversation",
	"submissions_by_status",
	"documents_by_address",
	"documents_by_scope",
	"documents_by_scope_kind",
	"document_revisions_by_kind",
];

export const checks: Check[] = [
	[
		"IndexedDB stays at database version 1 with the stores and indexes 1.5.2 wrote, so an existing database opens without a migration",
		async () => {
			const source = readFileSync(INDEXEDDB, "utf8");
			assert.match(source, /const DATABASE_VERSION = 1;/);
			for (const name of [...STORES, ...INDEXES]) assert.ok(source.includes(`"${name}"`), name);
		},
	],
	[
		"a conversation 1.5.2 left mid-run opens: its entries and live document read back, and its pi.tool v3 and pi.generation v2 tasks are pending migrations, not blocked",
		async () => {
			const storage = new MemoryStorage();
			const conversationId = await storage.mintId<ConversationId>();
			const entryId = await storage.mintId<EntryId>();
			const generationId = await storage.mintId<StoredTaskId>();
			const toolId = await storage.mintId<StoredTaskId>();
			const queuedToolId = await storage.mintId<StoredTaskId>();
			const doneToolId = await storage.mintId<StoredTaskId>();
			const documentId = await storage.mintId<DocumentId>();
			const committed = await storage.commit(
				[
					[
						{ type: "conversation", value: { id: conversationId } },
						{ type: "entry", value: { id: entryId, conversationId, kind: "pi.user", data: { text: "kept" } } },
						{
							type: "task",
							value: {
								id: generationId,
								conversationId,
								kind: "pi.generation",
								version: 2,
								input: {},
								background: false,
								abortRequested: false,
								state: { status: "running", checkpoint: { phase: "prepare", attempt: 1 } },
							},
						},
						{
							type: "task",
							value: {
								id: toolId,
								conversationId,
								kind: "pi.tool",
								version: 3,
								input: { kind: "model", assistant: entryId, callId: "call-live" },
								background: false,
								abortRequested: false,
								state: { status: "running", checkpoint: { phase: "execute", arguments: { command: "pwd" }, replay: "unsafe" } },
							},
						},
						{
							type: "task",
							value: {
								id: queuedToolId,
								conversationId,
								kind: "pi.tool",
								version: 3,
								input: { kind: "model", assistant: entryId, callId: "call-queued" },
								background: false,
								abortRequested: false,
								state: { status: "pending", checkpoint: { phase: "call" } },
							},
						},
						{
							type: "task",
							value: {
								id: doneToolId,
								conversationId,
								kind: "pi.tool",
								version: 3,
								input: { kind: "model", assistant: entryId, callId: "call-done" },
								background: false,
								abortRequested: false,
								state: { status: "terminal", outcome: { status: "completed", result: { kind: "model", entryId } } },
							},
						},
						{
							type: "document.create",
							record: {
								id: documentId,
								kind: "pi.live",
								scope: { kind: "conversation", conversationId },
								history: "latest",
								fork: "initial",
							},
							content: {
								kind: "base",
								version: 3,
								value: { tools: [{ taskId: toolId, callId: "call-live", name: "bash", status: "running" }] },
							},
						},
					],
				],
				() => undefined,
				BACKGROUND_CONTEXT,
			);
			assert.equal(committed.kind, "stored");
			const harness = await Harness.open(storage, { models: createModels(), registry: createRegistry(), settings: { extensions: [] } }, BACKGROUND_CONTEXT);
			try {
				const inspection = await harness.inspect(BACKGROUND_CONTEXT);
				const byId = new Map(inspection.tasks.map((task) => [task.record.id, task]));
				const generation = byId.get(generationId);
				const tool = byId.get(toolId);
				const queued = byId.get(queuedToolId);
				assert.equal(byId.has(doneToolId), false);
				assert.equal(generation?.record.version, 2);
				assert.equal(generation?.record.restarts, 1);
				assert.deepEqual(generation?.record.state, { status: "pending", checkpoint: { phase: "prepare", attempt: 1 } });
				assert.deepEqual(generation?.state, { kind: "pending", migrates: true });
				assert.equal(tool?.record.version, 3);
				assert.equal(tool?.record.restarts, 1);
				assert.deepEqual(tool?.record.state, {
					status: "pending",
					checkpoint: { phase: "execute", arguments: { command: "pwd" }, replay: "unsafe" },
				});
				assert.deepEqual(tool?.state, { kind: "pending", migrates: true });
				assert.equal(queued?.record.version, 3);
				assert.equal(queued?.record.restarts, undefined);
				assert.deepEqual(queued?.state, { kind: "pending", migrates: true });
				const done = await harness.getTask(doneToolId, BACKGROUND_CONTEXT);
				assert.equal(done?.version, 3);
				assert.equal(done?.state.status, "terminal");
				const entries = await storage.scanEntries({ conversationId }, 10, undefined, BACKGROUND_CONTEXT);
				assert.deepEqual(
					entries.items.map((entry) => entry.data),
					[{ text: "kept" }],
				);
				const live = await harness.snapshot(LiveDoc, conversationId, BACKGROUND_CONTEXT);
				assert.deepEqual(live?.tools, [{ taskId: toolId, callId: "call-live", name: "bash", status: "running" }]);
			} finally {
				await harness.close(BACKGROUND_CONTEXT);
			}
		},
	],
];
