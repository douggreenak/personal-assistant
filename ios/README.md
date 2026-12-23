# iPhone & Apple Watch capture

SwiftUI sources for the offline-first voice recorder. They are not an Xcode project; follow [docs/ios-watch.md](../docs/ios-watch.md) to create one (about five minutes).

- `AssistantCapture/` — iPhone app (recorder, durable background upload queue, watch receiver, settings)
- `AssistantCaptureWatch/` — Apple Watch recorder that hands files to the phone
- `AssistantRemote/` — **remote-control app** (iOS 26, Liquid Glass): Code sessions, home, items, approvals, inbox, connectors, settings. See [docs/ios-app.md](../docs/ios-app.md) and [ROADMAP.md](ROADMAP.md); generate its project with `python3 make-xcodeproj.py`
