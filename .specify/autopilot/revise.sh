#!/usr/bin/env bash
# revise.sh — STAGE 4.5 of the delivery pipeline: act on review findings.
#
# Why this exists: stages were originally ideate -> validate -> build (from board
# `Ready`) -> review -> merge (on `review:passed`). Nothing consumed
# `review:changes-requested`, so it was a DEAD-END state — the reviewer could
# reject a PR and no stage would ever pick it back up. PR #114 sat rejected until
# a human merged it with the blocking finding unaddressed.
#
# This closes that cycle: rejected PR -> fixes pushed -> label cleared -> the
# stage-4 reviewer re-reviews on its next run -> merge stage takes it when clean.
#
# Bounded by design. Two attempts, tracked with `revise:attempt-N` labels; after
# that the PR gets `needs-human` and is never touched again. This mirrors the
# runbook's existing hard stop ("Repeated failure on the same feature (2x) ->
# STOP") and prevents an agent burning tokens forever on a finding it cannot fix.
#
# Usage: revise.sh <worktree-path>
set -uo pipefail

ROOT="${1:-$PWD}"
MAX_ATTEMPTS=2
cd "$ROOT" || { echo "[revise] worktree not found: $ROOT"; exit 1; }

case ":$PATH:" in *":/opt/homebrew/bin:"*) ;; *) export PATH="/opt/homebrew/bin:$PATH" ;; esac

# Pick the lowest-numbered open PR that was rejected and is still in play.
PR="$(gh pr list --state open --json number,labels,isDraft \
  --jq '[.[] | select(.isDraft == false)
            | select([.labels[].name] | index("review:changes-requested"))
            | select([.labels[].name] | index("needs-human") | not)
            | .number] | sort | .[0] // empty')"

if [ -z "$PR" ]; then
  echo "[revise] no PR needs revision"; exit 0
fi

LABELS="$(gh pr view "$PR" --json labels --jq '[.labels[].name] | join(",")')"
case ",$LABELS," in
  *",revise:attempt-2,"*)
    echo "[revise] PR #$PR already had $MAX_ATTEMPTS attempts -> needs-human, giving up"
    gh pr edit "$PR" --add-label "needs-human" >/dev/null 2>&1
    gh pr comment "$PR" --body "The autopilot made $MAX_ATTEMPTS revision attempts and the blocking findings still stand. Labelling \`needs-human\` and stopping — this PR will not be picked up again automatically." >/dev/null 2>&1
    exit 0 ;;
  *",revise:attempt-1,"*) ATTEMPT=2 ;;
  *)                      ATTEMPT=1 ;;
esac

BRANCH="$(gh pr view "$PR" --json headRefName --jq '.headRefName')"
echo "[revise] PR #$PR (branch $BRANCH) — attempt $ATTEMPT of $MAX_ATTEMPTS"

git fetch origin "$BRANCH" --quiet 2>/dev/null || { echo "[revise] cannot fetch $BRANCH"; exit 1; }
git checkout -B "$BRANCH" "origin/$BRANCH" --quiet 2>/dev/null || { echo "[revise] cannot check out $BRANCH"; exit 1; }

# Hand the agent the review verbatim. It is the specification for this run.
FINDINGS="$(gh pr view "$PR" --json comments \
  --jq '[.comments[] | select(.body | contains("Automated review"))] | last | .body')"

if [ -z "$FINDINGS" ]; then
  echo "[revise] PR #$PR is labelled changes-requested but has no review comment — skipping"
  exit 0
fi

PROMPT="You are the Landfall autopilot REVISE stage, running unattended on PR #$PR
(branch $BRANCH). An independent reviewer rejected this PR. Your job is to fix the
BLOCKING findings and nothing else.

Here is the review verbatim:

---
$FINDINGS
---

Rules:
1. Fix every finding listed under '### Blocking'. Non-blocking items are OPTIONAL —
   only address one if it is trivial and touches code you are already changing.
2. Do NOT rewrite unrelated code, do NOT refactor opportunistically, and do NOT
   change the PR's scope. A reviewer will re-review; keep the diff reviewable.
3. If a blocking finding is WRONG, do not silently ignore it. Reply on the PR with
   'gh pr comment $PR' explaining precisely why, with evidence, and leave the code
   as is. A reasoned rebuttal is a valid outcome.
4. Respect every guardrail in .specify/autopilot/runbook.md. NEVER weaken the
   product's own guardrails (approval gate, credential proxy, tenant isolation,
   sandbox) to make a finding go away.
5. Run '.specify/autopilot/autopilot.sh verify'. It MUST be green before you push.
   If it is red and you cannot fix it, commit nothing, comment on the PR with the
   failure, and stop.
6. Commit with a message explaining WHICH finding each change addresses, then push
   to origin/$BRANCH.
7. Do NOT merge. Do NOT touch labels — the caller handles them.

Finish by printing one line: what you fixed, or why you did not."

BEFORE_HEAD="$(git rev-parse HEAD 2>/dev/null)"

claude -p "$PROMPT" --dangerously-skip-permissions
RC=$?

gh pr edit "$PR" --add-label "revise:attempt-$ATTEMPT" >/dev/null 2>&1

# Did the agent actually change anything? Compare against the commit we started
# from — comparing local to remote afterwards cannot distinguish "pushed
# successfully" from "did nothing", since both leave them equal.
git fetch origin "$BRANCH" --quiet 2>/dev/null
AFTER_HEAD="$(git rev-parse HEAD 2>/dev/null)"
REMOTE_HEAD="$(git rev-parse "origin/$BRANCH" 2>/dev/null)"

if [ "$AFTER_HEAD" = "$BEFORE_HEAD" ]; then
  echo "[revise] PR #$PR: agent committed nothing (rc=$RC) — a rebuttal or a red verify."
  echo "[revise] leaving review:changes-requested in place; attempt $ATTEMPT consumed."
  exit 0
fi

if [ "$AFTER_HEAD" != "$REMOTE_HEAD" ]; then
  echo "[revise] PR #$PR: committed locally but NOT pushed — leaving changes-requested in place"
  exit 0
fi

# Only now is re-review warranted. Clearing the label on an unchanged tree would
# make the reviewer reject an identical diff and burn the second attempt for free.
echo "[revise] PR #$PR: pushed revisions -> clearing changes-requested for re-review"
gh pr edit "$PR" --remove-label "review:changes-requested" >/dev/null 2>&1
exit 0
