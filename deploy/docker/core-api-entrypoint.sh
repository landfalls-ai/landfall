#!/bin/sh
# core-api container entrypoint (038): applies pending Prisma migrations
# before the app starts, so a deploy no longer needs a manual
# `prisma migrate deploy` over an SSM tunnel. `migrate deploy` is safe to run
# on every boot — it's a no-op when the schema is already current, and takes an
# advisory lock so a second instance booting concurrently just waits rather
# than racing (relevant once this environment ever runs >1 replica).
set -e

# Migrations and the application deliberately connect as DIFFERENT roles (0022).
#
# DDL needs an owner/superuser; the running application must NOT have one, because a
# superuser carries rolbypassrls and Postgres then exempts it from Row-Level Security
# entirely — which is how every tenant_isolation policy in this schema came to be inert
# on dev while looking correctly configured.
#
# MIGRATION_DATABASE_URL is the privileged role, used for this one command and never
# exported into the app's environment. It falls back to DATABASE_URL so an environment
# that has not been split yet keeps working exactly as before.
echo "Applying pending database migrations..."
DATABASE_URL="${MIGRATION_DATABASE_URL:-$DATABASE_URL}" \
  pnpm exec prisma migrate deploy --schema ./prisma/schema.prisma

# Drop the privileged URL before handing control to the application. It arrives via the
# shared .env that every container reads, so without this the node process would carry a
# superuser connection string in its own environment for its whole lifetime — and anything
# able to read that environment could reconnect as a role that bypasses RLS, which is the
# exact boundary the two-role split exists to draw. `exec` replaces this shell, so the
# variable is gone from the process that actually serves traffic.
unset MIGRATION_DATABASE_URL

echo "Starting core-api..."
exec node main.js
