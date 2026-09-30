#!/usr/bin/env bash
# seats.sh: prepare and launch the recording seats for the two-person demo.
#
#   seats.sh prepare                 dirs + generated configs only (idempotent, launches nothing)
#   seats.sh print   [seat...]       print each seat's exact launch command, launch nothing
#   seats.sh start   [seat...]       launch; default = claude codex shell bj bp (NOT sim, see below)
#   seats.sh status  [seat...]       pid, port and a /status summary per running seat
#   seats.sh screen  <seat>          print a seat's current screen (pty seats only)
#   seats.sh stop    [seat...]       graceful /quit (finalises recordings), then TERM if needed
#   seats.sh check   [codex|claude]  rehearsal check: did each agent's landfall reach ITS OWN daemon?
#   seats.sh creds                   expiry of each identity's cached landfall token (never prints one)
#
# Seats (alias -> name, port):
#   claude -> jhonny-claude          7801  Jhonny's Claude Code (landfall hooks, statusLine, MCP only)
#   codex  -> pick-codex             7802  pickjonathan's Codex (landfall MCP, shell tools off)
#   shell  -> pick-shell             7803  pickjonathan's zsh -f, prompt 'pickjonathan % '
#   sim    -> sim-feed               7804  pnpm nx run simulation:web-edge-demo:live (sandbox env)
#   bj     -> browser-jhonny         7811  headed Chrome, profile $LANDFALL_DEMO_HOME/profiles/jhonny
#   bp     -> browser-pickjonathan   7812  headed Chrome, profile $LANDFALL_DEMO_HOME/profiles/pickjonathan
#   all    -> every seat above, sim included
#
# The sim feed is left out of the default set on purpose: starting it drives the sandbox
# incident. Start it when the shot calls for it: `seats.sh start sim`.
#
# Environment knobs:
#   DRY_RUN=1        print what would launch, launch nothing
#   STANDIN=1        run fake_agent.py in place of claude and codex (same env, cwd, ports)
#   AUTO_TRUST=1     auto-press Enter on Claude Code's folder-trust dialog ("Quick safety check")
#   CLAUDE_SEAT_CONFIG=<dir>  run the Claude seat with CLAUDE_CONFIG_DIR=<dir>, trust for ~/demo/jhonny
#                    pre-seeded there: no trust dialog, no write to ~/.claude.json. Costs one manual
#                    /login in that seat (off camera). Refused if <dir> is $HOME or under ~/.claude.
#   PIN_SHIM=0       do not put the landfall PATH shim first in the Codex seat (see prepare)
#   SIM_TYPED=1      sim seat opens a prompt instead; the director types the feed command
#   BROWSER_ARGS     extra browser_rec.mjs flags, e.g. "--cursor", "--headless" or "--video 2560x1440"
#   VIEWPORT         browser viewport in CSS px (default 1440x810; take 2 used 1800x1169 with --video 2880x1870)
#   CLAUDE_ARGS / CODEX_ARGS   extra args appended to the claude / codex command line
#   COLS ROWS        pty size (default 120x36); CAST_DIR (default $LANDFALL_DEMO_HOME/out/casts)
#   RUN_DIR PROFILE_ROOT   pid/port files and browser profiles (default $LANDFALL_DEMO_HOME/run, /profiles)
#   LANDFALL_DEMO_HOME     state root (default ~/.landfall-demo); PY the python with pyte (default its .venv)
#   PORT_CLAUDE PORT_CODEX PORT_SHELL PORT_SIM PORT_BJ PORT_BP
#   LFJ LFP LFD      landfall dirs: Jhonny's runtime (/tmp/lfj), pickjonathan's (/tmp/lfp), misc (/tmp/lfd)
#   DEFAULT_RUNTIME JHONNY_XDG_CONFIG   where check/creds look for the default daemon and Jhonny's config
#
# Which landfall each seat can reach (config = credentials, runtime = daemon socket):
#   jhonny-claude  config ~/.config (Jhonny, shared with the operator on purpose)  runtime $LFJ
#   pick-codex     config $PICK_XDG_CONFIG (pickjonathan)                          runtime $LFP
#   pick-shell     config $PICK_XDG_CONFIG (pickjonathan)                          runtime $LFP
#   sim-feed       config $LFD/sim (empty: nobody)  runtime $LFD/sim  LANDFALL_DAEMON=0
# No seat uses the default runtime dir (~/.local/state/landfall/run), where the operator's own
# `landfall daemon` listens.
set -euo pipefail

