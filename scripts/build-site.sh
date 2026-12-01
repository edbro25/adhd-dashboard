#!/bin/sh
# Builds the public website (GitHub Pages) into site-dist/:
#   site-dist/          landing page + 404 (from site/)
#   site-dist/demo/     the real dashboard compiled to run in the browser with sample data (sql.js, no server)
# BASE_PATH is the URL prefix the site is served under (default /adhd-dashboard/ for edbro25.github.io/adhd-dashboard).
set -e
cd "$(dirname "$0")/.."
BASE_PATH="${BASE_PATH:-/adhd-dashboard/}"
rm -rf site-dist
VITE_DEMO=1 VITE_BASE="${BASE_PATH}demo/" VITE_OUT_DIR=../site-dist/demo npx vite build
cp -R site/. site-dist/
echo "Site built into site-dist/ (served under $BASE_PATH)"
