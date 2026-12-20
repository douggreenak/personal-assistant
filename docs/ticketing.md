# Tasks and tickets (one system)

Tasks and tickets are the same record (`items`). A **task** is light: title, due date, notes. It becomes a **ticket** when it gets more: a workflow stage, or partial progress (1–99%). Progress 100% just finishes a task. Comments don't promote it.

A **ticket** carries: a **workflow** (ordered stages, the last = closed), progress %, assignee, requester, category, **tags**, **custom fields** defined by its workflow (text, number, date, choice, yes/no), **links** to other items (related, blocks, duplicates, part of), **attachments** (≤ 25 MB, stored in `data/attachments/`), comments and a full history. Every item has a number (`#12`).

**Workflows** are edited in the app (Items → Workflows): add/reorder/rename stages, add fields, choose the default for new tickets (`IT ticket` out of the box) and the one tasks join when promoted (`Work item`: To do → In progress → Review → Done). Removing a stage that has tickets asks where they go.

The assistant files tickets for problems you report, moves them between stages, and can set progress, assignee and tags; a retried message never files a second ticket.

**Upgrading:** on first start the old tracker's tickets (`data/tickets.db`) are imported once, keeping their numbers; tickets the assistant had mirrored as items are merged, not duplicated. `tickets.db` is left untouched as a backup. Other items are numbered after the imported tickets.
