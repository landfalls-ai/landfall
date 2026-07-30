#!/bin/sh
# core-api container entrypoint (038): applies pending Prisma migrations
# against DATABASE_URL before the app starts, so a deploy no longer needs a
# manual `prisma migrate deploy` over an SSM tunnel. `migrate deploy` is safe
# to run on every boot — it's a no-op when the schema is already current, and
# takes an advisory lock so a second instance booting concurrently just waits
# rather than racing (relevant once this environment ever runs >1 replica).
set -e

echo "Applying pending database migrations..."
pnpm exec prisma migrate deploy --schema ./prisma/schema.prisma

echo "Starting core-api..."
exec node main.js
