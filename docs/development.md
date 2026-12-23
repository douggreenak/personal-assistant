# Development

Node **24+** (built-in SQLite, native TypeScript). No build step, no runtime dependencies.
```bash
npm install            # dev only: typescript + @types/node
npm test               # node:test — in-memory SQLite, no network, no model
npm run typecheck      # tsc --noEmit
npm start              # needs ASSISTANT_TOKEN (see docs/configuration.md)
```
Rules of the TypeScript dialect (Node strips types, it doesn't compile them): import with the `.ts` extension, no `enum`, no constructor parameter properties (`constructor(private x)`), no `namespace`. `tsconfig` enforces this with `erasableSyntaxOnly`.

## How tests work
`test/helpers.ts → makeCtx()` builds a full context in memory with:
- `FakeLlm` — returns scripted JSON or computes it from the prompt, so the pipeline is tested without a model;
- fake Ticketing and Canopy servers implemented as `fetch` stubs;
- a `MemoryNotifier` that records what would have been sent;
- an injectable clock (`ctx.now`) for nagging, quiet hours and backoff.

`test/pipeline.test.ts` covers extraction → policy → approvals → backends and concurrency; `test/rest.test.ts` covers nagging, time zones, Mac decoding, Gmail/Chat parsing, JWT signing, connectors (incl. SSRF), Canopy sync, search/Q&A, commands and the HTTP layer.

To see real model behaviour, run the app against a local Ticketing instance and `POST /chat` (see [Getting started](getting-started.md#4-try-it)).

## Adding a source
A source only has to produce messages:
```ts
import { storeMessage } from './pipeline.ts';
storeMessage(ctx, { source: 'mything', sourceId: uniqueIdFromTheSource, sender, subject, body, receivedAt });
```
Idempotency is handled for you (`source` + `sourceId`). Then run it on a timer in `src/main.ts` with `every('mything', ms, () => poll(ctx))`. Set `sender: 'me'` for things you wrote. For a quick one without code, use a [connector](connectors.md) or `POST /ingest/message`.

## Adding an action or a field
1. `src/actions.ts`: extend `Action`, `ACTIONS_SCHEMA`, `parseActions` (validate!), `applyAction` and `describeAction`.
2. `src/policy.ts`: decide when it needs approval.
3. `src/prompts.ts`: teach the model when to use it.
4. Add a test in `test/pipeline.test.ts` using `FakeLlm`.

## Adding a backend
Mirror `src/backends/ticketing.ts` (a small `fetch` client taking an injectable `fetchImpl`), add it to `Ctx`, wire it in `main.ts`, and branch on `item.backend` inside `applyAction`.

## Conventions
- Anything that comes from outside (messages, model output, documents, HTTP bodies) is validated at the boundary; nothing from the model is trusted.
- Side effects go through `applyAction`, never directly from the model's output.
- Keep secrets out of logs and out of prompts.
- Update the docs when behaviour changes; the [configuration reference](configuration.md) and [API](api.md) are the contract.

## Web UI tests
- `npm test` includes `test/webui.test.ts`: static serving, password login, settings, inbox, items, connectors, admin endpoints (no model calls).
- The browser suites drive the real UI against throwaway assistants (temp data dir; the model is stubbed out, Claude Code is a stand-in). They need `cd web-src && npm install` and Chrome or Chromium, which is found by itself; set `CHROMIUM=<path>` for another one.
  - `npm run e2e` goes through every page. `E2E_ONLY='code tab' npm run e2e:serial` runs just the matching steps.
  - `node web-src/e2e/code.mjs` is the Code tab: Claude Code's look, keys, menus and questions.
  - `node web-src/e2e/regress.mjs` keeps fixed bugs fixed: lost typing, pages drawing over each other, dead buttons, missing icons, pink or purple.
- Success is silent in this UI (only errors pop up), so a test checks what changed on the page or on the server, not a "Saved" message.

## Running the tests fast
`npm run test:all` runs the unit tests (one process per file, all cores) and the three browser suites at the same time, in about a minute. `npm test` is unit tests only; `npm run e2e` is the page suite in three parallel parts (`E2E_GROUP=a|b|c npm run e2e:serial` runs one).

`npm run test:layout` is the screen-size test (about 2 minutes, so it is not part of `test:all`): it opens every page (an item's own page too), dialog and menu in a real browser at 12 screen sizes (320 px phones to 2560 px desktops, plus a landscape phone) in light and dark, scrolled and not, and measures where things actually are — sideways scrolling, controls hidden under the top or bottom bar, dialogs taller than the screen, a chat box you cannot reach, a stuck page after a dialog closes. Run it after any CSS or layout change. `LAYOUT_WORKERS=n` sets how many run at once.
