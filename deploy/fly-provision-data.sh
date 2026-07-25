#!/usr/bin/env bash
# Provision Landfall's backing services on Fly.io and wire their connection
# strings onto the app services. Run AFTER deploy/fly-apps-create.sh.
#
#   ! bash deploy/fly-provision-data.sh
#
# Creates (idempotent where possible):
#   landfall-db        Fly Postgres (pgvector) — attached to the app + keycloak + openfga apps
#   landfall-redis     Upstash Redis (via Fly)
#   landfall-nats      NATS + JetStream (private 6PN app)
#   landfall-openfga   OpenFGA, Postgres-backed (private 6PN app)
#   landfall-keycloak  Keycloak 26, Postgres-backed (public app)
#
# Connection strings are set with `fly postgres attach` / `fly secrets import`;
# no secret is ever printed to the terminal or seen by the assistant. Generated
# passwords are written to gitignored files (deploy/.secrets/) so you can retrieve them.
#
# ⚠️  This creates BILLABLE Fly resources (a Postgres cluster, an Upstash Redis,
#     and 3 always-on machines). It prompts once before doing so.
set -euo pipefail

REGION="${FLY_REGION:-iad}"
ORG="${FLY_ORG:-personal}"
DB="landfall-db"
REDIS="landfall-redis"
APP_SVCS=(landfall-core-api landfall-gateway landfall-billing landfall-sandbox-worker)
SECRETS_DIR="deploy/.secrets"

FLY="$(command -v fly || command -v flyctl || true)"
[ -n "$FLY" ] || { echo "fly CLI not found. brew install flyctl && fly auth login"; exit 1; }
"$FLY" auth whoami >/dev/null 2>&1 || { echo "Run: fly auth login"; exit 1; }
echo "Fly user: $("$FLY" auth whoami 2>/dev/null)   region: $REGION   org: $ORG"

mkdir -p "$SECRETS_DIR"

echo
echo "⚠️  This provisions BILLABLE Fly resources (Postgres + Redis + 3 machines)."
printf "Continue? [y/N] "; read -r ok; [ "$ok" = "y" ] || { echo "Aborted."; exit 0; }

has_app() { "$FLY" apps list 2>/dev/null | grep -qw "$1"; }
set_secrets() { "$FLY" secrets import --app "$1"; }  # reads KEY=VALUE from stdin

# --- 1. Postgres (pgvector) ---------------------------------------------------
echo
echo "== Postgres ($DB) =="
if has_app "$DB"; then
  echo "  = $DB exists"
else
  "$FLY" postgres create --name "$DB" --region "$REGION" --org "$ORG" \
    --initial-cluster-size 1 --vm-size shared-cpu-1x --volume-size 3
fi

# Attach to every app that needs a database. Attach is a no-op-ish if the secret
# already exists (it errors; we swallow that). core-api/gateway/billing get
# DATABASE_URL; openfga/keycloak get purpose-named vars their images expect.
attach() {  # $1=app  $2=optional var name  $3=optional file to save the postgres:// URI
  echo "  attaching $DB -> $1 ${2:+(as $2)}"
  local out; out="$("$FLY" postgres attach "$DB" --app "$1" ${2:+--variable-name "$2"} --yes 2>&1 || true)"
  if [ -n "${3:-}" ]; then
    local url; url="$(printf '%s\n' "$out" | grep -oE 'postgres://[^ ]+' | head -1)"
    if [ -n "$url" ]; then printf '%s' "$url" > "$3"; chmod 600 "$3"; echo "    saved connection string -> $3 (for deploy/db-migrate.sh)"; fi
  fi
  printf '%s\n' "$out" | grep -qiE 'attached|added' || echo "    (already attached or attach skipped)"
}
# core-api's URL is saved so db-migrate.sh can run migrations through a tunnel.
attach landfall-core-api "" "$SECRETS_DIR/database-url"
attach landfall-gateway
attach landfall-billing
attach landfall-openfga  OPENFGA_DATASTORE_URI
attach landfall-keycloak KC_DB_URL_RAW

echo "  NOTE: enable pgvector once (the app schema needs it):"
echo "    $FLY postgres connect -a $DB   then:  CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS citext; \\q"

