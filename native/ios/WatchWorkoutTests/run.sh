#!/usr/bin/env bash
# Like HeartRateTests: the Xcode project has no unit test target, so this compiles the watch's workout model and its checks with swiftc, on any platform.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
BUILD_DIR="$(mktemp -d)"
trap 'rm -rf "$BUILD_DIR"' EXIT

"${SWIFTC:-swiftc}" -swift-version 5 \
    "$ROOT/native/ios/App/MikeWatch/WatchWorkout.swift" \
    "$ROOT/native/ios/WatchWorkoutTests/main.swift" \
    -o "$BUILD_DIR/WatchWorkoutTests"

"$BUILD_DIR/WatchWorkoutTests" "$ROOT/tests/fixtures/watch-state.json" "$ROOT/tests/fixtures/watch-actions.json"
