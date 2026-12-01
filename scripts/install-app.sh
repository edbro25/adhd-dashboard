#!/bin/sh
# Install (or update) the built menu bar app into /Applications, safely:
# quits the running copy first, replaces it, checks the signature, and relaunches.
# Your data lives in ~/Library/Application Support/ADHD Dashboard and is not touched.
set -e
cd "$(dirname "$0")/.."
SRC="src-tauri/target/release/bundle/macos/ADHD Dashboard.app"
DST="/Applications/ADHD Dashboard.app"

[ -d "$SRC" ] || { echo "No built app at $SRC. Run: npm run app:build"; exit 1; }

if pgrep -f "ADHD Dashboard.app/Contents/MacOS" >/dev/null; then
  echo "Quitting the running app…"
  osascript -e 'quit app "ADHD Dashboard"' || true
  i=0
  while pgrep -f "ADHD Dashboard.app/Contents/MacOS" >/dev/null && [ $i -lt 15 ]; do sleep 1; i=$((i+1)); done
fi

echo "Installing to $DST…"
rm -rf "$DST.new"
ditto "$SRC" "$DST.new"
codesign --verify --deep --strict "$DST.new"
rm -rf "$DST"
mv "$DST.new" "$DST"

echo "Starting it…"
open "$DST"
i=0
until curl -sf http://127.0.0.1:3000/api/health >/dev/null || [ $i -ge 40 ]; do sleep 0.5; i=$((i+1)); done
curl -sf http://127.0.0.1:3000/api/health >/dev/null && echo "Installed and running." || { echo "Installed, but the server didn't answer yet. See ~/Library/Logs/ADHD Dashboard/server.log"; exit 1; }
