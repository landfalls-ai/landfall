#!/usr/bin/env bash
# session.sh: everything the host runs for a live two-person session, in one place.
# The simulation itself is libs/simulation's cascade-demo; this wraps it with the hosted
# sandbox's address, the production box's id and the organization setting the session uses.
#
#   session.sh check              preflight: sandbox, API, CLI login, versions
#   session.sh login              refresh the landfall CLI's access token (before the call, never during)
#   session.sh fresh              recreate the hosted sandbox's LocalStack container (clean charts)
#   session.sh seed               build the network, plant the config, write an hour of healthy history
#   session.sh live               the feed, kept awake; run it in its own terminal, never on a shared screen
#   session.sh arm [3-8]          the fault fires at a hidden minute inside the window (minutes from now)
#   session.sh drift              act 2: a pipeline puts every route back
#   session.sh status | reveal    where the story is | plus the zone, the fault time and the cause
#   session.sh fault | heal       start the network event now | end it
#   session.sh fix <flags>        rehearsals only: --routes=independent|partial|consolidated --config=guard|shed|bad
#   session.sh mem                the sandbox container's memory on the production box
#   session.sh governance show|off|on   "Admins may admit items directly" for the landfall organization
#
# Env: SANDBOX_URL (default the hosted sandbox; set http://localhost:4566 for a local rehearsal),
# LANDFALL_DEMO_HOME (default ~/.landfall-demo), ORG (default landfall).
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd -P)
REPO=$(cd "$HERE/../.." && pwd -P)
BOX=i-087318982cda2f3a4
REGION=us-east-1
SANDBOX_URL="${SANDBOX_URL:-https://sandbox-dev.landfalls.ai}"
STATE="${LANDFALL_DEMO_HOME:-$HOME/.landfall-demo}/cascade"
ORG="${ORG:-landfall}"
mkdir -p "$STATE"

sim() {
  ( cd "$REPO" && AWS_ENDPOINT_URL="$SANDBOX_URL" AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test \
      AWS_REGION=us-east-1 AWS_DEFAULT_REGION=us-east-1 SIM_CASCADE_BASE="$STATE/session" \
      pnpm exec ts-node --project libs/simulation/tsconfig.lib.json -r tsconfig-paths/register \
      libs/simulation/src/cascade-demo/cli.ts "$@" )
}

ssm() { # ssm "<comment>" "<one shell line>"
  local cid s
  cid=$(aws ssm send-command --region $REGION --instance-ids $BOX --document-name AWS-RunShellScript \
    --comment "$1" --parameters "commands=[\"$2\"]" --query Command.CommandId --output text)
  until s=$(aws ssm get-command-invocation --region $REGION --command-id "$cid" --instance-id $BOX --query Status --output text 2>/dev/null) \
    && [[ $s != Pending && $s != InProgress && $s != Delayed ]]; do sleep 3; done
  aws ssm get-command-invocation --region $REGION --command-id "$cid" --instance-id $BOX --query StandardOutputContent --output text
  [[ $s == Success ]]
}

health() { curl -s -m 8 "$SANDBOX_URL/_localstack/health"; }

services_ready() {
  health | python3 -c '
import json, sys
try:
    s = json.load(sys.stdin)["services"]
except Exception:
    sys.exit(1)
ok = lambda k: s.get(k) in ("available", "running")
sys.exit(0 if all(ok(k) for k in ("s3", "logs", "cloudwatch")) else 1)'
}

api() { # api METHOD PATH [json-body]: one call to the Landfall API as the signed-in CLI user
  node -e '
const fs = require("fs"), os = require("os"), path = require("path");
const c = JSON.parse(fs.readFileSync(path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "landfall", "credentials.json"), "utf8"));
const [method, p, body] = process.argv.slice(1);
fetch(c.instance.api + p, { method, headers: { authorization: "Bearer " + c.access_token, "content-type": "application/json" }, body: body || undefined })
  .then(async (r) => { const t = await r.text(); if (!r.ok) { console.error(method, p, r.status, t.slice(0, 200)); process.exit(1); } console.log(t); });
