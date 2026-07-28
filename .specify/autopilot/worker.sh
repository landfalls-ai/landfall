#!/usr/bin/env bash
# worker.sh <slot> — ONE parallel feature worker, one feature per invocation.
#
# Each worker owns an isolated git worktree and claims exactly one board item, so
# N workers can build N features concurrently without touching each other's tree
# or racing for the same issue.
#
# MODEL TIERING. The SDD cycle is split into two agent invocations at a natural
# artifact boundary, because the phases have genuinely different difficulty:
#
#   Phase A — PLAN     (capable model): specify -> clarify -> plan -> tasks.
#             Judgement-heavy: reading the product plan, choosing an architecture,
#             recording buy-vs-build evidence, deciding what NOT to build.
#   Phase B — IMPLEMENT (cheaper model): implement tasks.md -> verify -> PR.
#             Largely mechanical once a good tasks.md exists.
#
# The handoff is spec.md/plan.md/tasks.md on disk — the SDD workflow is already
# designed around exactly that boundary, so this costs nothing structurally.
set -uo pipefail

SLOT="${1:?usage: worker.sh <slot>}"

NODE_BIN="$HOME/.nvm/versions/node/v22.23.1/bin"
export PATH="$NODE_BIN:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"

REPO="/Users/pickjonathan/WorkSpace/landfall"
BASE="$HOME/.landfall-autopilot"
WORKTREE="$BASE/wt-$SLOT"
WORKBRANCH="autopilot/slot-$SLOT"
CLAIMS="$BASE/claims"
LOGDIR="$HOME/Library/Logs/landfall-autopilot"
LOG="$LOGDIR/worker-$SLOT.log"
STATE="$WORKTREE/.specify/autopilot/state.json"
PROJECT=2
OWNER=pickjonathan
CLAIM_STALE_SECS=$((6 * 3600))

mkdir -p "$LOGDIR" "$CLAIMS"
log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')][slot $SLOT] $*" >>"$LOG"; }

for bin in node pnpm gh claude git jq; do
  command -v "$bin" >/dev/null 2>&1 || { log "FATAL: '$bin' not on PATH"; exit 1; }
done

# --- Worktree: create once, reset to origin/main every run ------------------
git -C "$REPO" fetch origin main --quiet 2>>"$LOG"
if [ ! -e "$WORKTREE/.git" ]; then
  log "creating worktree $WORKTREE on $WORKBRANCH"
  git -C "$REPO" worktree add -f "$WORKTREE" -B "$WORKBRANCH" origin/main >>"$LOG" 2>&1 \
    || { log "FATAL: worktree create failed"; exit 1; }
fi
cd "$WORKTREE" || { log "FATAL: worktree missing"; exit 1; }
git fetch origin main --quiet 2>>"$LOG"
git reset --hard --quiet 2>>"$LOG"; git clean -fdq 2>>"$LOG"
git checkout -B "$WORKBRANCH" origin/main --quiet 2>>"$LOG" \
  || { log "FATAL: reset to origin/main failed"; exit 1; }

# Dependencies per worktree. `git clean -fd` does NOT remove ignored paths, so
# node_modules survives the reset and this only runs on first use / lockfile change.
LOCKHASH="$(shasum -a 256 pnpm-lock.yaml 2>/dev/null | cut -d' ' -f1)"
STAMP="$BASE/deps-stamp-$SLOT"
if [ ! -d node_modules ] || [ "$LOCKHASH" != "$(cat "$STAMP" 2>/dev/null)" ]; then
  log "installing dependencies (first use or lockfile change)"
  pnpm install --frozen-lockfile >>"$LOG" 2>&1 || { log "FATAL: pnpm install failed"; exit 1; }
  DATABASE_URL="postgresql://placeholder" pnpm nx run persistence:db:generate >>"$LOG" 2>&1 \
    || { log "FATAL: prisma generate failed"; exit 1; }
  echo "$LOCKHASH" >"$STAMP"
fi