# --- 2. Redis (Upstash) -------------------------------------------------------
echo
echo "== Redis ($REDIS) =="
if ! "$FLY" redis list 2>/dev/null | grep -qw "$REDIS"; then
  "$FLY" redis create --name "$REDIS" --region "$REGION" --org "$ORG" --no-replicas --disable-eviction >/dev/null 2>&1 || \
  "$FLY" redis create --name "$REDIS" --region "$REGION" --org "$ORG" || true
fi
# Grab the private URL (never echoed) and set it on the app services.
RURL="$("$FLY" redis status "$REDIS" 2>/dev/null | grep -oE 'redis://[^ ]+' | head -1 || true)"
if [ -n "$RURL" ]; then
  for a in "${APP_SVCS[@]}"; do printf 'REDIS_URL=%s\n' "$RURL" | set_secrets "$a"; echo "  ✓ REDIS_URL -> $a"; done
else
  echo "  ⚠️  Could not auto-read the Redis URL. Get it with:  $FLY redis status $REDIS"
  echo "     then set it:  echo 'REDIS_URL=<url>' | $FLY secrets import --app landfall-core-api  (repeat per app)"
fi

# --- 3. NATS (private) --------------------------------------------------------
echo
echo "== NATS ($DB) =="
"$FLY" volumes create nats_data --app landfall-nats --region "$REGION" --size 1 --yes >/dev/null 2>&1 \
  || echo "  (nats_data volume exists or creation skipped)"
"$FLY" deploy -c deploy/fly/nats.toml --region "$REGION"
for a in "${APP_SVCS[@]}"; do
  printf 'NATS_URL=nats://landfall-nats.internal:4222\n' | set_secrets "$a"; echo "  ✓ NATS_URL -> $a"
done

# --- 4. OpenFGA (private, postgres-backed) ------------------------------------
echo
echo "== OpenFGA =="
"$FLY" deploy -c deploy/fly/openfga.toml --region "$REGION"
printf 'OPENFGA_API_URL=http://landfall-openfga.internal:8080\n' | set_secrets landfall-core-api
printf 'OPENFGA_API_URL=http://landfall-openfga.internal:8080\n' | set_secrets landfall-gateway
echo "  ✓ OPENFGA_API_URL -> core-api, gateway"

# --- 5. Keycloak (public, postgres-backed) ------------------------------------
echo
echo "== Keycloak =="
KC_HOST="landfall-keycloak.fly.dev"
KC_ADMIN_PW_FILE="$SECRETS_DIR/keycloak-admin-password"
if [ ! -f "$KC_ADMIN_PW_FILE" ]; then openssl rand -hex 16 > "$KC_ADMIN_PW_FILE"; chmod 600 "$KC_ADMIN_PW_FILE"; fi
{
  printf 'KC_HOSTNAME=https://%s\n' "$KC_HOST"
  printf 'KC_BOOTSTRAP_ADMIN_USERNAME=admin\n'
  printf 'KC_BOOTSTRAP_ADMIN_PASSWORD=%s\n' "$(cat "$KC_ADMIN_PW_FILE")"
} | set_secrets landfall-keycloak
echo "  admin password saved to $KC_ADMIN_PW_FILE (gitignored — keep it safe)"
"$FLY" deploy -c deploy/fly/keycloak.toml --dockerfile deploy/docker/keycloak.Dockerfile .
for a in "${APP_SVCS[@]}"; do
  printf 'KEYCLOAK_URL=https://%s\n' "$KC_HOST" | set_secrets "$a"; echo "  ✓ KEYCLOAK_URL -> $a"
done

echo
echo "== Done =="
echo "Connection secrets (DATABASE_URL, REDIS_URL, NATS_URL, OPENFGA_API_URL, KEYCLOAK_URL) are set."
echo "Still needed in deploy/.env.deploy (then: bash deploy/fly-apps-create.sh to import):"
echo "  AUTH_SESSION_SECRET, KEYCLOAK_REALM/CLIENT_ID/CLIENT_SECRET, SMTP_*, STRIPE_*, PUBLIC_BASE_URL, WEB_BASE_URL, flags."
echo "Enable pgvector (step 1 note) and run: cd libs/persistence && pnpm exec prisma migrate deploy"
