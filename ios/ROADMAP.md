# Assistant Remote — iOS app roadmap

A native SwiftUI iPhone/iPad app (iOS 26, Liquid Glass) that remote-controls the assistant, with the **Code tab** as the centrepiece.
Source: `ios/AssistantRemote/` · Xcode project generated from `ios/AssistantRemote/project.yml` (XcodeGen) or `ios/make-xcodeproj.py` (no tools needed).

Legend: [x] implemented. Verified so far: typechecks against the macOS 26 SDK and every model decodes real server responses. **Not yet run on a device or simulator** (no Xcode on the build Mac), so expect a first-run layout pass.

## M1 — Foundation
- [x] Connect screen: server URL + token, token stored in the Keychain, connection test (`/healthz`, `/code/status`)
- [x] Typed API client (bearer auth, JSON errors surfaced as plain messages, ATS exception for LAN/Tailscale http)
- [x] Codable models for every endpoint the app uses (tolerant decoding: unknown fields/message types never crash)

## M2 — Code tab (remote control)
- [x] Sessions list grouped by project, live state dot (ready / working / needs you / stopped), pull to refresh + auto-refresh
- [x] New session (model, permission mode, first prompt), Add project (pick folder, create, https clone), rename/delete project and session
- [x] Session view: conversation (Markdown text, thinking, tool calls with command/diff/output, results, errors, notes), incremental polling via `/live?after=`, older-history paging
- [x] Message composer (send, queued messages shown + removable, slash-command menu from `/commands`, photo attachments via `/upload`)
- [x] Permission & dialog handling: Claude's permission options as glass buttons, raw dialog text, prompt suggestion chip
- [x] Controls: interrupt (Esc), start / stop / restart, change permission mode and model, key row (Enter, Esc, arrows, Tab, ⇧Tab, ^C, y/n, digits)
- [x] Terminal view: live monospaced screen from `/term`, with key row and raw text input
- [x] Usage: plan limits (`/usage/plan`) and token/cost totals by day/project/model (Swift Charts); per-session context usage
- [x] Server: tmux sessions (kill), external Claude sessions started outside the app (read, send, keys)

## M3 — The rest of the assistant
- [x] Home: open items (tickets, reminders, tasks) with ack / snooze, quick “tell the assistant” capture
- [x] Chat with the assistant (`/chat`, `/ask`) with picture attachments
- [x] Approvals: approve / reject with the stored summary
- [x] Tickets: list, filter, stage change, comments, create

## M4 — Liquid Glass & polish
- [x] iOS 26 `glassEffect`, `GlassEffectContainer`, `.buttonStyle(.glass)`, tab bar minimize on scroll, glass composer & key rows
- [x] Light/dark, Dynamic Type, haptics on actions, VoiceOver labels on state dots and icon buttons
- [x] iPad: adaptive split view (sidebar + session)
- [x] Background-safe polling (stops when the app is inactive), offline banner, retry

## M5 — Ship
- [x] Xcode project (XcodeGen spec + generator script), Info.plist, asset catalog, entitlements-free so it signs with a free account
- [x] Typechecked against the macOS 26 SDK on the Intel Mac (`ios/typecheck.sh`)
- [x] Docs: `docs/ios-app.md`, README links, `docs/ios-watch.md` cross-link
- [x] Commit to `main`, push, rebuild the container