REC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# Tools live in the repo (demos/recording); everything a take produces or needs to keep lives in
# LANDFALL_DEMO_HOME (default ~/.landfall-demo): venvs, generated seat configs, run files,
# browser profiles, pickjonathan's CLI config, casts and videos. See README.md.
REPO="$(cd "$REC/../.." && pwd -P)"
DEMO_HOME="${LANDFALL_DEMO_HOME:-$HOME/.landfall-demo}"
PY="${PY:-$DEMO_HOME/.venv/bin/python}"
SEATS_DIR="$DEMO_HOME/seats"
RUN_DIR="${RUN_DIR:-$DEMO_HOME/run}"
PROFILE_ROOT="${PROFILE_ROOT:-$DEMO_HOME/profiles}"
CAST_DIR="${CAST_DIR:-$DEMO_HOME/out/casts}"
DEMO="${DEMO_ROOT:-$HOME/demo}"
SIM_WT="${SIM_WORKTREE:-$REPO}"
SIM_CMD="${SIM_CMD:-pnpm nx run simulation:web-edge-demo:live}"
PICK_XDG_CONFIG="${PICK_XDG_CONFIG:-$DEMO_HOME/home2/.config}"
COLS="${COLS:-120}"
ROWS="${ROWS:-36}"
PORT_CLAUDE="${PORT_CLAUDE:-7801}"
PORT_CODEX="${PORT_CODEX:-7802}"
PORT_SHELL="${PORT_SHELL:-7803}"
PORT_SIM="${PORT_SIM:-7804}"
PORT_BJ="${PORT_BJ:-7811}"
PORT_BP="${PORT_BP:-7812}"
LFJ="${LFJ:-/tmp/lfj}"
LFP="${LFP:-/tmp/lfp}"
LFD="${LFD:-/tmp/lfd}"
DEFAULT_RUNTIME="${DEFAULT_RUNTIME:-$HOME/.local/state/landfall/run}"
PICK_SHIM_DIR="$SEATS_DIR/pick-bin"
ALL_SEATS=(jhonny-claude pick-codex pick-shell sim-feed browser-jhonny browser-pickjonathan)
DEFAULT_SEATS=(jhonny-claude pick-codex pick-shell browser-jhonny browser-pickjonathan)
# A modal on screen (permission, trust, approval): /status reports it as "dialog", and /wait_idle
# returns 409 "dialog" as soon as the screen settles on one. "quick safety check" and "trust this
# folder" are Claude Code 2.1.283's folder-trust wording; "do you trust" is the older wording.
DIALOG_RX='(?i)quick safety check|trust this folder|do you want to (proceed|allow|run|make)|would you like to (run|make|allow)|do you trust|enter to confirm|esc to cancel|allow (command|codex|this)'
# Claude Code's folder-trust dialog, for the AUTO_TRUST expect rule. Keyed on phrases present in the
# installed 2.1.283 binary (tests/test_seats.py re-checks that against the binary).
TRUST_RX='(?i)quick safety check|yes, i trust this folder|do you trust the files'

# Runs argv in a new session so the server outlives the shell (and tool call) that started it.
DETACH='import os, sys
try:
    os.setsid()
except OSError:
    pass
os.execvp(sys.argv[1], sys.argv[1:])'

die() { echo "seats: $*" >&2; exit 1; }

canon() {
  case "$1" in
    claude | jhonny-claude) echo jhonny-claude ;;
    codex | pick-codex) echo pick-codex ;;
    shell | pick-shell) echo pick-shell ;;
    sim | feed | sim-feed) echo sim-feed ;;
    bj | browser-jhonny) echo browser-jhonny ;;
    bp | browser-pickjonathan) echo browser-pickjonathan ;;
    *) die "unknown seat '$1' (claude codex shell sim bj bp all)" ;;
  esac
}

port_of() {
  case "$1" in
    jhonny-claude) echo "$PORT_CLAUDE" ;;
    pick-codex) echo "$PORT_CODEX" ;;
    pick-shell) echo "$PORT_SHELL" ;;
    sim-feed) echo "$PORT_SIM" ;;
    browser-jhonny) echo "$PORT_BJ" ;;
    browser-pickjonathan) echo "$PORT_BP" ;;
  esac
}

