#!/bin/sh
# Runs backend (port 5000) and frontend dev server (port 5173) inside WSL against the throwaway test database,
# so a Windows browser can open http://localhost:5173. Needs wsl-integration.sh to have been run once (Node, PostgreSQL).
# Stop with Ctrl-C. The frontend .env (public Firebase client config) is copied into the WSL copy only.
set -eu
export PATH=/opt/node22/bin:$PATH
ROOT="$(cd .. && pwd)"
BW=/root/hiremap-backend; FW=/root/hiremap-frontend
rsync -a --delete --exclude node_modules --exclude dist --exclude .env --exclude '.env.*' --exclude uploads "$ROOT/backend/" "$BW/"
rsync -a --delete --exclude node_modules --exclude dist "$ROOT/frontend/" "$FW/"
service postgresql start; sleep 3
export DATABASE_URL="postgresql://postgres:test@localhost:5432/hiremap_test"
FBP=$(grep '^VITE_FIREBASE_PROJECT_ID=' "$FW/.env" | cut -d= -f2- | tr -d '"\r ')
cd "$BW"; npx prisma migrate deploy; npx tsc
JWT_SECRET=dev-local-jwt-secret-dev-local-jwt-secret ENCRYPTION_KEY=dev-local-enc-key-dev-local-enc-key-1234 FIREBASE_PROJECT_ID="$FBP" \
  FRONTEND_URL=http://localhost:5173 ENABLE_CRON=false ENABLE_INGESTION=false PORT=5000 node dist/index.js > /tmp/backend.log 2>&1 &
echo "backend log: /tmp/backend.log (inside WSL)"
cd "$FW"; [ -x node_modules/.bin/vite ] || npm ci --no-audit --no-fund
VITE_API_URL=http://localhost:5000 npx vite --host 0.0.0.0 --port 5173
