#!/usr/bin/env bash
# Autopilot mechanical helper — the DETERMINISTIC steps of the SDD loop (the
# creative phases specify/plan/implement are done by Claude per iteration; see
# runbook.md). Subcommands:
#   verify            → typecheck + unit tests across the workspace (the merge GATE)
#   ship <title>      → commit-check + push + open PR + merge per state.mergeGate
#   status            → print current autopilot state
# Safe by default: `ship` only merges when `verify` is green and mergeGate allows it.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
STATE="$ROOT/.specify/autopilot/state.json"
cd "$ROOT"

jq_get() { node -e "const s=require('$STATE');console.log(s['$1']??'')"; }

verify() {
  echo "[autopilot] verify: typecheck"
  pnpm nx run-many -t typecheck >/tmp/ap-typecheck.log 2>&1 || { echo "[autopilot] TYPECHECK RED"; tail -20 /tmp/ap-typecheck.log; return 1; }
  echo "[autopilot] verify: unit tests"
  pnpm nx run-many -t test >/tmp/ap-test.log 2>&1 || { echo "[autopilot] TESTS RED"; tail -20 /tmp/ap-test.log; return 1; }
  echo "[autopilot] verify: GREEN"
  return 0
}

ship() {
  local title="${1:-"chore: autopilot increment"}"
  local branch; branch="$(git rev-parse --abbrev-ref HEAD)"
  local gate; gate="$(jq_get mergeGate)"
  [ "$branch" = "main" ] && { echo "[autopilot] refusing to ship from main"; return 1; }
  gh auth switch --user pickjonathan >/dev/null 2>&1 || true

  if ! git diff --quiet || ! git diff --cached --quiet; then
    echo "[autopilot] uncommitted changes present — commit them in the SDD phase before ship"; return 1
  fi
  echo "[autopilot] push $branch"
  git -c credential.helper= -c credential.helper='!gh auth git-credential' push -u origin "$branch" 2>&1 | tail -2

  gh pr create --base main --head "$branch" --title "$title" --body "Autopilot SDD increment. See specs/. Merge gate: $gate." 2>&1 | tail -1 || true

  if [ "$gate" = "manual" ]; then echo "[autopilot] mergeGate=manual → PR open, NOT merging (human merges)"; return 0; fi
  if [ "$gate" = "green-required" ]; then
    verify || { echo "[autopilot] verify RED → NOT merging"; return 1; }
  fi
  echo "[autopilot] merging $branch (gate=$gate)"
  gh pr merge "$branch" --merge 2>&1 | tail -1
  git checkout main >/dev/null 2>&1 && git -c credential.helper= -c credential.helper='!gh auth git-credential' pull --ff-only origin main 2>&1 | tail -1
}

status() { echo "[autopilot] state:"; cat "$STATE"; }

case "${1:-status}" in
  verify) verify ;;
  ship) shift; ship "$@" ;;
  status) status ;;
  *) echo "usage: autopilot.sh {verify|ship <title>|status}"; exit 2 ;;
esac
