#!/bin/sh
# Builds "One Sitting.app" into the folder given as the first argument, build/ in the repo by default.
set -eu
cd "$(dirname "$0")/.."
app="${1:-build}/One Sitting.app"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

pids=
for arch in arm64 x86_64; do
  xcrun swiftc -O -swift-version 5 -module-name OneSitting -target "$arch-apple-macos12.0" macos/*.swift -o "$work/$arch" &
  pids="$pids $!"
done
for pid in $pids; do wait "$pid"; done

rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/web"
lipo -create "$work/arm64" "$work/x86_64" -output "$app/Contents/MacOS/OneSitting"
strip -x "$app/Contents/MacOS/OneSitting"
cp macos/Info.plist "$app/Contents/"
cp macos/AppIcon.icns "$app/Contents/Resources/"
cp index.html style.css app.js core.js worklog.js tick.js icon.svg geologica.woff2 geologica-OFL.txt "$app/Contents/Resources/web/"
codesign --force --sign - "$app"
echo "$app"
