# Usage from other machines

The Code tab's Usage page counts Claude Code sessions run on the Assistant's own host. Claude Code on other computers
(a Mac, a Windows PC, a VM) can report in too, so one page shows everything.

Two different things, so there is no confusion:
- **Plan limits** (the 5-hour and weekly bars) come from Claude's own `/usage` screen and already cover every device and
  every Claude app on the account. Nothing to set up.
- **Token totals by day, model, project and session** come from conversation files on disk. Each machine has its own, so each
  machine runs the small reporter below.

## Set up a machine
1. Copy `scripts/claude-usage-report.mjs` to it (it needs only Node 18+; no packages).
2. Run it once with the server address and the **ingest token** (Settings; the same token the Mac agent uses):

       node claude-usage-report.mjs --url http://assistant:8090 --token <ingest token> --machine "Work Mac"

   Or put `ASSISTANT_URL=` and `ASSISTANT_TOKEN=` (and optionally `ASSISTANT_MACHINE=`) in `~/.assistant-agent.conf`.
3. Run it on a schedule, for example hourly: cron `0 * * * * node /path/claude-usage-report.mjs`, a launchd job on macOS, or a
   Task Scheduler job on Windows.

`--dry-run` shows what would be sent without sending. `--all` re-sends everything (normally only changed conversations go).
`--dir` points at a different Claude config folder; `--tz` sets the time zone used to split days (default: the machine's own).

## What is sent
Per session, per day and per model: token counts, message counts, the project folder's name and Claude's short session title.
Never message text. Totals only go up on the server, so re-sending or a trimmed conversation never lowers history.

Do not run it on the Assistant's own host: those sessions are already counted and would show twice.
