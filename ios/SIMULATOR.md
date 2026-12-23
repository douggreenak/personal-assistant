# Driving the iOS Simulator (for Claude sessions)

Rules that avoid the usual confusion:
1. Always target the simulator by UDID, never by name ("iPhone 17 Pro" exists on several iOS versions).
   Get it: `xcrun simctl list devices booted` (boot one with `xcrun simctl boot <UDID>` if none).
2. Use a fixed derived-data path so the .app is findable: `-derivedDataPath /tmp/ar-build`.
3. Use one simulator, and not one another session has booted.
4. Don't click around the Simulator window; use simctl / XcodeBuildMCP.

```sh
UDID=$(xcrun simctl list devices booted -j | python3 -c 'import json,sys;print(next(d["udid"] for r in json.load(sys.stdin)["devices"].values() for d in r))')
cd ios
xcodebuild -project AssistantRemote.xcodeproj -scheme AssistantRemote -configuration Debug \
  -destination "id=$UDID" -derivedDataPath /tmp/ar-build build 2>&1 | xcbeautify
xcrun simctl install $UDID /tmp/ar-build/Build/Products/Debug-iphonesimulator/AssistantRemote.app
xcrun simctl terminate $UDID com.assistant.remote 2>/dev/null
xcrun simctl launch $UDID com.assistant.remote
xcrun simctl io $UDID screenshot /tmp/ar-shot.png     # then Read the png
xcrun simctl spawn $UDID log stream --predicate 'process == "AssistantRemote"' --style compact
```

- New files under `AssistantRemote/` are picked up by themselves; `python3 make-xcodeproj.py` rewrites the project.
- UI tests with a throw-away server: `ios/uitest.sh <UDID>`.
- Lint: `swiftlint`. Build output filter: `xcbeautify`.
- XcodeBuildMCP is registered in `/.mcp.json` (restart Claude Code to load it, approve when prompted).
