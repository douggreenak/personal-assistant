#!/bin/bash
# Typechecks the app sources against the macOS 26 SDK (an Xcode-less Mac has no iOS SDK). Run on the Mac:  ./typecheck.sh
cd "$(dirname "$0")/AssistantRemote" && swiftc -typecheck -swift-version 5 -target x86_64-apple-macosx26.0 $(find . -name '*.swift') 2>&1
