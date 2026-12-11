---
name: publish-brief
description: Publish read-only inbox cards when the user asks for a brief or a scheduled review calls for one.
---

# Publish an inbox brief

Use this skill when the user wants a brief in the inbox or explicitly asked a scheduled review to leave one. Report what you know. Do not send mail, submit applications, ask for authorization, or create an external side effect when publishing. The user sees the latest complete brief; publish once after preparing all its cards.

Call `await tools.publish_brief({cards: [...]})` from a script. Supply 1–10 cards. Each card has a stable descriptive `key`, `kind` (`decision` if the user has a next decision, else `receipt`), `title` (14 characters), `line` (26), and `body` (300). Write card copy in Traditional Chinese. Count Unicode code points including spaces. Use names and summaries, not sent, submitted or approved claims, fake action buttons, or free-form status tags.

Optional fields:

- `topic: "item" | "calendar" | "send" | "job"`. Use the subject of the card for its icon. A topic does not verify an event or action. Use `job` for a job opening, not for generic receipts.

- `fact: {kind: "item" | "calendar", id: string}`. Only cite a real item ID belonging to you, or the event ID returned by your own successful calendar insertion. Calendar evidence does not confirm a reply. Omit references you cannot verify.
- `action: {kind: "send" | "submit" | "approve", draft?: {recipient?: string, channel?: string, text: string}}`. Use it to identify an external action that still matters. The app marks its result unconfirmed without a record. Include the exact proposed text if useful; omit contact details you have not verified. Include missing fields, placeholders and changes from the proposed payload under `unknowns`. A changed payload must be reviewed again. A draft is never authorization.
- `sources`: up to 8 objects `{name, kind: "source" | "suggestion", coverage?: "partial" | "unchecked", scope?: string, note?: string}`. Use `scope` for constraints that belong only to that company, role, or item. Do not apply them to other proposals or carry them into unrelated draft text. List a suggestion as `suggestion`, never as an instruction the user gave. Keep gaps by source, not one claim that nothing happened.
- `unknowns`: up to 8 short strings for facts or parts still missing.

Example card: `{key: "interview-reply", kind: "decision", title: "面談回信", line: "確認面談後要回覆", body: "面談時間與回信是兩件事。", action: {kind: "send"}, unknowns: ["找不到回信回執"]}`. The calendar fact can be added if an actual event record exists. Return a short acknowledgement after the brief was published.
