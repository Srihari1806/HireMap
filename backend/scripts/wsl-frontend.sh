#!/bin/sh
# Type-checks and builds the frontend inside WSL (Windows blocks node here). Run as root from frontend/.
set -eu
export PATH=/opt/node22/bin:$PATH
SRC="$(pwd)"; WORK=/root/hiremap-frontend
mkdir -p "$WORK"
rsync -a --delete --exclude node_modules --exclude dist --exclude '.env' --exclude '.env.*' "$SRC/" "$WORK/"
cd "$WORK"
[ -x node_modules/.bin/tsc ] || { if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi; }
npm run build
echo "frontend build exit=$?"
