# Runs the integration tests against a THROWAWAY PostgreSQL server that this script creates and stops.
# It does not use or change your installed PostgreSQL service or its password: it makes its own data folder under
# %LOCALAPPDATA%\hiremap-pgtest, listens on localhost:5433 only, and uses trust auth because it holds only test data.
# Usage (from backend/):  .\scripts\run-integration-local.ps1
param(
  [string]$Bin = 'C:\Program Files\PostgreSQL\16\bin',
  [int]$Port = 5433,
  [string]$Db = 'hiremap_test'
)

$ErrorActionPreference = 'Stop'
if ($Db -notmatch 'test') { throw "Refusing to run: database name '$Db' does not contain 'test'." }

$data = Join-Path $env:LOCALAPPDATA 'hiremap-pgtest'
$log = Join-Path $env:LOCALAPPDATA 'hiremap-pgtest.log'
$started = $false

try {
  if (-not (Test-Path (Join-Path $data 'PG_VERSION'))) {
    & "$Bin\initdb.exe" -D $data -U postgres -A trust -E UTF8 --locale=C
    if ($LASTEXITCODE) { throw 'initdb failed' }
  }
  & "$Bin\pg_ctl.exe" start -D $data -l $log -w -o "-p $Port -c listen_addresses=localhost"
  if ($LASTEXITCODE) { throw "pg_ctl start failed (see $log)" }
  $started = $true

  $exists = & "$Bin\psql.exe" -U postgres -h localhost -p $Port -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$Db'"
  if (-not $exists) {
    & "$Bin\psql.exe" -U postgres -h localhost -p $Port -d postgres -c "CREATE DATABASE $Db"
    if ($LASTEXITCODE) { throw 'CREATE DATABASE failed' }
  }

  $url = "postgresql://postgres@localhost:${Port}/$Db"
  $env:TEST_DATABASE_URL = $url
  $env:DATABASE_URL = $url   # this process only, and only the throwaway server

  npx prisma generate;        if ($LASTEXITCODE) { throw 'prisma generate failed' }
  npx prisma migrate deploy;  if ($LASTEXITCODE) { throw 'prisma migrate deploy failed' }
  npm run test:integration;   if ($LASTEXITCODE) { throw 'integration tests failed' }
  Write-Host 'Integration tests passed.'
}
finally {
  if ($started) { & "$Bin\pg_ctl.exe" stop -D $data -m fast | Out-Null; Write-Host 'Throwaway PostgreSQL stopped.' }
}