resolve_seats() { # args -> SEL array
  SEL=()
  if [[ $# -eq 0 ]]; then SEL=("${DEFAULT_SEATS[@]}"); return; fi
  for s in "$@"; do
    if [[ $s == all ]]; then SEL=("${ALL_SEATS[@]}"); return; fi
    SEL+=("$(canon "$s")")
  done
}

port_busy() { lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }
is_ours() { ps -p "$1" -o command= 2>/dev/null | grep -qE 'ptyserve\.py|browser_rec\.mjs'; }
runfield() { "$PY" -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' "$1" "$2"; }

demo_real() { (cd "$DEMO" 2>/dev/null && pwd -P) || echo "$DEMO"; }

# Codex's -c splits the key path on '.' and keeps quote characters, so the per-session trust key
# must be the bare path: projects.<path>.trust_level. That only parses when the path has no '.'
# (and no '=' or quotes); refuse the Codex seat otherwise rather than launch it untrusted.
codex_trust_path() {
  local p
  p="$(demo_real)/pickjonathan"
  if [[ $p == *[.=\"\'[:space:]]* ]]; then
    echo "seats: pick-codex: refusing: '$p' contains '.', '=', a quote or whitespace, so Codex's -c projects.<path>.trust_level override cannot name it (the key is split on '.'). Use a DEMO_ROOT without dots." >&2
    return 1
  fi
  echo "$p"
}

claude_seat_config_ok() { # dir -> 0 if usable as the Claude seat's CLAUDE_CONFIG_DIR
  "$PY" - "$1" <<'PYEOF'
import os, sys
real = os.path.realpath(os.path.expanduser(sys.argv[1]))
home = os.path.realpath(os.path.expanduser("~"))
dot_claude = os.path.realpath(os.path.join(home, ".claude"))
if not os.path.isabs(os.path.expanduser(sys.argv[1])) or real in (home, dot_claude, "/") or real.startswith(dot_claude + os.sep):
    sys.exit(f"seats: CLAUDE_SEAT_CONFIG={sys.argv[1]} is refused (must be an absolute dir that is not $HOME and not under ~/.claude)")
PYEOF
}

# ------------------------------------------------------------------------------------------------
prepare() {
  mkdir -p "$SEATS_DIR" "$RUN_DIR" "$CAST_DIR" "$DEMO/jhonny/runbooks" "$DEMO/pickjonathan"
  for d in "$LFJ" "$LFP" "$LFD" "$LFJ/state" "$LFP/state" "$LFD/shell-b" "$LFD/sim" "$LFD/sim/state"; do
    mkdir -p "$d" && chmod 700 "$d"
  done
  cat >"$LFD/shell-b/config" <<'EOF'
[default]
region = us-east-1
output = json
s3 =
    addressing_style = path
EOF
  cat >"$LFD/shell-b/credentials" <<'EOF'
[default]
aws_access_key_id = test
aws_secret_access_key = test
EOF
  chmod 600 "$LFD/shell-b/config" "$LFD/shell-b/credentials"

  "$PY" - "$SEATS_DIR" "$LFJ" "$TRUST_RX" <<'PYEOF'
import json, os, sys
d, lfj, trust_rx = sys.argv[1], sys.argv[2], sys.argv[3]
hook = lambda ev: [{"type": "command", "command": f"landfall hooks {ev}"}]
settings = {
    "hooks": {
        "Stop": [{"hooks": hook("stop")}],
        "UserPromptSubmit": [{"hooks": hook("user-prompt-submit")}],
        "FileChanged": [{"matcher": "room_events", "hooks": hook("file-changed")}],
        "PreToolUse": [{"matcher": "Bash", "hooks": hook("pre-tool-use")}],
    },
    "statusLine": {"type": "command", "command": "landfall status", "refreshInterval": 5},
    "permissions": {
        "allow": ["mcp__landfall__*"],
        "deny": ["Bash", "Edit", "Write", "NotebookEdit", "WebFetch", "WebSearch"],
    },
}
mcp = {"mcpServers": {"landfall": {"type": "stdio", "command": "landfall", "args": ["serve"],
       "env": {"XDG_RUNTIME_DIR": lfj, "XDG_STATE_HOME": lfj + "/state", "LANDFALL_NOTIFY": "0"}}}}
# Claude Code 2.1.283 reads "Quick safety check: Is this a project you created or one you trust?"
# with "1. Yes, I trust this folder" preselected, so Enter accepts.
trust = [{"name": "claude-folder-trust", "regex": trust_rx, "keys": "enter",
          "once": True, "delay": 0.8, "interruption": False}]
for name, obj in (("jhonny-claude.settings.json", settings), ("jhonny-claude.mcp.json", mcp),
                  ("expect-claude-trust.json", trust)):
    with open(os.path.join(d, name), "w") as f:
        json.dump(obj, f, indent=2)
        f.write("\n")
PYEOF

  # The Codex seat's landfall shim. ~/.codex/hooks.json runs a bare `landfall hooks stop` (and
  # user-prompt-submit, pre-tool-use); Codex may hand hooks, like MCP servers, a filtered env, and then
  # XDG_RUNTIME_DIR=$LFP never reaches them. PATH survives that filtering, so the seat puts this dir
  # first on PATH: whatever env the caller passes, landfall runs with pickjonathan's dirs pinned.
  mkdir -p "$PICK_SHIM_DIR"
  {
    echo '#!/bin/bash'
    echo '# Generated by seats.sh prepare for the pick-codex seat only; do not edit (prepare rewrites it).'
    echo '# Pins pickjonathan'"'"'s landfall dirs, drops this dir from PATH, then runs the next landfall on PATH.'
    printf 'export XDG_CONFIG_HOME=%q XDG_RUNTIME_DIR=%q XDG_STATE_HOME=%q LANDFALL_NOTIFY=0 LANDFALL_HARNESS=codex\n' \
      "$PICK_XDG_CONFIG" "$LFP" "$LFP/state"
    cat <<'SHIM'
if [[ -n ${LANDFALL_SEAT_SHIM:-} ]]; then echo "landfall seat shim: loop (a second shim on PATH?)" >&2; exit 127; fi
export LANDFALL_SEAT_SHIM=1
self=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
IFS=: read -r -a parts <<<"${PATH:-}"
keep=()
for p in "${parts[@]}"; do
  [[ -z $p ]] && continue
  [[ "$(cd "$p" 2>/dev/null && pwd -P)" == "$self" ]] && continue
  keep+=("$p")
done
PATH=$(IFS=:; echo "${keep[*]}")
export PATH
exec landfall "$@"
SHIM
  } >"$PICK_SHIM_DIR/landfall.tmp"
  chmod 755 "$PICK_SHIM_DIR/landfall.tmp"
  mv -f "$PICK_SHIM_DIR/landfall.tmp" "$PICK_SHIM_DIR/landfall"

  # Opt-in: a Claude config dir of the seat's own, with trust for ~/demo/jhonny pre-seeded
  # (projects[<path>].hasTrustDialogAccepted, the key Claude Code itself names in its trust errors).
  # Merged, never overwritten: after the operator's /login the file also holds that session's state.
  if [[ -n ${CLAUDE_SEAT_CONFIG:-} ]]; then
    claude_seat_config_ok "$CLAUDE_SEAT_CONFIG"
    mkdir -p "$CLAUDE_SEAT_CONFIG" && chmod 700 "$CLAUDE_SEAT_CONFIG"
    "$PY" - "$CLAUDE_SEAT_CONFIG" "$(demo_real)/jhonny" <<'PYEOF'
import json, os, sys
d, project = sys.argv[1], sys.argv[2]
p = os.path.join(d, ".claude.json")
data = {}
if os.path.exists(p):
    with open(p, encoding="utf-8") as f:
        data = json.load(f)
data.setdefault("projects", {}).setdefault(project, {})["hasTrustDialogAccepted"] = True
tmp = p + ".seats.tmp"
with open(tmp, "w", encoding="utf-8") as f:
    json.dump(data, f, indent=2)
os.chmod(tmp, 0o600)
os.replace(tmp, p)
PYEOF
  fi

  [[ -f "$PICK_XDG_CONFIG/landfall/credentials.json" ]] ||
    echo "seats: warning: no pickjonathan landfall credentials at $PICK_XDG_CONFIG/landfall/credentials.json" >&2
  [[ ! -e "$LFD/sim/landfall/credentials.json" ]] ||
    echo "seats: warning: $LFD/sim/landfall/credentials.json exists; the sim seat is meant to reach no identity. Remove it." >&2
}

# ------------------------------------------------------------------------------------------------
# seat_argv <seat>: sets KIND and ARGV (the full server command line) for one seat.
seat_argv() {
  local seat=$1 port
  port=$(port_of "$seat")
  # TZ=UTC: the incident's clock is UTC, and a terminal stamping "done 10:56" beside an agent saying 07:56 reads as wrong.
  local pty=("$PY" "$REC/ptyserve.py" --port "$port" --cast-dir "$CAST_DIR" --name "$seat" --cols "$COLS" --rows "$ROWS" --env TZ=UTC)
  local demo_real
  demo_real=$(demo_real)
  KIND=pty
  case "$seat" in
    jhonny-claude)
      local tui=(claude --setting-sources project,local --settings "$SEATS_DIR/jhonny-claude.settings.json"
        --mcp-config "$SEATS_DIR/jhonny-claude.mcp.json" --strict-mcp-config)
      # shellcheck disable=SC2206
      [[ -n ${CLAUDE_ARGS:-} ]] && tui+=($CLAUDE_ARGS)
      [[ -n ${STANDIN:-} ]] && tui=(python3 "$REC/fake_agent.py")
      ARGV=("${pty[@]}" --cwd "$demo_real/jhonny" --title "Jhonny: Claude Code"
        --env "XDG_RUNTIME_DIR=$LFJ" --env "XDG_STATE_HOME=$LFJ/state" --env LANDFALL_NOTIFY=0
        --env CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY=1 --env DISABLE_AUTOUPDATER=1 --env DISABLE_UPDATES=1
        --env CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false --env CLAUDE_CODE_DISABLE_AGENT_VIEW=1
        --unset XDG_CONFIG_HOME
        --prompt '^\s*(?:│\s*)?[>❯](?:\s(?!\s*\d+\.)|$)' --busy '(?i)esc to interrupt' --ignore 'landfall #' --tail 12
        --dialog "$DIALOG_RX")
      if [[ -n ${CLAUDE_SEAT_CONFIG:-} ]]; then
        claude_seat_config_ok "$CLAUDE_SEAT_CONFIG" || return 1
        ARGV+=(--env "CLAUDE_CONFIG_DIR=$("$PY" -c 'import os,sys;print(os.path.realpath(os.path.expanduser(sys.argv[1])))' "$CLAUDE_SEAT_CONFIG")")
      fi
      [[ -n ${AUTO_TRUST:-} ]] && ARGV+=(--expect "$SEATS_DIR/expect-claude-trust.json")
      ARGV+=(-- "${tui[@]}")
      ;;
    pick-codex)
      local trust_path
      trust_path=$(codex_trust_path) || return 1
      local mcp_env="{XDG_CONFIG_HOME=\"$PICK_XDG_CONFIG\", XDG_RUNTIME_DIR=\"$LFP\", XDG_STATE_HOME=\"$LFP/state\", LANDFALL_NOTIFY=\"0\", LANDFALL_HARNESS=\"codex\"}"
      # No quotes around the path in the trust key: Codex keeps them as part of the key (verified with
      # `codex mcp list --json -c 'mcp_servers."qq".command=...'`, which lists a server named "qq" WITH
      # the quotes), so a quoted key never matches the cwd.
      local tui=(codex -C "$trust_path" -a never -s read-only
        --disable shell_tool --disable unified_exec --disable browser_use --disable browser_use_external
        --disable computer_use --disable in_app_browser --disable image_generation --disable apps
        --disable plugins --disable in_app_updates
        -c check_for_update_on_startup=false -c 'web_search="disabled"'
        -c "projects.$trust_path.trust_level=\"trusted\""
        -c 'mcp_servers.landfall.command="landfall"' -c 'mcp_servers.landfall.args=["serve"]'
        -c "mcp_servers.landfall.env=$mcp_env"
        -c 'mcp_servers.landfall.default_tools_approval_mode="approve"')
      # shellcheck disable=SC2206
      [[ -n ${CODEX_ARGS:-} ]] && tui+=($CODEX_ARGS)
      [[ -n ${STANDIN:-} ]] && tui=(python3 "$REC/fake_agent.py")
      ARGV=("${pty[@]}" --cwd "$trust_path" --title "pickjonathan: Codex"
        --env "XDG_CONFIG_HOME=$PICK_XDG_CONFIG" --env "XDG_RUNTIME_DIR=$LFP" --env "XDG_STATE_HOME=$LFP/state"
        --env LANDFALL_NOTIFY=0 --env LANDFALL_HARNESS=codex)
      [[ ${PIN_SHIM:-1} != 0 ]] && ARGV+=(--env "PATH=$PICK_SHIM_DIR:$PATH")
      ARGV+=(--prompt '^\s*(?:│\s*)?[›>❯](?:\s(?!\s*\d+\.)|$)' --busy '(?i)esc to interrupt' --ignore 'landfall #' --tail 12
        --dialog "$DIALOG_RX"
        -- "${tui[@]}")
      ;;
    pick-shell)
      # pickjonathan's own shell: a `landfall ...` typed here must reach pickjonathan's identity and
      # daemon, never the default ~/.config/landfall (Jhonny) or the operator's default-dir daemon.
      ARGV=("${pty[@]}" --cwd "$demo_real/pickjonathan" --title "pickjonathan: zsh"
        --env 'PS1=pickjonathan %% ' --env PROMPT_EOL_MARK= --env HISTFILE=/dev/null
        --env "XDG_CONFIG_HOME=$PICK_XDG_CONFIG" --env "XDG_RUNTIME_DIR=$LFP" --env "XDG_STATE_HOME=$LFP/state"
        --env LANDFALL_NOTIFY=0
        --env "AWS_CONFIG_FILE=$LFD/shell-b/config" --env "AWS_SHARED_CREDENTIALS_FILE=$LFD/shell-b/credentials"
        --unset AWS_PROFILE --unset AWS_ENDPOINT_URL --unset AWS_DEFAULT_PROFILE --unset AWS_ACCESS_KEY_ID
        --unset AWS_SECRET_ACCESS_KEY --unset AWS_SESSION_TOKEN --unset AWS_SECURITY_TOKEN --unset AWS_REGION
        --unset AWS_DEFAULT_REGION --unset AWS_ENDPOINT_URL_S3 --unset PROMPT --unset RPROMPT
        --prompt '^pickjonathan %' --tail 1
        -- zsh -f)
      ;;
    sim-feed)
      local sim=(zsh -f -c "$SIM_CMD; print; print '[feed ended]'; exec zsh -f")
      [[ -n ${SIM_TYPED:-} ]] && sim=(zsh -f)
      # The feed runs no landfall command, but it must not be able to: config and runtime point at an
      # empty dir (no credentials, no daemon socket) and LANDFALL_DAEMON=0 stops a daemon spawn there.
      ARGV=("${pty[@]}" --cwd "$SIM_WT" --title "simulation feed"
        --env AWS_ENDPOINT_URL=https://sandbox-dev.landfalls.ai --env AWS_ACCESS_KEY_ID=test
        --env AWS_SECRET_ACCESS_KEY=test --env AWS_REGION=us-east-1 --env AWS_DEFAULT_REGION=us-east-1
        --env "XDG_CONFIG_HOME=$LFD/sim" --env "XDG_RUNTIME_DIR=$LFD/sim" --env "XDG_STATE_HOME=$LFD/sim/state"
        --env LANDFALL_DAEMON=0 --env LANDFALL_NOTIFY=0
        --env NX_DAEMON=false --env NX_TUI=false --env 'PS1=feed %% ' --env PROMPT_EOL_MARK= --env HISTFILE=/dev/null
        --unset AWS_PROFILE --unset AWS_SESSION_TOKEN --unset AWS_DEFAULT_PROFILE --unset PROMPT --unset RPROMPT
        --prompt '^feed %' --tail 1
        -- "${sim[@]}")
      ;;
    browser-jhonny | browser-pickjonathan)
      KIND=browser
      local person=${seat#browser-}
      ARGV=(node "$REC/browser_rec.mjs" --person "$person" --port "$port" --viewport "${VIEWPORT:-1440x810}" --dsf 2
        --profile "$PROFILE_ROOT/$person")
      # shellcheck disable=SC2206
      [[ -n ${BROWSER_ARGS:-} ]] && ARGV+=($BROWSER_ARGS)
      ;;
  esac
  return 0
}

print_argv() { "$PY" -c 'import shlex, sys; print(shlex.join(sys.argv[1:]))' "$@"; }

wait_ready() { # port seconds
  local port=$1 n=$(($2 * 5)) i
  for ((i = 0; i < n; i++)); do
    curl -s --max-time 1 "http://127.0.0.1:$port/status" >/dev/null 2>&1 && return 0
    sleep 0.2
  done
  return 1
}

start_seat() {
  local seat=$1 port log pid
  port=$(port_of "$seat")
  seat_argv "$seat" || { echo "seats: $seat: not started" >&2; return 1; }
  if [[ -n ${DRY_RUN:-} ]]; then
    echo "# $seat (port $port)"
    print_argv "${ARGV[@]}"
    return 0
  fi
  if [[ -f "$RUN_DIR/$seat.json" ]] && is_ours "$(runfield "$RUN_DIR/$seat.json" pid)"; then
    echo "$seat: already running (pid $(runfield "$RUN_DIR/$seat.json" pid), port $port)"
    return 0
  fi
  port_busy "$port" && { echo "seats: $seat: port $port is already in use by another process; not starting" >&2; return 1; }
  log="$RUN_DIR/$seat.out"
  nohup "$PY" -c "$DETACH" "${ARGV[@]}" >"$log" 2>&1 </dev/null &
  pid=$!
  local wait_s=20
  [[ $KIND == browser ]] && wait_s=60
  if ! wait_ready "$port" "$wait_s"; then
    echo "seats: $seat did not answer on port $port within ${wait_s}s; log: $log" >&2
    tail -5 "$log" >&2 || true
    return 1
  fi
  printf '{"seat": "%s", "kind": "%s", "pid": %s, "port": %s, "log": "%s", "started_epoch_s": %s}\n' \
    "$seat" "$KIND" "$pid" "$port" "$log" "$(date +%s)" >"$RUN_DIR/$seat.json"
  printf '%-22s port %-5s pid %-6s %s\n' "$seat" "$port" "$pid" "http://127.0.0.1:$port/status"
}

stop_seat() {
  local seat=$1 f="$RUN_DIR/$1.json" pid port i
  [[ -f $f ]] || { echo "$seat: not running (no run file)"; return 0; }
  pid=$(runfield "$f" pid)
  port=$(runfield "$f" port)
  if ! is_ours "$pid"; then
    echo "$seat: pid $pid is gone or no longer ours; clearing run file"
    rm -f "$f"
    return 0
  fi
  curl -s --max-time 30 -X POST "http://127.0.0.1:$port/quit" >/dev/null 2>&1 || true
  for ((i = 0; i < 50; i++)); do kill -0 "$pid" 2>/dev/null || break; sleep 0.2; done
  if kill -0 "$pid" 2>/dev/null && is_ours "$pid"; then
    kill -TERM "$pid" 2>/dev/null || true
    for ((i = 0; i < 25; i++)); do kill -0 "$pid" 2>/dev/null || break; sleep 0.2; done
    kill -0 "$pid" 2>/dev/null && is_ours "$pid" && kill -KILL "$pid" 2>/dev/null || true
  fi
  rm -f "$f"
  echo "$seat: stopped (pid $pid, port $port)"
}

status_seat() {
  local seat=$1 f="$RUN_DIR/$1.json" pid port
  if [[ ! -f $f ]]; then printf '%-22s not running\n' "$seat"; return 0; fi
  pid=$(runfield "$f" pid)
  port=$(runfield "$f" port)
  local alive=dead
  is_ours "$pid" && alive=alive
  printf '%-22s port %-5s pid %-6s %-5s ' "$seat" "$port" "$pid" "$alive"
  curl -s --max-time 2 "http://127.0.0.1:$port/status" | "$PY" -c '
import json, sys
try:
    d = json.load(sys.stdin)
except Exception:
    print("(no answer)"); sys.exit()
if "person" in d:
    print("url=%s recording=%s start=%s" % (d.get("url"), d.get("recording"), d.get("startEpochMs")))
else:
    print("child_alive=%s idle=%ss busy=%s prompt=%s dialog=%s recording=%s" % (d["alive"], d["idle_s"], d["busy"], d["prompt_visible"],
          repr(d.get("dialog")) if d.get("dialog") else "-", d["recording"]))
' || echo "(no answer)"
}

# ------------------------------------------------------------------------------------------------
# Rehearsal checks. Nothing here starts or talks to landfall: it reads socket files and daemon logs.
ws_key() { "$PY" -c 'import hashlib, os, sys; print(hashlib.sha256(os.path.realpath(sys.argv[1]).encode()).hexdigest()[:16])' "$1"; }

check_identity() { # label runtime_base workspace_dir: prints findings, returns 1 on any FAIL or WARN
  local label=$1 rt="$2/landfall" ws=$3 key rc=0 att socks
  key=$(ws_key "$ws")
  echo "== $label: workspace $ws (key $key), runtime $rt"
  if [[ -S $rt/daemon.sock ]]; then
    echo "  ok    daemon socket $rt/daemon.sock"
  else
    echo "  FAIL  no daemon socket at $rt/daemon.sock (has the agent made its first landfall call yet?)"; rc=1
  fi
  if [[ -f $rt/daemon.log ]]; then
    att=$(grep -E "attached [^ ]*:$key:" "$rt/daemon.log" | tail -n 3 || true)
    if [[ -n $att ]]; then
      echo "  ok    $rt/daemon.log shows this workspace attached to a room:"
      sed 's/^/          /' <<<"$att"
    else
      echo "  FAIL  $rt/daemon.log has no 'attached ...:$key:...' line (no room joined through this daemon yet)"; rc=1
    fi
  else
    echo "  FAIL  no $rt/daemon.log"; rc=1
  fi
  socks=$(find "$rt/$key" -maxdepth 1 -name '*.sock' 2>/dev/null | wc -l | tr -d ' ')
  echo "  info  $socks per-process socket(s) under $rt/$key"
  # A leak: this workspace reached through the DEFAULT runtime dir, where the operator's daemon is.
  # Nothing but these seats runs in ~/demo/*, so any trace there came from a seat that lost its env.
  if [[ -d $DEFAULT_RUNTIME/$key ]]; then
    echo "  WARN  $DEFAULT_RUNTIME/$key exists: a landfall (hook, status line or MCP server) for this workspace ran with the DEFAULT runtime dir:"
    ls -la "$DEFAULT_RUNTIME/$key" 2>/dev/null | sed 's/^/          /'
    rc=1
  fi
  if [[ -f $DEFAULT_RUNTIME/daemon.log ]] && grep -qE "attached [^ ]*:$key:" "$DEFAULT_RUNTIME/daemon.log"; then
    echo "  WARN  the operator's $DEFAULT_RUNTIME/daemon.log shows this workspace attached:"
    grep -E "attached [^ ]*:$key:" "$DEFAULT_RUNTIME/daemon.log" | tail -n 3 | sed 's/^/          /'
    rc=1
  fi
  return $rc
}

check() {
  local rc=0 what=${1:-all}
  case "$what" in
    codex | pick-codex | claude | jhonny-claude | all) ;;
    *) die "usage: seats.sh check [codex|claude]" ;;
  esac
  if [[ $what != claude && $what != jhonny-claude ]]; then
    check_identity "pickjonathan (pick-codex)" "$LFP" "$(demo_real)/pickjonathan" || rc=1
    cat <<EOF
  next  the Stop hook: with room events unconsumed, end one Codex turn and confirm the nudge shows in
        the Codex seat. If it never does while the checks above pass, Codex runs hooks in a sandbox
        that blocks the socket connect; no env change fixes that, so record it before the take.
EOF
    [[ ${PIN_SHIM:-1} != 0 ]] || echo "  note  PIN_SHIM=0: hooks only get $LFP if Codex passes XDG_RUNTIME_DIR through."
  fi
  if [[ $what != codex && $what != pick-codex ]]; then
    check_identity "Jhonny (jhonny-claude)" "$LFJ" "$(demo_real)/jhonny" || rc=1
  fi
  return $rc
}

