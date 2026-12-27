#!/bin/sh
# Applies only the non-breaking `npm audit fix` in the WSL working copy and copies the lockfile back.
# Never uses --force (that would install breaking major versions such as zod 4).
#   wsl.exe -u root --cd "<path to backend>" -e sh scripts/wsl-audit-fix.sh
set -eu
export PATH=/opt/node22/bin:$PATH
SRC="$(pwd)"
cd /root/hiremap-backend
npm audit fix --omit=dev --no-fund || true
cp package.json package-lock.json "$SRC/"
echo "== remaining (production dependencies)"
npm audit --omit=dev || true
