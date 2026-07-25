#!/usr/bin/env bash
# Configure the GitHub Actions secrets that .github/workflows/deploy.yml needs.
#
# Run it YOURSELF:   ! bash deploy/setup-github-secrets.sh
#
# Each token is read via a HIDDEN prompt (read -s) in your own shell and piped
# straight into `gh secret set` — the values are never printed, never stored in
# the repo or your shell history, and never seen by the assistant.
#
# Secrets set:
#   FLY_API_TOKEN                                  -> services -> Fly.io
#   VERCEL_TOKEN, VERCEL_ORG_ID, VERCEL_PROJECT_ID -> web -> Vercel
set -euo pipefail

REPO="pickjonathan/war-room"

# --- GitHub auth (must be pickjonathan) --------------------------------------
gh auth switch --user pickjonathan >/dev/null 2>&1 || true
who="$(gh api user -q .login 2>/dev/null || echo '?')"
echo "GitHub user: $who    repo: $REPO"
if [ "$who" != "pickjonathan" ]; then
  echo "  Not authenticated as pickjonathan. Run: gh auth login  (then re-run this script)"
  exit 1
fi

# read a hidden value and set it as a repo secret; blank input skips it
set_secret() {
  local name="$1" prompt="$2" val=""
  printf '%s: ' "$prompt"
  read -r -s val || true
  echo
  if [ -z "$val" ]; then
    echo "  (blank — skipped $name)"
    return 0
  fi
  printf '%s' "$val" | gh secret set "$name" --repo "$REPO"
  echo "  ✓ set $name"
}

echo
echo "== Fly.io =="
echo "  Token: https://fly.io/user/personal_access_tokens  (or: fly tokens create deploy)"
set_secret FLY_API_TOKEN "Paste FLY_API_TOKEN (FlyV1 fm2_...)"

echo
echo "== Vercel =="
echo "  Token: https://vercel.com/account/tokens"
set_secret VERCEL_TOKEN "Paste VERCEL_TOKEN"

# org/project IDs: prefer a linked project (.vercel/project.json from `vercel link`),
# otherwise prompt. These aren't secret, but the workflow reads them from secrets.
if [ -f .vercel/project.json ]; then
  echo "  Found .vercel/project.json — reading org/project IDs from the linked project."
  org="$(python3 -c "import json;print(json.load(open('.vercel/project.json'))['orgId'])")"
  proj="$(python3 -c "import json;print(json.load(open('.vercel/project.json'))['projectId'])")"
  printf '%s' "$org"  | gh secret set VERCEL_ORG_ID     --repo "$REPO"; echo "  ✓ set VERCEL_ORG_ID"
  printf '%s' "$proj" | gh secret set VERCEL_PROJECT_ID --repo "$REPO"; echo "  ✓ set VERCEL_PROJECT_ID"
else
  echo "  No .vercel/project.json (run 'vercel link' to auto-fill, or paste the IDs now)."
  echo "  Find them: Vercel → Project → Settings → General (Project ID) / Team Settings (Team ID)."
  set_secret VERCEL_ORG_ID     "Paste VERCEL_ORG_ID (team/org id, blank to skip)"
  set_secret VERCEL_PROJECT_ID "Paste VERCEL_PROJECT_ID (blank to skip)"
fi

echo
echo "== Result =="
gh secret list --repo "$REPO"
echo
echo "Done. Push to main (or run the workflow manually) to deploy:"
echo "  gh workflow run deploy.yml --repo $REPO"
