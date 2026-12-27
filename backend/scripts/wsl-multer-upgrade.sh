#!/bin/sh
# Upgrades multer to 2.x in the WSL working copy, then copies package.json and package-lock.json back to the
# Windows project. Run after wsl-integration.sh has created /root/hiremap-backend:
#   wsl.exe -u root --cd "<path to backend>" -e sh scripts/wsl-multer-upgrade.sh
set -eu
export PATH=/opt/node22/bin:$PATH
SRC="$(pwd)"
cd /root/hiremap-backend
npm install multer@^2 @types/multer@latest --no-audit --no-fund
grep -E '"(multer|@types/multer)"' package.json
cp package.json package-lock.json "$SRC/"
echo "== npm audit (production dependencies)"
npm audit --omit=dev || true
