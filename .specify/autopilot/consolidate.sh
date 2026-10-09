#!/usr/bin/env bash
# consolidate.sh — merge approved work to dev, then keep the rest mergeable.
#
# Git-flow (2026-08-05): PRs target `dev`; `main` is the manually promoted release
# branch. Every base reference here is `dev` — on 2026-09-04 this script still said
# `main` and force-pushed an open PR's branch rebased onto the August release
# commit, breaking the PR (#2174, recorded in that feature's research.md).
#
# With N workers building concurrently off the same base, the hard problem is not
# merging one PR — it is that merging PR A can silently invalidate PRs B and C.
# Their CI went green against an older dev, and their "MERGEABLE" flag was
# computed against an older dev too. Merging a queue of approved PRs blind is how
# a green pipeline puts a broken dev into production.
#
# So this merges STRICTLY ONE AT A TIME and, after each merge, re-tests every
# remaining PR against the new dev:
#   - rebases cleanly  -> force-push the rebase, let CI re-run, merge next cycle
#   - conflicts        -> label `needs-rebase`, comment, leave for the revise stage
#                         or a human. Never auto-resolve a conflict.
#
# Eligibility is deliberately identical to autopilot.sh merge-ready: CI green AND
# an independent `review:passed`. Consolidation adds ordering and rebasing; it
# does not relax the gate.
set -uo pipefail

ROOT="${1:?usage: consolidate.sh <worktree>}"
cd "$ROOT" || { echo "[consolidate] worktree not found: $ROOT"; exit 1; }

# This worktree is shared with local-loop.sh, which infers "did the revise stage
# do anything this iteration" from whether HEAD moved off its own branch. The
# rebase loop below has to detach HEAD to probe rebases safely (see below), so
# capture the caller's branch now and restore it before returning, rather than
# leaving HEAD detached for the caller to misread as revise activity.
ORIG_BRANCH="$(git rev-parse --abbrev-ref HEAD 2>/dev/null)"

NODE_BIN="$HOME/.nvm/versions/node/v22.23.1/bin"
export PATH="$NODE_BIN:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
STATE="$ROOT/.specify/autopilot/state.json"

GATE="$(jq -r '.mergeGate // empty' "$STATE" 2>/dev/null)" \
  || { echo "[consolidate] cannot read state.json -> refusing to merge"; exit 1; }
if [ -z "$GATE" ]; then echo "[consolidate] cannot read mergeGate -> refusing to merge"; exit 1; fi
if [ "$GATE" = "manual" ]; then echo "[consolidate] mergeGate=manual -> nothing merged"; exit 0; fi

eligible() {
  gh pr list --state open --json number,labels,isDraft --jq \
    '[.[] | select(.isDraft == false)
          | select([.labels[].name] | index("review:passed"))
          | select([.labels[].name] | index("review:changes-requested") | not)
          | select([.labels[].name] | index("needs-human") | not)
          | select([.labels[].name] | index("needs-rebase") | not)
          | .number] | sort | .[]'
}

MERGED=0
for PR in $(eligible); do
  # Re-read at merge time: an earlier merge in this same loop may have changed
  # this PR's mergeability, and the reviewer may have flipped its verdict.
  INFO="$(gh pr view "$PR" --json mergeable,mergeStateStatus,labels,headRefName 2>/dev/null)"
  MERGEABLE="$(echo "$INFO" | jq -r '.mergeable')"
  LABELS="$(echo "$INFO" | jq -r '[.labels[].name] | join(",")')"

  case ",$LABELS," in *",review:passed,"*) ;; *) echo "[consolidate] #$PR lost review:passed -> skip"; continue ;; esac

  if [ "$MERGEABLE" = "CONFLICTING" ]; then
    echo "[consolidate] #$PR conflicts with dev -> needs-rebase"
    gh pr edit "$PR" --add-label "needs-rebase" >/dev/null 2>&1
    continue
  fi
  if [ "$MERGEABLE" != "MERGEABLE" ]; then
    echo "[consolidate] #$PR mergeable=$MERGEABLE (GitHub still computing) -> retry next cycle"
    continue
  fi
  if ! gh pr checks "$PR" >/dev/null 2>&1; then
    echo "[consolidate] #$PR CI not green -> skip"
    continue
  fi

  echo "[consolidate] merging #$PR"
  if gh pr merge "$PR" --squash --admin --delete-branch >/dev/null 2>&1; then
    MERGED=$((MERGED + 1))
    git fetch origin dev --quiet 2>/dev/null
  else
    echo "[consolidate] #$PR merge failed -> leaving open"
    continue
  fi

  # One merge per cycle. Everything still open is now based on a stale dev, and
  # its green CI no longer proves anything — so stop, rebase the rest, and let the
  # next cycle re-evaluate against fresh CI results.
  break
done

if [ "$MERGED" -eq 0 ]; then
  echo "[consolidate] nothing merged this cycle"
fi

# --- Keep the remaining branches mergeable ----------------------------------
git fetch origin --quiet 2>/dev/null
for PR in $(gh pr list --state open --json number,isDraft,labels --jq \
    '[.[] | select(.isDraft == false)
          | select([.labels[].name] | index("needs-human") | not)
          | .number] | sort | .[]'); do

  BR="$(gh pr view "$PR" --json headRefName --jq '.headRefName' 2>/dev/null)"
  [ -z "$BR" ] && continue
  git fetch origin "$BR" --quiet 2>/dev/null || continue

  # Already up to date with dev? Nothing to do.
  if git merge-base --is-ancestor origin/dev "origin/$BR" 2>/dev/null; then continue; fi

  # Dry-run the rebase in a throwaway branch so a conflict never leaves the
  # worktree in a rebase-in-progress state.
  git checkout -q -B "_consolidate_probe" "origin/$BR" 2>/dev/null || continue
  if git rebase origin/dev >/dev/null 2>&1; then
    if git push --force-with-lease origin "_consolidate_probe:$BR" >/dev/null 2>&1; then
      echo "[consolidate] #$PR rebased onto dev cleanly -> pushed, CI will re-run"
      gh pr edit "$PR" --remove-label "needs-rebase" >/dev/null 2>&1
    else
      echo "[consolidate] #$PR rebase clean but push rejected (branch moved) -> next cycle"
    fi
  else
    git rebase --abort >/dev/null 2>&1
    echo "[consolidate] #$PR CONFLICTS with dev -> needs-rebase (no auto-resolve)"
    gh pr edit "$PR" --add-label "needs-rebase" >/dev/null 2>&1
    gh pr comment "$PR" --body "This branch no longer rebases cleanly onto \`dev\` after another autopilot PR merged. Conflicts are never auto-resolved — a human or the revise stage must resolve them, then remove \`needs-rebase\`." >/dev/null 2>&1
  fi
  git rebase --abort >/dev/null 2>&1
  git checkout -q --detach 2>/dev/null
  git branch -D "_consolidate_probe" >/dev/null 2>&1
done

# Restore the branch this worktree was on when we started — see ORIG_BRANCH note
# above. Without this, HEAD is left detached and local-loop.sh's "did revise.sh
# do work" check (which greps for HEAD off-branch) fires on every iteration that
# happens to hit the rebase loop, silently skipping the worker fan-out.
if [ -n "${ORIG_BRANCH:-}" ] && [ "$ORIG_BRANCH" != "HEAD" ]; then
  git checkout -q "$ORIG_BRANCH" 2>/dev/null
fi

exit 0
