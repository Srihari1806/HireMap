#!/bin/sh
# Runs the full backend test suite plus the database integration tests INSIDE WSL Ubuntu, for machines where
# Windows blocks Node from starting node.exe/cmd.exe. Run as root from backend/:
#   wsl.exe -u root --cd "<path to backend>" -e sh scripts/wsl-integration.sh
# It installs PostgreSQL (apt) and Node 22 (official nodejs.org tarball, checksum-verified) inside Ubuntu only,
# works on a COPY of the project in /root/hiremap-backend (never copies .env), and uses a throwaway test database.
set -eu

SRC="$(pwd)"
WORK=/root/hiremap-backend
DB=hiremap_test
PGPASS=test

echo "== 1/6 apt packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq postgresql curl xz-utils ca-certificates rsync openssl

echo "== 2/6 Node 22 from nodejs.org"
if [ ! -x /opt/node22/bin/node ]; then
  BASE=https://nodejs.org/dist/latest-v22.x
  FILE=$(curl -fsSL "$BASE/SHASUMS256.txt" | grep 'linux-x64.tar.xz$' | awk '{print $2}')
  curl -fsSL -o "/tmp/$FILE" "$BASE/$FILE"
  EXPECT=$(curl -fsSL "$BASE/SHASUMS256.txt" | grep " $FILE\$" | awk '{print $1}')
  ACTUAL=$(sha256sum "/tmp/$FILE" | awk '{print $1}')
  [ "$EXPECT" = "$ACTUAL" ] || { echo "Checksum mismatch for $FILE"; exit 1; }
  mkdir -p /opt/node22
  tar -xJf "/tmp/$FILE" -C /opt/node22 --strip-components=1
fi
export PATH=/opt/node22/bin:$PATH
node -v

echo "== 3/6 copy project (no node_modules, dist, .env, uploads)"
mkdir -p "$WORK"
rsync -a --delete --exclude node_modules --exclude dist --exclude .env --exclude '.env.*' --exclude uploads "$SRC/" "$WORK/"
rm -f "$WORK/.env"
# the n8n workflow files sit beside backend/ and are checked by n8nWorkflows.test
mkdir -p /root/n8n && rsync -a --delete "$SRC/../n8n/" /root/n8n/
cp "$SRC/.env.example" "$WORK/.env.example" 2>/dev/null || true
cd "$WORK"
if [ ! -x node_modules/.bin/tsc ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  if [ -f package-lock.json ]; then npm ci --include=dev --no-audit --no-fund; else npm install --include=dev --no-audit --no-fund; fi
fi

echo "== 4/6 start PostgreSQL and create $DB"
service postgresql start
sleep 3
su postgres -c "psql -v ON_ERROR_STOP=1 -c \"ALTER USER postgres PASSWORD '$PGPASS'\""
if ! su postgres -c "psql -tAc \"SELECT 1 FROM pg_database WHERE datname='$DB'\"" | grep -q 1; then
  su postgres -c "createdb $DB"
fi
URL="postgresql://postgres:$PGPASS@localhost:5432/$DB"
export DATABASE_URL="$URL" TEST_DATABASE_URL="$URL"

echo "== 5/6 prisma generate + migrate deploy"
npx prisma generate
npx prisma migrate deploy

echo "== 6/6 tests"
set +e
npm test
UNIT=$?
npm run test:integration
INTEG=$?
set -e
service postgresql stop
echo "unit/eval exit=$UNIT  integration exit=$INTEG"
[ "$UNIT" -eq 0 ] && [ "$INTEG" -eq 0 ]
