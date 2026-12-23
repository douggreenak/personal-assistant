#!/bin/bash
# UI tests against a throw-away server, on ONE simulator chosen by UDID (no clones, low priority).
#   ios/uitest.sh <simulator UDID> [TestClass/testName …]      CHROMIUM=<path to Chrome> is needed by the demo's picture.
# Build products go to $DERIVED (default: a temp folder); screenshots to $SHOTS.
set -uo pipefail
cd "$(dirname "$0")"; UDID="${1:?simulator UDID}"; shift
OUT="$(mktemp -d)"; DERIVED="${DERIVED:-$OUT/dd}"; export SHOTS="${SHOTS:-$OUT/shots}"; mkdir -p "$SHOTS"
export CHROMIUM="${CHROMIUM:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
PORT=$((20000 + RANDOM % 20000)); node uitest-server.mjs "$PORT" "$OUT" > "$OUT/server.log" 2>&1 & SRV=$!
trap 'kill $SRV 2>/dev/null; tmux -L "demo$PORT" kill-server 2>/dev/null' EXIT
for _ in $(seq 240); do grep -q ready "$OUT/server.log" && break; kill -0 $SRV 2>/dev/null || { cat "$OUT/server.log"; exit 1; }; sleep 0.25; done
grep -q ready "$OUT/server.log" || { echo "The test server did not start"; cat "$OUT/server.log"; exit 1; }
ONLY=(); for t in "$@"; do ONLY+=("-only-testing:AssistantRemoteUITests/$t"); done
TEST_RUNNER_SERVER="http://127.0.0.1:$PORT" TEST_RUNNER_SHOTS="$SHOTS" nice -n 15 xcodebuild test -project AssistantRemote.xcodeproj -scheme AssistantRemote -destination "id=$UDID" \
  -derivedDataPath "$DERIVED" -parallel-testing-enabled NO -maximum-concurrent-test-simulator-destinations 1 ${ONLY[@]+"${ONLY[@]}"} > "$OUT/xcodebuild.log" 2>&1
RC=$?; grep -E "error:|Test Case.*(passed|failed)|\*\* TEST|BUILD FAILED" "$OUT/xcodebuild.log" | sort -u; echo "log: $OUT/xcodebuild.log  screenshots: $SHOTS"; exit $RC
