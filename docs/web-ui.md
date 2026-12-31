# Web UI

Open `http://<BIND_ADDR>:8090/` and sign in with `WEB_PASSWORD` (change it any time under **Settings → Security**; the changed password is stored hashed in `data/web-password.json`). If `WEB_PASSWORD` is unset you can sign in with `ASSISTANT_TOKEN` instead.

Built in Material 3 Expressive: a palette generated from one seed color (change it under **Settings → Appearance**), large rounded shapes that morph on hover/press, spring motion and heavy display type.

| Page | What you manage |
|---|---|
| Home | what needs attention, coming up, recent activity, quick capture |
| Items | one list of tasks and tickets with filters (type, tag, assignee); click an item for its own page: stage bar, progress, custom fields, tags, links, attachments, comments, history. Workflows editor (stages and fields). |
| Settings → Backup | a nightly automatic backup kept on the server (list, download, “Back up now”); download one file with everything (optionally without keys/passwords) and restore from such a file; a safety copy of the current data is saved before every restore |
| Chat | the same assistant as Google Chat — capture, commands, questions. Messages and replies are Markdown (headings, lists, tables, code, links); attach, paste or drag in up to 5 pictures and the assistant reads them (screenshots, receipts, photos). The Home “Tell the assistant” box does the same |
| Inbox | every message received and what happened to it; retry, skip, add one by hand |
| Approvals | approve or reject what the assistant asked about (history too) |
| Connectors | propose, approve, set credentials, dry-run, enable, disable, delete |
| System | version, integration health, **Mac app** (download the newest release, **Copy config** for one-paste setup, list of connected Macs with update status and an Update button), message sources, logs, re-index files, restart |
| Settings | every setting that used to live in `.env` (saved to `data/settings.json`; applied on restart), Google service-account upload |

Search (top bar) runs the keyword search over messages, items and files.