# --- Reap stale claims -------------------------------------------------------
# A worker killed mid-run (reboot, crash) would otherwise hold its issue forever.
for c in "$CLAIMS"/*; do
  [ -d "$c" ] || continue
  age=$(( $(date +%s) - $(stat -f %m "$c" 2>/dev/null || echo 0) ))
  if [ "$age" -gt "$CLAIM_STALE_SECS" ]; then
    log "reaping stale claim $(basename "$c") (${age}s old)"; rm -rf "$c"
  fi
done

# --- Claim a board item ------------------------------------------------------
# mkdir is atomic on POSIX, so two workers racing for the same issue cannot both
# win. Board Status is NOT the claim: it is set over the network and the gap
# between read and write is exactly where a double-claim would happen.
CANDIDATES="$(gh project item-list "$PROJECT" --owner "$OWNER" --format json 2>/dev/null | node -e '
let raw=""; process.stdin.on("data",d=>raw+=d).on("end",()=>{
  let items=[]; try { items=(JSON.parse(raw).items)||[]; } catch { return; }
  const rank={P0:0,P1:1,P2:2};
  items.filter(i=>i.status==="Ready"&&i.content&&i.content.number)
       .sort((a,b)=>(rank[a.priority]??9)-(rank[b.priority]??9)||(a.content.number-b.content.number))
       .forEach(i=>console.log(i.content.number+"|"+(i.priority||"-")+"|"+i.content.title));
});')"

ISSUE=""; TITLE=""; PRIORITY=""
while IFS= read -r line; do
  [ -z "$line" ] && continue
  n="${line%%|*}"; rest="${line#*|}"
  if mkdir "$CLAIMS/$n" 2>/dev/null; then
    echo "$$" >"$CLAIMS/$n/pid"
    ISSUE="$n"; PRIORITY="${rest%%|*}"; TITLE="${rest#*|}"
    break
  fi
done <<<"$CANDIDATES"

if [ -z "$ISSUE" ]; then
  log "IDLE: no unclaimed 'Ready' board item"; exit 0
fi
trap 'rm -rf "$CLAIMS/$ISSUE"' EXIT
log "CLAIMED #$ISSUE ($PRIORITY) $TITLE"

MODEL_PLAN="$(jq -r '.models.plan // "claude-opus-5"' "$STATE" 2>/dev/null)"
MODEL_IMPL="$(jq -r '.models.implement // "claude-sonnet-5"' "$STATE" 2>/dev/null)"

gh project item-list "$PROJECT" --owner "$OWNER" --format json >/dev/null 2>&1
log "phase A (plan) on $MODEL_PLAN"

PLAN_PROMPT="You are the Landfall autopilot PLANNING agent, running unattended in an
isolated worktree. Produce the SPEC ARTIFACTS ONLY for GitHub issue #$ISSUE in
pickjonathan/landfall. You do NOT implement anything in this phase.

Read the issue: gh issue view $ISSUE --json title,body,labels

Follow .specify/autopilot/runbook.md. Run the SDD cycle up to and including tasks:
  /speckit-specify, /speckit-clarify, /speckit-plan, /speckit-tasks

Requirements:
- specs/<id>/spec.md and specs/<id>/tasks.md are MANDATORY outputs; plan.md too for
  anything non-trivial. The Constitution Check in plan.md must pass, with
  buy-vs-build evidence recorded.
- Resolve ambiguity with informed decisions recorded in the spec. Escalate to a
  human ONLY for a genuine high-impact design fork with no reasonable default —
  write it to state.json.blockedOn and STOP.
- Scope honestly: it is better to spec a small slice well than to spec everything
  and have it half-built.
- Commit the spec artifacts on the current branch. Do NOT push, do NOT open a PR,
  do NOT write implementation code.

Finish by printing the spec directory you created."

claude -p "$PLAN_PROMPT" --model "$MODEL_PLAN" --dangerously-skip-permissions >>"$LOG" 2>&1
PLAN_RC=$?

# Gate between phases: phase B is only worth paying for if phase A actually
# produced committed spec artifacts. Two independent checks — commits exist AND a
# spec dir with both mandatory files is present — because a planning agent that
# commits an empty or partial spec is the expensive failure here.
if [ -z "$(git log origin/main..HEAD --oneline 2>/dev/null)" ]; then
  log "ABORT: phase A produced no commits (rc=$PLAN_RC) — releasing claim"
  exit 0
fi
NEWSPEC="$(git diff --name-only origin/main..HEAD -- 'specs/*/spec.md' 2>/dev/null | head -1)"
NEWTASKS="$(git diff --name-only origin/main..HEAD -- 'specs/*/tasks.md' 2>/dev/null | head -1)"
if [ -z "$NEWSPEC" ] || [ -z "$NEWTASKS" ]; then
  log "ABORT: phase A committed but spec.md/tasks.md missing (spec='$NEWSPEC' tasks='$NEWTASKS')"
  exit 0
fi
log "phase A done (rc=$PLAN_RC), specs committed; phase B (implement) on $MODEL_IMPL"

IMPL_PROMPT="You are the Landfall autopilot IMPLEMENTATION agent, running unattended in
an isolated worktree on branch $WORKBRANCH. The planning phase has already produced
and committed the spec artifacts under specs/ for GitHub issue #$ISSUE.

Your job:
1. Read the committed spec.md, plan.md and tasks.md for this feature. They are the
   specification — follow them, do not re-plan or re-scope.
2. Run /speckit-implement: build the MVP-first slice (Setup + Foundational + P1
   story) with tests. Reuse existing libs; match surrounding style.
3. Run '.specify/autopilot/autopilot.sh verify'. It MUST be green.
   If RED and you cannot fix it: write the failure to state.json.blockedOn, commit,
   and STOP without opening a PR.
4. If GREEN: commit, push the branch, and open a PR with 'gh pr create' including
   'Closes #$ISSUE' in the body and the label 'autopilot'.
5. STOP. Do NOT merge — merging is a separate, independently gated stage.

Mark any task you did not complete as unchecked in tasks.md and say so plainly in
the PR body. Never claim work you did not do.

Hard rules: never weaken the product's guardrails (approval gate, credential proxy,
tenant isolation, sandbox) to make anything pass."

claude -p "$IMPL_PROMPT" --model "$MODEL_IMPL" --dangerously-skip-permissions >>"$LOG" 2>&1
IMPL_RC=$?

BLOCKED="$(jq -r '.blockedOn // empty' "$STATE" 2>/dev/null)"
if [ -n "$BLOCKED" ]; then
  printf '%s\nslot %s, issue #%s, %s\n' "$BLOCKED" "$SLOT" "$ISSUE" "$(date '+%F %T')" >"$BASE/blocked"
  log "BLOCKED: $BLOCKED"
fi

log "END #$ISSUE (planRc=$PLAN_RC implRc=$IMPL_RC)"
exit 0
