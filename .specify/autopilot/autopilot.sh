#!/usr/bin/env bash
# Autopilot mechanical helper — the DETERMINISTIC steps of the SDD loop (the
# creative phases specify/plan/implement are done by Claude per iteration; see
# runbook.md). Subcommands:
#   verify            → typecheck + unit tests + headless web e2e (the merge GATE)
#   verify-full       → everything in `verify` PLUS the Testcontainers integration
#                       suite (needs Docker; ~7 min, too slow for the per-iteration gate)
#   ship <title>      → commit-check + push + open PR + merge per state.mergeGate
#   status            → print current autopilot state
# Safe by default: `ship` only merges when `verify` is green and mergeGate allows it.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
STATE="$ROOT/.specify/autopilot/state.json"
cd "$ROOT"

# gh lives in homebrew; node lives under nvm. Neither is on PATH under launchd's
# minimal environment, so resolve both explicitly.
case ":$PATH:" in *":/opt/homebrew/bin:"*) ;; *) export PATH="/opt/homebrew/bin:$PATH" ;; esac
if ! command -v node >/dev/null 2>&1; then
  for c in "$HOME/.nvm/versions/node"/v*/bin; do
    [ -x "$c/node" ] && { export PATH="$c:$PATH"; break; }
  done
fi

# Reads a key from state.json. Exits NON-ZERO if it cannot read state, so callers
# can fail closed — a gate that silently reads "" would wave everything through.
jq_get() {
  command -v node >/dev/null 2>&1 || return 1
  node -e "const s=require('$STATE');console.log(s['$1']??'')" 2>/dev/null
}

verify() {
  echo "[autopilot] verify: typecheck"
  pnpm nx run-many -t typecheck >/tmp/ap-typecheck.log 2>&1 || { echo "[autopilot] TYPECHECK RED"; tail -20 /tmp/ap-typecheck.log; return 1; }
  echo "[autopilot] verify: unit tests"
  pnpm nx run-many -t test >/tmp/ap-test.log 2>&1 || { echo "[autopilot] TESTS RED"; tail -20 /tmp/ap-test.log; return 1; }

  # Headless browser smoke. Before this existed the web app was validated by
  # typecheck alone, so the loop could not tell a rendering app from a blank
  # page — every UI change it produced was unverifiable and landed on a human.
  # Fast (~seconds after the build) and needs no backend.
  echo "[autopilot] verify: web e2e (headless chromium)"
  pnpm nx run web:test:e2e >/tmp/ap-e2e.log 2>&1 || { echo "[autopilot] WEB E2E RED"; tail -30 /tmp/ap-e2e.log; return 1; }

  echo "[autopilot] verify: GREEN"
  return 0
}

# verify_full — everything `verify` runs PLUS the Testcontainers integration
# suite. Kept separate because it needs Docker and takes ~7 minutes, which is too
# slow for the per-iteration gate.
#
# UPDATED 2026-08-07 (supersedes the 2026-08-05 note this used to say): CI does
# NOT run `integration` automatically AT ALL any more, on any PR, any push to
# `dev`, any push to `main`, or a `dev`→`main` promotion — PRs #364/#365 made it
# `workflow_dispatch`-only on both branches. (History: 2026-08-05 gated it three
# times the same day — dev-TAG-gating, then destination-is-main, then push-to-
# dev — before landing on "every dev push" as the answer; that answer is the
# one now reversed.) That makes THIS the ONLY integration signal that exists
# anywhere, pre- or post-merge — not just a pre-merge convenience. A regression
# only `integration` would catch now ships to the live dev environment and
# stays undetected indefinitely unless someone runs this locally or triggers
# `workflow_dispatch` by hand. Use this before pushing anything that touches a
# request path — there is no CI safety net behind it any more.
verify_full() {
  verify || return 1
  echo "[autopilot] verify: integration (Testcontainers — needs Docker)"
  if ! docker info >/dev/null 2>&1; then
    echo "[autopilot] Docker is not reachable — start Docker Desktop and retry"; return 1
  fi
  pnpm nx run core-api:test:integration >/tmp/ap-integration.log 2>&1 \
    || { echo "[autopilot] INTEGRATION RED"; tail -40 /tmp/ap-integration.log; return 1; }
  echo "[autopilot] verify-full: GREEN"
  return 0
}

