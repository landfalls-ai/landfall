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
# /usr/local/bin carries Docker Desktop's CLI, which Testcontainers needs.
# Without it a worker reports "no Docker in this environment" and skips the
# integration suite entirely — observed on PR #128, where the worker honestly
# flagged that it could not run its own new integration spec.
export PATH="$NODE_BIN:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

# REPO is the human's clone — used only as the git object source. The loop never
# works in it, because doing so made the loop's ability to run depend on whichever
# branch a human happened to leave checked out (it sat idle for 12h logging
# "SKIP: on branch '034-…', expected dev"). WORKTREE is the loop's own checkout.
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
# reset below (`reset --hard` + `checkout -B ... origin/dev`) would therefore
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

# --- Guard 4: the loop's own worktree, reset to origin/dev ------------------
# Created on first run. Because this checkout belongs solely to the loop, there is
# no "is it on dev / is it dirty" question to fail on — we simply force it back
# to origin/dev every iteration. `dev` and NOT `main`: dev is the branch this
# project deploys and treats as production, main is a release branch nothing
# deploys from and is months behind. Every script the loop runs is read out of
# this worktree, so basing it on main meant running months-old automation
# against today's PRs (2026-09-04: the consolidate stage force-pushed two open
# PRs rebased onto the August release commit). A human can be mid-rebase on any branch in REPO
# and the loop is unaffected, and vice versa.
[ -d "$REPO/.git" ] || { log "FATAL: repo not found at $REPO"; exit 1; }
git -C "$REPO" fetch origin dev --quiet 2>>"$LOG"

if [ ! -d "$WORKTREE/.git" ] && [ ! -f "$WORKTREE/.git" ]; then
  log "creating loop worktree at $WORKTREE"
  mkdir -p "$(dirname "$WORKTREE")"
  git -C "$REPO" worktree add -f "$WORKTREE" -B "$WORKBRANCH" origin/dev >>"$LOG" 2>&1 \
    || { log "FATAL: could not create worktree"; exit 1; }
fi

cd "$ROOT" || { log "FATAL: worktree missing at $ROOT"; exit 1; }
git fetch origin dev --quiet 2>>"$LOG"
# Discard whatever the previous iteration left behind, then re-point at dev.
git reset --hard --quiet 2>>"$LOG"
git clean -fdq 2>>"$LOG"
git checkout -B "$WORKBRANCH" origin/dev --quiet 2>>"$LOG" \
  || { log "FATAL: could not reset worktree to origin/dev"; exit 1; }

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

git -c credential.helper='!gh auth git-credential' pull --ff-only origin dev >>"$LOG" 2>&1

# --- Reconcile labels onto the board ----------------------------------------
# The remote stage-1/stage-2 agents cannot write Projects v2 fields (their sandbox
# token has repo scope only), so they express decisions as labels. This is where
# those labels become board state. Runs before work selection so an item validated
# since the last iteration is eligible immediately.
log "board-sync: reconciling labels -> board"
node "$ROOT/.specify/autopilot/board-sync.mjs" >>"$LOG" 2>&1 \
  || log "WARN: board-sync failed (continuing; it is idempotent and retries next run)"

# --- Stage 5: consolidate — merge approved work, keep the rest mergeable -----
# Replaces the flat `merge-ready` sweep. With N workers building concurrently,
# merging one PR can invalidate the others: their CI went green against an older
# dev. consolidate.sh merges one at a time and rebases the rest.
log "consolidate: merging approved work + rebasing the remainder"
bash "$ROOT/.specify/autopilot/consolidate.sh" "$ROOT" >>"$LOG" 2>&1 \
  || log "WARN: consolidate failed (continuing)"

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

# --- Fan out N parallel workers ---------------------------------------------
# The orchestrator no longer builds anything itself. Each worker owns its own
# worktree and atomically claims one board item (mkdir is atomic; board Status is
# NOT the claim, because the read->write gap over the network is exactly where a
# double-claim happens). Workers run in the background so one slow SDD cycle does
# not stall the others; the orchestrator returns immediately and the next fire
# finds them either finished or still holding their claim.
WORKERS="$(node -e "try{const s=require('$STATE');process.stdout.write(String(s.parallelWorkers??1))}catch{process.stdout.write('1')}" 2>/dev/null)"
case "$WORKERS" in ''|*[!0-9]*) WORKERS=1 ;; esac
[ "$WORKERS" -lt 1 ] && WORKERS=1
[ "$WORKERS" -gt 6 ] && WORKERS=6   # each worker holds a full node_modules + test run

READY_COUNT="$(gh project item-list "$PROJECT" --owner "$OWNER" --format json 2>/dev/null \
  | node -e 'let r="";process.stdin.on("data",d=>r+=d).on("end",()=>{try{const i=JSON.parse(r).items||[];console.log(i.filter(x=>x.status==="Ready"&&x.content&&x.content.number).length)}catch{console.log(0)}})')"
[ -z "$READY_COUNT" ] && READY_COUNT=0

if [ "$READY_COUNT" -eq 0 ]; then
  log "IDLE: no board item in 'Ready' — no workers launched"
  exit 0
fi

# Never launch more workers than there is work, or than are already running.
RUNNING="$(pgrep -fc "autopilot/worker.sh" 2>/dev/null || echo 0)"
SPAWN="$WORKERS"
[ "$READY_COUNT" -lt "$SPAWN" ] && SPAWN="$READY_COUNT"
SPAWN=$((SPAWN - RUNNING))

if [ "$SPAWN" -le 0 ]; then
  log "workers: $RUNNING already running, $READY_COUNT ready — not launching more"
  exit 0
fi

log "workers: launching $SPAWN (ready=$READY_COUNT, running=$RUNNING, max=$WORKERS)"
for slot in $(seq 1 "$WORKERS"); do
  [ "$SPAWN" -le 0 ] && break
  # Skip a slot whose worker is still alive.
  if pgrep -f "worker.sh $slot\$" >/dev/null 2>&1; then continue; fi
  nohup bash "$ROOT/.specify/autopilot/worker.sh" "$slot" >/dev/null 2>&1 &
  log "  -> slot $slot launched (pid $!)"
  SPAWN=$((SPAWN - 1))
done

# Mirror any hard stop a worker recorded out of its worktree, so the next fire
# halts. Workers write $BASE/blocked directly for exactly this reason.
if [ -f "$BLOCKED_SENTINEL" ]; then
  log "BLOCKED: a worker recorded a hard stop — next fire will halt"
fi

exit 0
