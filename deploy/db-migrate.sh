#!/usr/bin/env bash
# Enable pgvector/citext and apply Prisma migrations to the Fly Postgres.
#
#   ! bash deploy/db-migrate.sh
#
# The runtime images don't carry migrations, so this runs `prisma migrate deploy`
# from the local repo against the production DB through a `fly proxy` tunnel.
# Migration 0007 does CREATE EXTENSION vector, which needs a superuser — so the
# extensions are pre-created via `fly postgres connect` (superuser) first; the
# migration's IF NOT EXISTS then becomes a harmless no-op for the app user.
#
# Needs deploy/.secrets/database-url (written by deploy/fly-provision-data.sh).
# No credential is ever printed.
set -euo pipefail

DB="landfall-db"
URL_FILE="deploy/.secrets/database-url"
LOCAL_PORT="${LOCAL_PORT:-15432}"

FLY="$(command -v fly || command -v flyctl || true)"
[ -n "$FLY" ] || { echo "fly CLI not found. brew install flyctl && fly auth login"; exit 1; }
"$FLY" auth whoami >/dev/null 2>&1 || { echo "Run: fly auth login"; exit 1; }

if [ ! -f "$URL_FILE" ]; then
  echo "Missing $URL_FILE — run deploy/fly-provision-data.sh first (it saves the core-api DB URL),"
  echo "or write the core-api DATABASE_URL (postgres://user:pass@host:5432/db) into that file yourself."
  exit 1
fi
APP_URL="$(cat "$URL_FILE")"

# parse user:pass, host, db from the saved libpq URI
rest="${APP_URL#*://}"; creds="${rest%%@*}"; hostpath="${rest#*@}"
dbpart="${hostpath#*/}"; DBNAME="${dbpart%%\?*}"
[ -n "$DBNAME" ] || { echo "Could not parse DB name from $URL_FILE"; exit 1; }

# --- 1. pre-create extensions as superuser -----------------------------------
echo "== Enabling vector + citext on '$DBNAME' (superuser) =="
if printf 'CREATE EXTENSION IF NOT EXISTS vector;\nCREATE EXTENSION IF NOT EXISTS citext;\n' \
     | "$FLY" postgres connect -a "$DB" -d "$DBNAME" >/dev/null 2>&1; then
  echo "  ✓ extensions enabled"
else
  echo "  ⚠️  Could not auto-enable. Run this once, then re-run:"
  echo "     $FLY postgres connect -a $DB -d $DBNAME"
  echo "     CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS citext; \\q"
fi

# --- 2. tunnel + migrate ------------------------------------------------------
echo "== Tunnel 127.0.0.1:$LOCAL_PORT -> $DB =="
"$FLY" proxy "$LOCAL_PORT:5432" -a "$DB" >/dev/null 2>&1 &
PROXY_PID=$!
trap 'kill "$PROXY_PID" 2>/dev/null || true' EXIT
# wait for the tunnel to accept connections
ready=""
for _ in $(seq 1 30); do
  if (exec 3<>"/dev/tcp/127.0.0.1/$LOCAL_PORT") 2>/dev/null; then exec 3>&- 3<&-; ready=1; break; fi
  sleep 1
done
[ -n "$ready" ] || { echo "  tunnel didn't come up on $LOCAL_PORT"; exit 1; }

LOCAL_URL="postgresql://${creds}@127.0.0.1:${LOCAL_PORT}/${DBNAME}?sslmode=disable"
echo "== prisma migrate deploy =="
( cd libs/persistence && DATABASE_URL="$LOCAL_URL" pnpm exec prisma migrate deploy )
echo "✓ Migrations applied to $DBNAME."
