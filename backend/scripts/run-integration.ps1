# Runs the database integration tests against a THROWAWAY local PostgreSQL database.
# Usage (from backend/):  .\scripts\run-integration.ps1
# It asks for the postgres password (typed in this terminal), creates the test database if missing, applies all
# migrations, then runs the integration tests. Pass -Url to use a different server instead.
# Safety: refuses any database whose name does not contain "test", because the tests create and delete rows.
param(
  [string]$Url = '',
  [string]$Db = 'hiremap_test',
  [string]$PgUser = 'postgres',
  [string]$PgHost = 'localhost',
  [string]$Psql = 'C:\Program Files\PostgreSQL\16\bin\psql.exe'
)

$ErrorActionPreference = 'Stop'

if (-not $Url) {
  if ($Db -notmatch 'test') { throw "Refusing to run: database name '$Db' does not contain 'test'." }
  $secure = Read-Host "Password for PostgreSQL user '$PgUser'" -AsSecureString
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
  $env:PGPASSWORD = $plain
  $exists = & $Psql -U $PgUser -h $PgHost -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$Db'"
  if ($LASTEXITCODE) { throw 'Could not connect to PostgreSQL. Check the password and that the service is running.' }
  if (-not $exists) {
    & $Psql -U $PgUser -h $PgHost -d postgres -c "CREATE DATABASE $Db"
    if ($LASTEXITCODE) { throw 'CREATE DATABASE failed' }
    Write-Host "Created database $Db"
  }
  $Url = "postgresql://${PgUser}:$([uri]::EscapeDataString($plain))@${PgHost}:5432/$Db"
}

$dbName = ($Url -split '\?')[0].Split('/')[-1]
if ($dbName -notmatch 'test') { throw "Refusing to run: database name '$dbName' does not contain 'test'." }

$env:TEST_DATABASE_URL = $Url
$env:DATABASE_URL = $Url   # prisma CLI reads this; only this process, and only the test database

npx prisma generate;        if ($LASTEXITCODE) { throw 'prisma generate failed' }
npx prisma migrate deploy;  if ($LASTEXITCODE) { throw 'prisma migrate deploy failed' }
npm run test:integration;   if ($LASTEXITCODE) { throw 'integration tests failed' }
Write-Host 'Integration tests passed.'