ship() {
  local title="${1:-"chore: autopilot increment"}"
  local branch; branch="$(git rev-parse --abbrev-ref HEAD)"
  local gate; gate="$(jq_get mergeGate)"
  # git-flow migration (2026-08-05): dev is a real branch now too, not just main — neither is a
  # feature branch you can ship FROM, only ship INTO (via the PR base below).
  { [ "$branch" = "main" ] || [ "$branch" = "dev" ]; } && { echo "[autopilot] refusing to ship from $branch"; return 1; }
  gh auth switch --user pickjonathan >/dev/null 2>&1 || true

  if ! git diff --quiet || ! git diff --cached --quiet; then
    echo "[autopilot] uncommitted changes present — commit them in the SDD phase before ship"; return 1
  fi
  echo "[autopilot] push $branch"
  git -c credential.helper= -c credential.helper='!gh auth git-credential' push -u origin "$branch" 2>&1 | tail -2

  # --base dev, not main (2026-08-05 git-flow migration): dev is the integration branch now;
  # merging into it auto-deploys via deploy-aws-dev.yml's branch-push trigger. Promoting dev to
  # main is a separate, manual, human-initiated action — this script doesn't do that.
  gh pr create --base dev --head "$branch" --title "$title" --body "Autopilot SDD increment. See specs/. Merge gate: $gate." 2>&1 | tail -1 || true

  if [ "$gate" = "manual" ]; then echo "[autopilot] mergeGate=manual → PR open, NOT merging (human merges)"; return 0; fi
  if [ "$gate" = "green-required" ]; then
    verify || { echo "[autopilot] verify RED → NOT merging"; return 1; }
  fi
  echo "[autopilot] merging $branch (gate=$gate)"
  gh pr merge "$branch" --merge 2>&1 | tail -1
  git checkout dev >/dev/null 2>&1 && git -c credential.helper= -c credential.helper='!gh auth git-credential' pull --ff-only origin dev 2>&1 | tail -1
}

status() { echo "[autopilot] state:"; cat "$STATE"; }

# merge_ready — STAGE 5 of the delivery pipeline.
#
# Deliberately separate from `ship`: the agent that writes the code opens the PR
# and stops. Merging is decided here, against evidence the author cannot forge —
# CI's own verdict plus an independent reviewer's label.
#
# Three conditions, all required:
#   1. every CI check has concluded and passed  (authoritative; local verify is
#      only a pre-flight and does not run the Testcontainers integration suite)
#   2. the PR carries `review:passed`           (from the cold stage-4 reviewer)
#   3. it does NOT carry `review:changes-requested`
#
# Merges with --admin because this repo has no branch protection (private repo on
# the free plan returns 403 for the protection API). That means NOTHING on the
# GitHub side enforces these gates — the checks below are the only thing standing
# between a red PR and its target branch (normally `dev`; a `dev`→`main` release
# promotion is a manual PR a human opens, not something this script creates, but
# if one happens to be open and review:passed it would be merged the same way).
# Do not weaken them.
merge_ready() {
  local gate reviewreq
  # Fail CLOSED: if state.json is unreadable we cannot know the merge policy, so
  # we must not merge. Silently defaulting would turn a broken toolchain into an
  # unguarded merge.
  gate="$(jq_get mergeGate)" || { echo "[autopilot] cannot read state.json → refusing to merge"; return 1; }
  reviewreq="$(jq_get reviewRequired)" || { echo "[autopilot] cannot read state.json → refusing to merge"; return 1; }

  if [ "$gate" = "manual" ]; then
    echo "[autopilot] mergeGate=manual → not merging anything"; return 0
  fi
  # Anything other than an explicit "false" means review is required.
  [ "$reviewreq" = "false" ] || reviewreq="true"

  local prs; prs="$(gh pr list --state open --json number,labels,isDraft \
    --jq '.[] | select(.isDraft == false)
             | select([.labels[].name] | index("review:passed"))
             | select([.labels[].name] | index("review:changes-requested") | not)
             | .number')"

  if [ -z "$prs" ]; then echo "[autopilot] no PR is review-approved and merge-eligible"; return 0; fi

  local n
  for n in $prs; do
    if [ "$reviewreq" = "true" ]; then
      # Re-read labels at merge time rather than trusting the list above: the
      # reviewer may have flipped its verdict between listing and merging.
      local labels; labels="$(gh pr view "$n" --json labels --jq '[.labels[].name] | join(",")')"
      case ",$labels," in
        *",review:passed,"*) ;;
        *) echo "[autopilot] PR #$n lost review:passed → skipping"; continue ;;
      esac
    fi

    # `gh pr checks` exits non-zero if any check failed OR is still pending, so a
    # PR whose CI has not finished is simply skipped and retried next iteration.
    if ! gh pr checks "$n" >/dev/null 2>&1; then
      echo "[autopilot] PR #$n: CI not green (failed or still running) → skipping"
      continue
    fi

    echo "[autopilot] PR #$n: CI green + review:passed → merging"
    gh pr merge "$n" --squash --admin --delete-branch 2>&1 | tail -1
  done
}

case "${1:-status}" in
  verify) verify ;;
  verify-full) verify_full ;;
  ship) shift; ship "$@" ;;
  merge-ready) merge_ready ;;
  status) status ;;
  *) echo "usage: autopilot.sh {verify|verify-full|ship <title>|merge-ready|status}"; exit 2 ;;
esac
