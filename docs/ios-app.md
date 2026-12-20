# Assistant Remote (iOS app)

A native SwiftUI iPhone/iPad app, built for iOS 26 with Liquid Glass, that remote-controls the assistant. The **Code** tab is the centrepiece: drive Claude Code sessions on your server from anywhere. It is separate from the offline voice recorder in [iPhone & Apple Watch](ios-watch.md).

Source: [`ios/AssistantRemote/`](../ios/AssistantRemote) · plan and status: [`ios/ROADMAP.md`](../ios/ROADMAP.md).

## What it does
| Tab | |
|---|---|
| **Code** | Projects and sessions with live state (ready / working / needs you / stopped). Open a session for the full conversation (Markdown, tool calls with commands and diffs, thinking), send messages, attach photos, use `/` commands, answer Claude's permission questions with one tap, interrupt, start / stop / restart, change permission mode and model, open the real **Terminal** with a key row. New session, add project (pick a folder, create one or clone an https repo). **Usage** shows plan limits and spend (Swift Charts); **Server** lists tmux sessions and Claude sessions started outside the app. On iPad it is a split view. |
| **Home** | Open tickets, tasks and reminders (swipe to finish or snooze), pending approvals (approve / reject), and a quick "tell the assistant" box. |
| **Assistant** | Chat: capture mode (`/chat`) or ask mode (`/ask`), with pictures. |
| **Items** | Tasks and tickets in one list: filters, search, new; tap an item for its page (stage, progress, fields, tags, links, comments, history). |
| **Settings** | Server address and token (kept in the Keychain), sign out. |

It talks only to your assistant's [HTTP API](api.md) with `ASSISTANT_TOKEN` — no other service, no analytics. Reach the server over your LAN or Tailscale (plain `http://` is allowed because those addresses have no certificate).

## Build it (needs a Mac with Xcode 26)
```bash
python3 ios/make-xcodeproj.py        # writes ios/AssistantRemote.xcodeproj (or: cd ios && xcodegen generate)
open ios/AssistantRemote.xcodeproj
```
In Xcode choose your iPhone, set **Signing & Capabilities → Team** (a free Apple ID works; the app uses no special entitlements) and Run. Free-account builds expire after 7 days; re-run to refresh.

First launch asks for the server address (e.g. `http://192.168.1.95:8090` or your Tailscale name) and the access token. In the web UI, **Settings → Security & access → iPhone app** has a copy button for each; **Test & save** checks `/healthz` and `/code/status`.

## Checks without Xcode
The Intel Mac in the credentials file has only the Command Line Tools (no iOS SDK), so `ios/sync-check.sh` copies the sources there and typechecks them against the macOS 26 SDK (iOS-only modifiers are wrapped in `#if os(iOS)` shims in `Core/Glass.swift`). The Codable models were also decoded against live responses from the running server. What this cannot prove is on-device layout and runtime behaviour: run the app once in Xcode before relying on it.

## Layout
```
Core/     API client, Keychain, AppModel (connection), SessionModel (one Claude session), models, glass helpers
Code/     CodeHome, SessionView, Transcript, Markdown, TerminalView, UsageServer
Views/    Home, Chat, Tickets, Settings
```