creds() { # expiry of each identity's cached access token; prints no token
  "$PY" - "${JHONNY_XDG_CONFIG:-$HOME/.config}/landfall/credentials.json" "$PICK_XDG_CONFIG/landfall/credentials.json" <<'PYEOF'
import datetime, json, sys, time
rows = (("Jhonny (claude seat; shared with the operator's daemon)", sys.argv[1]),
        ("pickjonathan (codex + shell seats)", sys.argv[2]))
stale = False
for label, path in rows:
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
    except FileNotFoundError:
        print(f"{label}: no credentials at {path}")
        stale = True
        continue
    except Exception as e:  # noqa: BLE001
        print(f"{label}: unreadable credentials ({type(e).__name__})")
        stale = True
        continue
    exp, has_rt = d.get("expires_at"), bool(d.get("refresh_token"))
    if not isinstance(exp, (int, float)):
        state = "no expiry recorded"
        stale = True
    else:
        left = (exp - time.time() * 1000) / 60000
        when = datetime.datetime.fromtimestamp(exp / 1000).strftime("%Y-%m-%d %H:%M:%S")
        state = f"access token expires {when} (" + (f"EXPIRED {-left:.0f} min ago" if left < 0 else f"{left:.0f} min left") + ")"
        stale = stale or left < 30
    print(f"{label}: {state}; refresh token {'present' if has_rt else 'ABSENT'}; org {d.get('org_slug')}")
if stale:
    print("Before a take: refresh each identity by hand (one landfall call as that identity), so no seat's first\n"
          "call rotates a refresh token that the operator's daemon or another seat is about to use.")
PYEOF
}

