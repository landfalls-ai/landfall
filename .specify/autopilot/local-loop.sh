#!/usr/bin/env bash
# Landfall local autopilot loop — ONE iteration per invocation.
#
# Scheduled by launchd (com.landfall.autopilot). Designed to run unattended with
# the lid CLOSED on AC power, so every precondition is checked defensively and the
# script exits quietly rather than doing something half-safe.
#
# Stages 3 (build) + 5 (merge) of the delivery pipeline run here — they need Docker
# and the Testcontainers integration suite, which a remote sandbox cannot provide.
# Stages 1/2/4 (ideate/validate/review) run remotely.
set -uo pipefail

# launchd starts jobs with a minimal PATH (/usr/bin:/bin:/usr/sbin:/sbin) — no
# homebrew, and no node, because node lives under nvm. Everything below runs with
# explicit paths rather than assuming an interactive shell's environment.
NODE_BIN="$HOME/.nvm/versions/node/v22.23.1/bin"
export PATH="$NODE_BIN:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"

# REPO is the human's clone — used only as the git object source. The loop never
# works in it, because doing so made the loop's ability to run depend on whichever
# branch a human happened to leave checked out (it sat idle for 12h logging
# "SKIP: on branch '034-…', expected main"). WORKTREE is the loop's own checkout.
REPO="/Users/pickjonathan/WorkSpace/landfall"
WORKTREE="$HOME/.landfall-autopilot/wt"
WORKBRANCH="autopilot/base"
ROOT="$WORKTREE"
STATE="$ROOT/.specify/autopilot/state.json"
LOCK="/tmp/landfall-autopilot.lock"
LOGDIR="$HOME/Library/Logs/landfall-autopilot"
LOG="$LOGDIR/loop.log"
PROJECT=2
OWNER=pickjonathan

mkdir -p "$LOGDIR"
log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" >>"$LOG"; }

# --- Guard 0: toolchain present ---------------------------------------------
# Fail loudly rather than silently skipping: a missing toolchain is a broken
# install, not a "conditions aren't right" skip.
for bin in node pnpm gh claude git; do
  command -v "$bin" >/dev/null 2>&1 || { log "FATAL: '$bin' not on PATH"; exit 1; }
done

# --- Guard 1: no overlapping runs -------------------------------------------
# An SDD cycle can outlast the schedule interval. macOS has no flock(1), so use
# shlock(1) — it stores the holder's pid and reclaims the lock if that process
# died, which matters when a run is killed by a reboot mid-cycle.
if ! shlock -f "$LOCK" -p $$; then
  log "SKIP: another iteration is already running (lock held by pid $(cat "$LOCK" 2>/dev/null))"
  exit 0
fi
trap 'rm -f "$LOCK"' EXIT

# --- Guard 2: AC power only --------------------------------------------------
# Never chew through battery. Also the practical proxy for "docked and idle".
if ! pmset -g ps | grep -q "AC Power"; then
  log "SKIP: on battery, not AC power"; exit 0
fi

# --- Guard 3: network --------------------------------------------------------
if ! ping -c1 -t3 api.github.com >/dev/null 2>&1; then
  log "SKIP: no network"; exit 0
fi

# --- Guard 3.5: durable stop signal (MUST precede the worktree reset) --------
# `blockedOn` is written into the worktree's state.json by the agent when it hits
# a hard stop, and committed to a local feature branch that is never pushed. The
# reset below (`reset --hard` + `checkout -B ... origin/main`) would therefore
# DISCARD that stop signal, and guard 5 would then read an empty `blockedOn` from
# a pristine state.json and cheerfully start new work — silently resuming
# unattended automation past a checkpoint the runbook says must halt for a human.
#
# So the stop signal is also mirrored to a sentinel OUTSIDE the worktree, checked
# here before anything is reset. Fails CLOSED: while this file exists the loop
# does nothing. A human clears it by deleting it.
BLOCKED_SENTINEL="$HOME/.landfall-autopilot/blocked"
if [ -f "$BLOCKED_SENTINEL" ]; then
  log "SKIP: blocked — needs a human. $(head -c 400 "$BLOCKED_SENTINEL" 2>/dev/null)"
  log "      clear with: rm $BLOCKED_SENTINEL"
  exit 0
fi

# --- Guard 4: the loop's own worktree, reset to origin/main -----------------
# Created on first run. Because this checkout belongs solely to the loop, there is
# no "is it on main / is it dirty" question to fail on — we simply force it back
# to origin/main every iteration. A human can be mid-rebase on any branch in REPO
# and the loop is unaffected, and vice versa.
[ -d "$REPO/.git" ] || { log "FATAL: repo not found at $REPO"; exit 1; }
git -C "$REPO" fetch origin main --quiet 2>>"$LOG"

if [ ! -d "$WORKTREE/.git" ] && [ ! -f "$WORKTREE/.git" ]; then
  log "creating loop worktree at $WORKTREE"
  mkdir -p "$(dirname "$WORKTREE")"
  git -C "$REPO" worktree add -f "$WORKTREE" -B "$WORKBRANCH" origin/main >>"$LOG" 2>&1 \
    || { log "FATAL: could not create worktree"; exit 1; }
fi

cd "$ROOT" || { log "FATAL: worktree missing at $ROOT"; exit 1; }
git fetch origin main --quiet 2>>"$LOG"
# Discard whatever the previous iteration left behind, then re-point at main.
git reset --hard --quiet 2>>"$LOG"
git clean -fdq 2>>"$LOG"
git checkout -B "$WORKBRANCH" origin/main --quiet 2>>"$LOG" \
  || { log "FATAL: could not reset worktree to origin/main"; exit 1; }

# A fresh worktree has no node_modules, and `autopilot.sh verify` needs them.
# Reinstall only when the lockfile changes — otherwise this would add minutes to
# every iteration. The Prisma client is generated code that typecheck depends on.
LOCKHASH="$(shasum -a 256 pnpm-lock.yaml 2>/dev/null | cut -d' ' -f1)"
# Kept OUTSIDE the worktree: `git clean -fd` above would delete an untracked,
# unignored file inside it, forcing a full reinstall on every single iteration.
STAMP="$HOME/.landfall-autopilot/deps-stamp"
if [ ! -d node_modules ] || [ "$LOCKHASH" != "$(cat "$STAMP" 2>/dev/null)" ]; then
  log "installing dependencies (lockfile changed or first run) — this iteration will be slow"
  pnpm install --frozen-lockfile >>"$LOG" 2>&1 \
    || { log "FATAL: pnpm install failed"; exit 1; }
  DATABASE_URL="postgresql://placeholder" pnpm nx run persistence:db:generate >>"$LOG" 2>&1 \
    || { log "FATAL: prisma generate failed"; exit 1; }
  echo "$LOCKHASH" >"$STAMP"
fi

# --- Guard 5: explicit kill switch + blockedOn ------------------------------
ENABLED="$(node -e "const s=require('$STATE');console.log(s.localLoopEnabled===true)" 2>/dev/null)"
if [ "$ENABLED" != "true" ]; then
  log "SKIP: state.json localLoopEnabled is not true (kill switch)"; exit 0
fi
BLOCKED="$(node -e "const s=require('$STATE');console.log(s.blockedOn??'')" 2>/dev/null)"
if [ -n "$BLOCKED" ]; then
  log "SKIP: blockedOn is set — needs a human: $BLOCKED"; exit 0
fi

git -c credential.helper='!gh auth git-credential' pull --ff-only origin main >>"$LOG" 2>&1

# --- Reconcile labels onto the board ----------------------------------------
# The remote stage-1/stage-2 agents cannot write Projects v2 fields (their sandbox
# token has repo scope only), so they express decisions as labels. This is where
# those labels become board state. Runs before work selection so an item validated
# since the last iteration is eligible immediately.
log "board-sync: reconciling labels -> board"
node "$ROOT/.specify/autopilot/board-sync.mjs" >>"$LOG" 2>&1 \
  || log "WARN: board-sync failed (continuing; it is idempotent and retries next run)"

# --- Stage 5: merge anything CI-green AND review-approved --------------------
# Runs before work selection: clearing finished PRs first keeps the queue moving
# even on iterations where there is nothing new to build.
log "merge-ready: checking for merge-eligible PRs"
bash "$ROOT/.specify/autopilot/autopilot.sh" merge-ready >>"$LOG" 2>&1 \
  || log "WARN: merge-ready failed (continuing)"

# --- Stage 4.5: act on review findings before starting anything new ----------
# Runs BEFORE new work is selected, deliberately: a rejected PR is closer to done
# than an unstarted feature, and leaving it rejected is what stalled PR #114.
log "revise: checking for PRs with review:changes-requested"
bash "$ROOT/.specify/autopilot/revise.sh" "$ROOT" >>"$LOG" 2>&1 \
  || log "WARN: revise stage failed (continuing)"

