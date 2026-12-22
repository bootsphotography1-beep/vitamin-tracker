#!/usr/bin/env bash
# The Xcode project has no unit test target, so this compiles the detector, the recorder and the plain-Swift tests with swiftc and runs them on any platform; these files must not be added to the app target.
set -euo pipefail

# Resolve the repo root from this script's location so it works from any directory.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
BUILD_DIR="$(mktemp -d)"
trap 'rm -rf "$BUILD_DIR"' EXIT

"${SWIFTC:-swiftc}" -swift-version 5 \
    "$ROOT/native/ios/App/App/HeartRateDetector.swift" \
    "$ROOT/native/ios/App/App/WorkoutSetRecorder.swift" \
    "$ROOT/native/ios/App/MikeWatch/WristReps.swift" \
    "$ROOT"/native/ios/HeartRateTests/*.swift \
    -o "$BUILD_DIR/HeartRateTests"

"$BUILD_DIR/HeartRateTests" "$ROOT/tests/fixtures/heart-rate-vectors.json"
