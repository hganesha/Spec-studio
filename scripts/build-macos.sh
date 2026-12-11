#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "$(uname -s)" != Darwin ]]; then
  echo "The macOS development bundle requires a macOS SDK and Xcode Command Line Tools." >&2
  exit 1
fi

npm run build
destination="$PWD/dist-macos/OpenSpec Studio.app"
resources="$destination/Contents/Resources/studio"
mkdir -p "$destination/Contents/MacOS" "$resources/apps"
cp apps/macos/Info.plist "$destination/Contents/"
MACOSX_DEPLOYMENT_TARGET=13.0 xcrun swiftc -parse-as-library -O apps/macos/StudioApp.swift -framework AppKit -framework WebKit \
  -o "$destination/Contents/MacOS/OpenSpecStudio"
ditto dist "$resources/dist"
ditto sample "$resources/sample"
ditto packages "$resources/packages"
ditto apps/server "$resources/apps/server"
cp package.json package-lock.json "$resources/"
(cd "$resources" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
codesign --force --sign - "$destination"
printf '%s\n' "$destination"