## Developing the UI
The built UI is committed in `src/web/assets/`, so the server still has no runtime dependencies. Sources are in `web-src/`:
```bash
cd web-src && npm install && npm run build   # writes ../src/web/assets, then rebuild the image: docker compose up -d --build
```
It uses [Material Web](https://github.com/material-components/material-web) components, `@material/material-color-utilities` for the palette, Roboto Flex and Material Symbols (inlined as SVG).

## Keyboard shortcuts
Press `?` in the UI for the live list.

| Keys | Action |
|---|---|
| `/` | jump to the text box on the current page (Home: quick capture, Items/Inbox: filter, Chat: message, Settings: filter, System: log filter); opens search where there is none |
| `Ctrl/Cmd K` | search everything, even from inside a text box |
| `g` then `h` `i` `k` `b` `a` `o` `y` `s` | Home, Items, Code, Inbox, Approvals, Connectors, System, Settings |
| `1`–`8` | the same pages by position |
| `n` | new item / inbox message / connector (depending on the page) |
| `j` `k` | select next / previous row; `Esc` clears |
| `Enter` `e` `h` | open / edit / history of the selected item |
| `x` | done (item), approve (approval), skip (message) |
| `s` | snooze the selected reminder 2 hours |
| `Delete` | drop (item, with confirmation), reject (approval) |
| `Shift R` | process the selected message again |
| `r` `t` | refresh, toggle light/dark |
| `Ctrl/Cmd Enter` | submit a dialog or the quick-capture box |
| `Esc` | leave a text box, close a dialog |

Shortcuts are ignored while you are typing in a field or a dialog is open (except `Ctrl K` and `Esc`).

## Connectors: paste, connect, done
**Add** opens one box: paste whatever the service gave you — docs, a curl example, the key, all mixed together (or a docs link). Keys are found in the paste, stored on the server and replaced with a placeholder before the model sees anything; it works out the login style (bearer, header, basic, or `?api_key=` in the URL) from the docs. **Connect** designs the connector, tests it against the real service, fixes what goes wrong using the service's actual response, and switches it on — you watch the steps live. If no key was given and one is needed, it asks right there. On failure the half-built connector is removed and the dialog keeps your text for another try. The old approve → set key → test → enable path still exists for connectors proposed from chat.

## Other behaviour worth knowing
Dialogs no longer close when you click outside them (Esc and Close still do). Items has sort, Overdue/Today/Next 7 days filters, quick-add, CSV/JSON export, and remembers your view. `Ctrl K` is also a command palette. Leaving Settings with unsaved changes asks first; a banner shows when the server is unreachable.

## MCP servers
Paste a remote MCP server's URL, its `mcpServers` JSON, or the `claude mcp add --transport http …` line (key included) into the same box. No model is involved: the assistant connects over Streamable HTTP, lists the server's tools and saves them as actions (up to 40, read-only tools first). Bearer tokens, a named header (`X-Api-Key`) or a `?key=` in the URL are supported; servers that only offer OAuth sign-in, or that need a local process (`npx …`/stdio), cannot be used and the wizard says so. Tools marked read-only ask first; tools not marked read-only (and not explicitly non-destructive) are treated like deletes — they always ask and have no "no need to ask" switch. As with other write connectors, tools are only offered for your own messages (Chat/voice), never for outside senders. A bare URL that is not an MCP server is read as API docs instead.

## Read and write connectors
A connector can read (polled into the inbox), write (create an invoice, close a ticket…), or both. Writes you ask for in Chat or by voice show up in **Approvals** first. On a connector's card, open *Can do N write actions* and flip **no need to ask** for the ones you trust; deletes always ask, and anything that came from someone else's message can never trigger a write.

### Live lookups

Besides the scheduled read (saved so search works), a connector can have **lookups**: extra read-only GET endpoints (for MCP servers, tools marked read-only). When you ask a question in Chat, Home or Google Chat, the assistant first picks the lookups the question needs (e.g. “what's due this week” → the service's *upcoming* endpoint with today's date), reads them **right now**, and answers from that fresh data plus what it has stored; the answer ends with `Sources: … Live: <service › lookup>`. Lookups never change anything and need no approval; results are treated as untrusted data. A connector without explicit lookups still gets one: its regular feed, fetched live. In a feed's query, `{today}`, `{today-14}` and `{today+30}` become dates, so the feed covers a recent window.

### Connector instructions

Each connector card has an **Instructions** button: your own standing instructions for that service, up to 4,000 characters, like a system prompt that applies only to it (“Treat HW as homework”, “Ignore items under 5 points”, “Amounts are in dollars”). The assistant sees them whenever it reads that service's messages, chooses live lookups, or answers using its data; they are also offered with that service's write actions. Only you can write them (the model that designs a connector can't), they are saved in the connector (and in backups), and they never override the approval rules. API: `PUT /connectors/{id}/instructions` `{text}`; empty text clears them.

## Code tab
`g k`. Laid out like Claude Code on the web: a sidebar lists your sessions grouped by project (a dot shows ready / working / needs you), with **New session**, **Add project**, and **Usage** and **Server** at the bottom; the open session fills the right side (on a phone the list and the session are separate screens). A session looks and works like Claude Code: tool calls as `● Bash(npm test)` with a short `⎿` result (click for all of it), inline diffs, thinking, open to-dos pinned above the box, Claude's permission questions as a numbered list, a **Changes** view with the project's uncommitted git diff, a **Terminal** view that is a real interactive terminal (click in and type; arrows, Ctrl+C, Esc and paste all work; a small key row appears on touch screens), and a message box (Enter sends, pictures attach). Type `/` for the command menu (built-in, project and personal commands and skills; Tab completes), `@` to find a file, `!` to run a shell command yourself. The line under the box shows the permission mode, model and effort; click them to change them. Commands that print something (`/context`, `/status`…) show their output in the conversation; ones that open a menu (`/model`, `/config`, `/resume`…) show the menu, and the keys you press go to it until it closes. **Resume** on a project page continues an earlier conversation, including ones started in a terminal.

Keys in a session (`?` on an empty box lists them): Esc stops Claude, Esc Esc clears the box, Shift+Tab changes the permission mode, Up/Down and Ctrl+R go through earlier prompts, Ctrl+T folds the to-dos, Ctrl+O hides or shows everything but the replies, `\` then Enter starts a new line.

 **Usage** shows plan limits (from Claude Code's own `/usage`, free) and token totals with an estimated cost. **Server** lists every tmux session and lets you stop it. Sessions that were running when the assistant restarted are started again and resume their conversation (Settings → Code).

### Claude Code runs on the host, not in Docker
The assistant container never runs Claude Code itself. A tmux server runs on the host (user service `~/.config/systemd/user/assistant-tmux.service`, running `tmux -S ~/.assistant-code/tmux.sock -D`), and the container sends it commands through that socket — so every session is a real `claude` process on the host, with your host login, config (`~/.claude`), tools and files, and you can `tmux -S ~/.assistant-code/tmux.sock attach` to any of them. `.env`: `CODE_TMUX_SOCKET` (that socket), `CODE_CLAUDE_BIN` (host path of `claude`), `CODE_CONFIG_DIR` / `CODE_GLOBAL_CONFIG` (host `~/.claude`, `~/.claude.json`). The tmux in the image is built from source at the host's version (`TMUX_VERSION` build arg in the Dockerfile; client and server must match). The Code tab seeds onboarding/theme/folder-trust in `~/.claude.json` for the projects you add.

**Using folders outside the container:** the Code tab can only see the folder mounted at `CODE_MOUNT`. In `.env` set `CODE_DIR` (the folder on the host) and `CODE_MOUNT` (where it appears inside the container) to the *same* absolute path, e.g. `CODE_DIR=/home/you` `CODE_MOUNT=/home/you`, then `docker compose up -d`. Projects keep their real paths, and the host and container user must have the same uid (1000 by default). Anything under that folder — including dotfiles like `~/.ssh` if you mount your home — is reachable by the agent, so prefer a dedicated projects folder.

## Setup helper
Every connection setup dialog (System → click a connection that isn't set up) and the Connectors "Add a connector" dialog end with **Stuck? Ask for help**: a small chat where you can ask a question and paste/attach a screenshot of what you're looking at (a Google Cloud page, an error). The assistant answers with the next concrete step, knowing which guide is open and which connections already work. Screenshots are shrunk before the model sees them (`POST /help`, see [API](api.md)); the panel's history is not stored.

## Code tab demo (for design work)
`node web-src/e2e/demo.mjs [port] [host]` starts a throw-away server with a stand-in Claude and a seeded conversation (thinking, tool calls, a real diff, a picture, a table, code) and prints the URL and password. `node web-src/e2e/code.mjs` is the browser test of this tab (it starts its own demo). `SHOTS=<dir> DEMO_INFO=<demo-info.json> node web-src/e2e/demoshots.mjs` screenshots every part of the Code tab from it (`SIZES=d|m`, `MODE=dark`). The Code tab's Claude-style theme is the last block of `web-src/src/styles.css`, scoped to `body.code-page`.

## Unsent messages follow you

What you have typed but not sent is kept on the server (`GET`/`POST /drafts`), so you can start a message on one device and finish it on another, in the web app and the iOS app. This covers each Code session's message box, with its attached files, and the Home page box (words only). If two devices are typing at the same moment, the last one to save wins; on the web the other version is in the box's earlier prompts (Up arrow).

## File previews in the Code tab
Files Claude reads, writes or names get a thumbnail you can open: pictures, PDFs, video, audio, documents and text (source files only when Claude writes them). Served files must be inside the projects folder, or in a Claude scratch folder (`/tmp/claude-*/…/scratchpad/`, seen through the read-only `/tmp:/host-tmp` mount). Hidden folders and files that look like secrets are never previewed (rules in `src/code/media.ts`). Scratch files disappear when the host clears `/tmp`, and their previews with them.

## Attaching large files
The **+** button in a session takes files up to 2 GB. They are streamed straight to `<project>/.claude-uploads/` with a progress figure; you can switch to another chat while one uploads (closing or reloading the page stops it), and the **×** cancels. The server refuses a file that would leave under 2 GB of disk free. Nothing deletes old attachments for you.