' "$@"
}

case "${1:-}" in
  check)
    echo "== sandbox $SANDBOX_URL"
    health | python3 -c 'import json,sys; d=json.load(sys.stdin); print("   localstack", d["version"], {k:v for k,v in d["services"].items() if v!="disabled"})' || echo "   NOT REACHABLE"
    health | grep -q '"ec2": *"\(available\|running\)"' && echo "   ec2: yes (real route tables)" || echo "   ec2: NO (the routes will live in S3)"
    echo "== Landfall API"
    curl -s -m 8 -o /dev/null -w "   api.landfalls.ai/health/live %{http_code}\n" https://api.landfalls.ai/health/live
    echo "== landfall CLI"
    echo "   $(landfall --version 2>&1 | head -1)"
    node -e '
const fs=require("fs"),os=require("os"),path=require("path");
try { const c=JSON.parse(fs.readFileSync(path.join(os.homedir(),".config","landfall","credentials.json"),"utf8"));
  const left=Math.round((Number(c.expires_at)-Date.now())/60000);
  console.log("   login: org "+c.org_slug+", access token "+(left>0?"valid for "+left+" min":"EXPIRED "+(-left)+" min ago (run: session.sh login)")); }
catch { console.log("   login: none (run: landfall login)"); }'
    echo "== organization setting"
    if settings=$(api GET "/o/$ORG/governance-settings" 2>/dev/null); then
      echo "$settings" | python3 -c 'import json,sys; print("   adminAdmitEnabled =", json.load(sys.stdin).get("adminAdmitEnabled"), "(the session wants False)")'
    else
      echo "   could not read it (login expired? run: session.sh login)"
    fi
    echo "== simulation"
    sim status | sed 's/^/   /'
    ;;
  fresh)
    echo "== recreate the sandbox LocalStack container (only that container)"
    ssm "live session: fresh sandbox" "cd /opt/landfall && docker compose up -d --no-deps --force-recreate localstack 2>&1 | tail -1"
    echo "== wait for the sandbox"
    for _ in $(seq 1 40); do services_ready && break; sleep 3; done
    services_ready || { echo "sandbox not healthy" >&2; exit 1; }
    health | python3 -c 'import json,sys; d=json.load(sys.stdin); print("   localstack", d["version"], {k:v for k,v in d["services"].items() if v!="disabled"})'
    ;;
  login)
    # Refreshes the CLI's access token (it lasts an hour). Do it before the call, not during:
    # it rotates the refresh token a running agent's landfall also holds.
    node "$REPO/demos/recording/refresh_cli_token.mjs"
    ;;
  seed) shift; sim seed "$@" ;;
  live)
    shift
    echo "Keep this terminal off any shared screen. Ctrl-C stops the feed."
    if command -v caffeinate >/dev/null; then caffeinate -dims -w $$ & fi
    sim live "$@"
    ;;
  arm) sim arm ${2:+--window="$2"} ;;
  fault | heal | drift | status | reset) sim "$1" ;;
  reveal) sim status --reveal ;;
  fix) shift; sim fix "$@" ;;
  mem)
    ssm "live session: sandbox memory" "docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' landfall-localstack-1; free -m | sed -n 2,3p"
    ;;
  governance)
    case "${2:-show}" in
      show) api GET "/o/$ORG/governance-settings" ;;
      off) api PATCH "/o/$ORG/governance-settings" '{"adminAdmitEnabled":false}' ;;
      on) api PATCH "/o/$ORG/governance-settings" '{"adminAdmitEnabled":true}' ;;
      *) echo "governance show|off|on" >&2; exit 2 ;;
    esac
    ;;
  *)
    sed -n '2,21p' "$0" | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac
