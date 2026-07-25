#!/usr/bin/env bash
# Create the four Fly.io apps and load their runtime secrets.
#
# Run it YOURSELF:   ! bash deploy/fly-apps-create.sh
#
# Secrets are read from deploy/.env.deploy (gitignored — copy the committed
# template deploy/env.deploy.example and fill in real values). Values are piped
# into `fly secrets import` and are never printed, logged, committed, or seen by
# the assistant. Safe to re-run: app creation is idempotent, and importing the
# same values is a no-op.
#
# Order matters: create apps -> import secrets -> deploy (deploy is done by
# .github/workflows/deploy.yml, or manually with the commands printed at the end).
set -euo pipefail

APPS=(landfall-core-api landfall-gateway landfall-billing landfall-sandbox-worker)
ENV_FILE="deploy/.env.deploy"

# --- fly CLI present + authenticated -----------------------------------------
FLY="$(command -v fly || command -v flyctl || true)"
if [ -z "$FLY" ]; then
  echo "fly CLI not found. Install it first:  brew install flyctl   (then: fly auth login)"
  exit 1
fi
if ! "$FLY" auth whoami >/dev/null 2>&1; then
  echo "Not logged in to Fly. Run:  fly auth login   (then re-run this script)"
  exit 1
fi
echo "Fly user: $("$FLY" auth whoami 2>/dev/null)"

# --- 1. create the apps (idempotent) -----------------------------------------
echo
echo "== Apps =="
existing="$("$FLY" apps list 2>/dev/null || true)"
for app in "${APPS[@]}"; do
  if printf '%s\n' "$existing" | grep -qw "$app"; then
    echo "  = $app already exists"
  else
    "$FLY" apps create "$app"
    echo "  ✓ created $app"
  fi
done

# --- 2. import secrets from deploy/.env.deploy -------------------------------
echo
echo "== Secrets =="
if [ ! -f "$ENV_FILE" ]; then
  echo "  No $ENV_FILE yet. Create it from the template, fill in real values, then re-run:"
  echo "    cp deploy/env.deploy.example $ENV_FILE"
  echo "  (Apps were created; skipping secrets for now.)"
  exit 0
fi

# The whole env file is imported into every app: unused keys are harmless, and
# this guarantees no service crashes on a missing config value at boot.
# `fly secrets import` reads KEY=VALUE lines from stdin; strip comments/blanks.
for app in "${APPS[@]}"; do
  grep -vE '^\s*#|^\s*$' "$ENV_FILE" | "$FLY" secrets import --app "$app"
  echo "  ✓ imported secrets into $app"
done

# --- 3. next: deploy ----------------------------------------------------------
echo
echo "== Done. Deploy (or push to main and let GitHub Actions do it): =="
for app in "${APPS[@]}"; do
  svc="${app#landfall-}"
  echo "  $FLY deploy --config deploy/fly/$svc.toml --dockerfile deploy/docker/$svc.Dockerfile ."
done