# If revise did work this iteration, stop here. One agent-driven task per fire
# keeps runs bounded and the log readable.
if git rev-parse --abbrev-ref HEAD 2>/dev/null | grep -qv "^${WORKBRANCH}$"; then
  log "revise: handled a PR this iteration — deferring new work to the next fire"
  exit 0
fi

# --- Pick work: top 'Ready' board item, highest priority ---------------------
ITEM="$(gh project item-list "$PROJECT" --owner "$OWNER" --format json 2>/dev/null | node -e '
let raw=""; process.stdin.on("data",d=>raw+=d).on("end",()=>{
  let items=[];
  try { items=(JSON.parse(raw).items)||[]; } catch { return; }
  const rank={P0:0,P1:1,P2:2};
  const ready=items.filter(i=>i.status==="Ready"&&i.content&&i.content.number);
  ready.sort((a,b)=>(rank[a.priority]??9)-(rank[b.priority]??9)
    ||(a.content.number-b.content.number));
  if(ready[0]) console.log(ready[0].content.number+"|"+(ready[0].priority||"-")+"|"+ready[0].content.title);
});')"

if [ -z "$ITEM" ]; then
  log "IDLE: no board item in 'Ready' — nothing to build"; exit 0
fi

ISSUE="${ITEM%%|*}"
log "START: issue #$ISSUE ($ITEM)"

# --- Run the SDD cycle headlessly -------------------------------------------
# --dangerously-skip-permissions is required for unattended operation: there is no
# TTY to approve tool calls. The blast radius is bounded by the guards above, by the
# runbook's hard stops, and by mergeGate in state.json.
PROMPT="You are the Landfall local autopilot, running unattended. Execute exactly ONE iteration.

Follow .specify/autopilot/runbook.md exactly, including every hard stop.

The feature to build this iteration is GitHub issue #$ISSUE in pickjonathan/landfall.
Read it with: gh issue view $ISSUE --json title,body,labels

Procedure:
1. Set the board item for issue #$ISSUE to Status='In progress' (project $PROJECT, owner $OWNER).
2. Run the full SDD cycle for it: /speckit-specify, /speckit-clarify, /speckit-plan,
   /speckit-tasks, then /speckit-implement. Spec artifacts are MANDATORY - specs/<id>/spec.md
   and tasks.md must exist before any implementation ships.
3. Run '.specify/autopilot/autopilot.sh verify'. If RED: write the failure to
   state.json.blockedOn, commit that, and STOP. Do not open a PR.
4. If GREEN: commit, push, and open a PR with 'gh pr create'. Link it to issue #$ISSUE
   with 'Closes #$ISSUE' in the body.
5. Set the board item to Status='In review'.
6. Append this iteration's decisions and risks to .specify/autopilot/decisions.md.
7. STOP. Do NOT merge - the merge stage is a separate, independently-gated step that
   runs only after the remote reviewer has approved.

Hard rules: never weaken the product's guardrails (approval gate, credential proxy,
tenant isolation, sandbox) to make anything pass. If a decision genuinely needs a human,
write it to state.json.blockedOn and STOP."

claude -p "$PROMPT" \
  --dangerously-skip-permissions \
  >>"$LOG" 2>&1
RC=$?

# Mirror any hard stop OUT of the worktree before the next iteration resets it.
# The agent writes blockedOn into the worktree's state.json and commits it to a
# local branch that is never pushed, so the reset at the top of the next run would
# erase it and the loop would silently resume. Detecting it here (rather than
# trusting the agent to write two places) makes the stop signal durable.
BLOCKED_NOW="$(node -e "try{const s=require('$STATE');process.stdout.write(String(s.blockedOn??''))}catch{}" 2>/dev/null)"
if [ -n "$BLOCKED_NOW" ]; then
  printf '%s\nissue #%s, %s\n' "$BLOCKED_NOW" "$ISSUE" "$(date '+%Y-%m-%d %H:%M:%S')" >"$BLOCKED_SENTINEL"
  log "BLOCKED: hard stop recorded — loop halted until a human clears $BLOCKED_SENTINEL"
fi

log "END: issue #$ISSUE exited rc=$RC"
exit 0
