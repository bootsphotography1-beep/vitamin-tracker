#!/bin/bash
# Builds the widgets with the stand-in for SwiftUI and runs them. Inside WSL: build.sh <repo> <states.json> <out.json> [kinds]
set -e
REPO=$1; SWIFTC=${MIKE_SWIFTC:-/root/swift-parity/swiftc}; CACHE=/root/mike-widget-stage
W=$(mktemp -d /tmp/mike-widgets.XXXXXX); trap 'rm -rf "$W"' EXIT
cp -r "$REPO/qa/widgets/stage" "$W/stage"; mkdir "$W/src"; cp "$REPO"/native/ios/App/MikeWidgets/*.swift "$W/src/"
rm -f "$W"/src/MikeWorkout*.swift # The Live Activity needs ActivityKit and never shows in the gallery.
find "$W" -name '*.swift' -exec sed -i 's/\r$//' {} +
sed -i '/MikeWorkoutLiveActivity()/d; s/^@main//' "$W/src/MikeWidgetsBundle.swift"
H=$(cat "$W"/stage/*/*.swift | sha256sum | cut -c1-16); LIB=$CACHE/$H
if [ ! -f "$LIB/done" ]; then
  T=$(mktemp -d "$W/lib.XXXX")
  for m in SwiftUI AppIntents WidgetKit; do
    "$SWIFTC" -O -wmo -emit-module -emit-library -static -parse-as-library -swift-version 5 -suppress-warnings -module-name $m -I "$T" -emit-module-path "$T/$m.swiftmodule" -o "$T/lib$m.a" "$W"/stage/$m/*.swift 2>&1 | grep -v "libc not found" || true
    [ -f "$T/lib$m.a" ] || { echo "stage module $m did not build"; exit 2; }
  done
  touch "$T/done"; mkdir -p "$CACHE"; mv -T "$T" "$LIB" 2>/dev/null || true
fi
"$SWIFTC" -Onone -parse-as-library -swift-version 5 -module-name MikeWidgets -I "$LIB" -L "$LIB" -lWidgetKit -lAppIntents -lSwiftUI -o "$W/run" "$W"/src/*.swift "$W"/stage/*.swift 2>&1 | grep -v "libc not found" | sed "s|$W/src/|native/ios/App/MikeWidgets/|g; s|$W/stage/|qa/widgets/stage/|g" || true
[ -x "$W/run" ] || { echo "the widgets did not compile"; exit 3; }
export LD_LIBRARY_PATH=/root/swift-parity/swift-6.4.4-RELEASE-ubuntu26.04/usr/lib/swift/linux:/root/swift-parity/root/usr/lib/x86_64-linux-gnu HOME=$W
cp "$2" "$W/states.json"; "$W/run" "$W/states.json" "$W/out.json" "$4"; cp "$W/out.json" "$3"
