# Assistant Remote (iOS app)

A native SwiftUI iPhone/iPad app, built for iOS 26 with Liquid Glass, that remote-controls the assistant. The **Code** tab is the centrepiece: drive Claude Code sessions on your server from anywhere. It is separate from the offline voice recorder in [iPhone & Apple Watch](ios-watch.md).

Source: [`ios/AssistantRemote/`](../ios/AssistantRemote) · plan and status: [`ios/ROADMAP.md`](../ios/ROADMAP.md).

## What it does
| Tab | |
|---|---|
| **Code** | Projects and sessions with live state (ready / working / needs you / stopped). Open a session for the conversation: Markdown with tables, real diffs with line numbers, pictures, tool calls, thinking. **Replies only** (the default, as on the web) hides tool activity. Send messages, attach photos or files, use `/` commands, answer Claude's questions with a tap or in your own words, interrupt, start / stop / restart, change permission mode and model, open the real **Terminal** with a key row. The ring in the title bar shows how full the context is; tap it for session details. New session, add project (pick a folder, create one or clone an https repo). **Usage** shows plan limits, the estimate of use elsewhere, and spend by day, project, model and machine; **Server** shows CPU, memory and disk, tmux sessions and Claude sessions started outside the app. On iPad it is a split view. |
| **Home** | Tiles that open the matching list, "Tell the assistant" with pictures, approvals, Needs attention, Coming up, Recent activity. |
| **Items** | Tasks and tickets in one list: quick add, state / type / due / tag / assignee filters, sort, text filter. Swipe or long-press to finish, snooze, acknowledge or drop. An item's page has its stage, progress, fields, tags, links, files, comments and history; unsaved edits survive a refresh, and leaving asks first. |
| **More** | **Approvals** (waiting, approved, rejected, with the message behind each), **Inbox**, **Workflows** (stages and extra fields), **Connectors** (built-in and added, guided setup, help chat), **System** (health, Claude usage, log, re-index, restart), **Settings** (theme and colour, assistant settings, backups, web password, connection). |
| **Search** | Items, messages and indexed files at once. |

Only on the web: the Mac app download card, exporting items, and copying this app's address and token.

It talks only to your assistant's [HTTP API](api.md) with `ASSISTANT_TOKEN` — no other service, no analytics. Reach the server over your LAN or Tailscale (plain `http://` is allowed because those addresses have no certificate).

## Build it (needs a Mac with Xcode 26)
```bash
python3 ios/make-xcodeproj.py        # writes ios/AssistantRemote.xcodeproj (or: cd ios && xcodegen generate)
open ios/AssistantRemote.xcodeproj
```
In Xcode choose your iPhone, set **Signing & Capabilities → Team** (a free Apple ID works; the app uses no special entitlements) and Run. Free-account builds expire after 7 days; re-run to refresh.

First launch asks for the server address (e.g. `http://192.168.1.95:8090` or your Tailscale name) and the access token. In the web UI, **Settings → Security & access → iPhone app** has a copy button for each; **Test & save** checks `/healthz` and `/code/status`.

## Tests
`ios/uitest.sh <simulator UDID> [RemoteTests/testHome …]` starts a throw-away assistant with a stand-in Claude (`ios/uitest-server.mjs`), then drives the real app on that one simulator and saves screenshots. It never touches a real install. It needs `npm ci` in `web-src/`, tmux and Chrome (set `CHROMIUM` if it is somewhere unusual). Find a UDID with `xcrun simctl list devices`.

On a Mac without Xcode, `ios/sync-check.sh` and `ios/typecheck.sh` no longer work: the app now uses UIKit for pictures.

## Layout
```
Core/     API client, Keychain, AppModel (connection, messages), SessionModel (one Claude session), models, theme, notices, glass helpers
Code/     CodeHome, SessionView, Transcript (messages, diffs, pictures), Markdown, TerminalView, UsageServer
Views/    Home, Items, Workflows, Approvals, Inbox, Search, Connectors, System, Settings
```
