#!/usr/bin/env bash
# Link the Vercel project for the web app and wire up the CI + build env.
#
#   ! bash deploy/vercel-setup.sh
#
# Does the interactive `vercel login` + `vercel link` (root = repo root, so Nx
# sees the whole workspace), then:
#   - pushes VERCEL_ORG_ID / VERCEL_PROJECT_ID into GitHub Actions secrets
#     (read from .vercel/project.json — these aren't tokens)
#   - sets VITE_API_BASE / VITE_WS_BASE on the Vercel project (production)
#
# VERCEL_TOKEN (the actual credential) is NOT set here — add it via
# deploy/setup-github-secrets.sh. This script never handles a token.
set -euo pipefail

REPO="pickjonathan/war-room"
API_BASE="${API_BASE:-https://landfall-core-api.fly.dev}"   # core-api serves REST + the Socket.IO /realtime namespace
WS_BASE="${WS_BASE:-$API_BASE}"

# --- vercel CLI + auth --------------------------------------------------------
VC="$(command -v vercel || true)"
if [ -z "$VC" ]; then echo "Installing vercel CLI..."; npm i -g vercel@latest; VC="$(command -v vercel)"; fi
"$VC" whoami >/dev/null 2>&1 || "$VC" login
echo "Vercel user: $("$VC" whoami 2>/dev/null)"

# --- link the project (interactive: pick scope + project, or create) ----------
echo "== Linking project (choose your scope; accept repo root) =="
"$VC" link

if [ ! -f .vercel/project.json ]; then
  echo "No .vercel/project.json — link did not complete."; exit 1
fi
ORG="$(python3 -c "import json;print(json.load(open('.vercel/project.json'))['orgId'])")"
PROJ="$(python3 -c "import json;print(json.load(open('.vercel/project.json'))['projectId'])")"

# --- push org/project ids to GitHub Actions secrets (pickjonathan) ------------
gh auth switch --user pickjonathan >/dev/null 2>&1 || true
printf '%s' "$ORG"  | gh secret set VERCEL_ORG_ID     --repo "$REPO"
printf '%s' "$PROJ" | gh secret set VERCEL_PROJECT_ID --repo "$REPO"
echo "  ✓ VERCEL_ORG_ID / VERCEL_PROJECT_ID -> GitHub Actions secrets"

# --- set build-time env vars on the Vercel project (production) ---------------
set_env() {  # $1=key $2=value
  "$VC" env rm "$1" production -y >/dev/null 2>&1 || true
  printf '%s' "$2" | "$VC" env add "$1" production >/dev/null 2>&1
  echo "  ✓ $1=$2 (Vercel production)"
}
set_env VITE_API_BASE "$API_BASE"
set_env VITE_WS_BASE  "$WS_BASE"

echo
echo "== Done =="
echo "Remaining: set VERCEL_TOKEN for CI  ->  bash deploy/setup-github-secrets.sh"
echo "Then deploy: push to main (GitHub Actions) or run:  vercel deploy --prod"