cmd=${1:-help}
shift || true
case "$cmd" in
  prepare) prepare; echo "prepared: $SEATS_DIR, $CAST_DIR, $DEMO/{jhonny,pickjonathan}, $LFJ $LFP $LFD" ;;
  print)
    resolve_seats "$@"
    rc=0
    for s in "${SEL[@]}"; do
      if seat_argv "$s"; then echo "# $s (port $(port_of "$s"))"; print_argv "${ARGV[@]}"; else rc=1; fi
    done
    exit $rc ;;
  start)
    prepare
    resolve_seats "$@"
    rc=0
    for s in "${SEL[@]}"; do start_seat "$s" || rc=1; done
    exit $rc ;;
  status)
    if [[ $# -eq 0 ]]; then SEL=("${ALL_SEATS[@]}"); else resolve_seats "$@"; fi
    for s in "${SEL[@]}"; do status_seat "$s"; done ;;
  screen)
    [[ $# -eq 1 ]] || die "usage: seats.sh screen <seat>"
    s=$(canon "$1")
    curl -s "http://127.0.0.1:$(port_of "$s")/screen" ;;
  stop)
    if [[ $# -eq 0 ]]; then SEL=("${ALL_SEATS[@]}"); else resolve_seats "$@"; fi
    for s in "${SEL[@]}"; do stop_seat "$s"; done ;;
  check) check "$@" ;;
  creds) creds ;;
  help | -h | --help) sed -n '2,/^set -euo/p' "${BASH_SOURCE[0]}" | sed '$d' | sed 's/^# \{0,1\}//' ;;
  *) die "unknown command '$cmd' (prepare print start status screen stop check creds)" ;;
esac
