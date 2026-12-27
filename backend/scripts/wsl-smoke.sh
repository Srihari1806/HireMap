#!/bin/sh
# Starts the compiled server in WSL against the throwaway test database and runs scripts/smoke.mjs over real HTTP.
# Run after wsl-integration.sh (which installs Node, PostgreSQL and the project copy). As root from backend/.
set -eu
export PATH=/opt/node22/bin:$PATH
SRC="$(pwd)"; WORK=/root/hiremap-backend
rsync -a --delete --exclude node_modules --exclude dist --exclude .env --exclude '.env.*' --exclude uploads "$SRC/" "$WORK/"
cd "$WORK"
service postgresql start; sleep 3
export DATABASE_URL="postgresql://postgres:test@localhost:5432/hiremap_test"
npx prisma migrate deploy
npx tsc
node scripts/smoke.mjs
