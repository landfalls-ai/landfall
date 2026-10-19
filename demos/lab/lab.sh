#!/bin/bash
# The demo lab, from the host's Mac (specs/20261003-040000-demo-lab, Build v1). See README.md.
#
#   lab.sh up [hours]         start the instance (kept up for <hours>, 4 by default), bring MiniStack back
#   lab.sh setup              first time, or after a rebuild: up, the Landfall connections and tokens,
#                             the shop, both agents
#   lab.sh down               stop the instance (the disk stays; about $3 a month)
#   lab.sh status             instance, containers, cluster, shop, and both agents as Landfall sees them
#   lab.sh preflight          before a demo: instance, shop, agents, Loki and Prometheus connections, open rooms
#   lab.sh incident [schema|config|connlimit|both]
#                             the whole demo in one command: break the shop, wait for the Grafana alert to open the room
#                             (about 3 minutes), scope it to the lab, add both agents, start Beacon, print the room link
#   lab.sh break schema|config|connlimit|both
#   lab.sh alert [title]      open a room in Landfall scoped to the lab, add the cluster and the database, start Beacon
#   lab.sh fix schema|config|connlimit|both
#   lab.sh reset              the shop back to its starting point
#   lab.sh archive <id>       archive a rehearsal room (archived rooms teach the second brain nothing)
#   lab.sh invite <name>      a guest's 4-hour kubeconfig and read-only MySQL login, in ~/.landfall-lab/
#   lab.sh revoke <name>
#   lab.sh tokens             mint both agent tokens again and reinstall the agents
#   lab.sh watch [minutes]    wait for the room the alert opens, then scope it to the lab and add both agents
#   lab.sh observe            (re)start the pipeline from MiniStack's CloudWatch and CloudTrail to the observability instance
#   lab.sh box <args>         run box/box.sh on the instance directly (shop, agents, ...)
#
# Uses the host's AWS profile (AWS_PROFILE, default profile otherwise) and the Landfall CLI's login.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
REGION=us-east-1
STATE=$HOME/.landfall-lab
mkdir -p "$STATE" && chmod 700 "$STATE"

say() { echo "[lab] $*"; }
instance() {
  aws ec2 describe-instances --region $REGION --filters Name=tag:landfall:demo-lab,Values=true \
    Name=instance-state-name,Values=pending,running,stopping,stopped \
    --query 'Reservations[0].Instances[0].[InstanceId,State.Name]' --output text
}

box() { # run box/box.sh on the instance with these arguments
  local id payload cmd_id status
  id=$(instance | cut -f1)
  payload=$(COPYFILE_DISABLE=1 tar --no-xattrs -C "$HERE/box" -czf - . | base64 | tr -d '\n')
  cmd_id=$(aws ssm send-command --region $REGION --instance-ids "$id" --document-name AWS-RunShellScript \
    --timeout-seconds 600 --comment "lab" \
    --parameters "$(jq -n --arg p "$payload" --arg a "$*" '{executionTimeout:["1800"],commands:["set -e","rm -rf /opt/lab/box && mkdir -p /opt/lab/box","echo \($p) | base64 -d | tar -xz -C /opt/lab/box","/opt/lab/box/box.sh \($a) 2>&1"]}')" \
    --query Command.CommandId --output text)
  while :; do
    sleep 4
    status=$(aws ssm get-command-invocation --region $REGION --command-id "$cmd_id" --instance-id "$id" --query Status --output text 2>/dev/null || echo Pending)
    case $status in Pending|InProgress|Delayed) continue ;; esac
    aws ssm get-command-invocation --region $REGION --command-id "$cmd_id" --instance-id "$id" \
      --query '[StandardOutputContent,StandardErrorContent]' --output text | sed '/^None$/d'
    [ "$status" = Success ] || { say "box.sh $* ended $status"; return 1; }
    return 0
  done
}

wait_ssm() {
  local id=$1
  for _ in $(seq 90); do
    [ "$(aws ssm describe-instance-information --region $REGION --filters Key=InstanceIds,Values="$id" \
      --query 'InstanceInformationList[0].PingStatus' --output text 2>/dev/null)" = Online ] && return 0
    sleep 5
  done
  say "the instance did not come online in SSM"; return 1
}

# The shop must be taking checkouts with no errors before anything depends on it. A first deploy right
# after the cluster is created can race the database, so reset once, then fail loudly with the evidence.
shop_gate() {
  local tries=0 rate
  while [ $tries -lt 2 ]; do
    for _ in $(seq 18); do
      rate=$(box status 2>/dev/null | grep -o 'errorRatePct":[0-9.]*' | tail -1 | cut -d: -f2)
      [ "$rate" = 0 ] && { say "shop healthy (0% errors)"; return 0; }
      sleep 10
    done
    tries=$((tries + 1))
    [ $tries -lt 2 ] && { say "shop not healthy (error rate ${rate:-unknown}%); resetting it once"; box reset >/dev/null || true; }
  done
  say "the shop is not healthy after a reset; state follows"; box status | tail -25
  return 1
}

cmd_up() {
  local hours=${1:-4} id state until
  read -r id state < <(instance)
  [ "$id" != None ] || { say "no lab instance; apply deploy/aws/envs/demo-lab first"; exit 1; }
  until=$(date -u -v+"${hours}"H +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -d "+$hours hours" +%Y-%m-%dT%H:%M:%SZ)
  aws ec2 create-tags --region $REGION --resources "$id" --tags Key=landfall:keep-until,Value="$until"
  if [ "$state" != running ]; then
    say "starting $id"
    aws ec2 start-instances --region $REGION --instance-ids "$id" >/dev/null
    aws ec2 wait instance-running --region $REGION --instance-ids "$id"
  fi
  wait_ssm "$id"
  say "kept up until $until (the stale-lab stopper stops it after that)"
  local out
  out=$(box up) || { echo "$out"; return 1; }
  echo "$out" | grep '^\[lab\]' || true
  box observe || say "the observability pipeline did not start (is /landfall-lab/observability/private-ip set?)"
  if echo "$out" | grep -q 'cluster recreated'; then
    node "$HERE/landfall.mjs" rebind kubernetes
    box shop || say "box shop failed; the gate below will reset it"
    shop_gate || return 1
    box agents
  else
    shop_gate || return 1
  fi
}

put_token() { # kind
  local f
  f=$(mktemp); chmod 600 "$f"
  node "$HERE/landfall.mjs" mint "$1" > "$f"
  aws ssm put-parameter --region $REGION --name "/landfall-lab/agent-token/$1" --type SecureString \
    --overwrite --value "file://$f" >/dev/null
  rm -f "$f"
  say "minted the $1 agent token into SSM"
}

cmd_tokens() {
  node "$HERE/landfall.mjs" connect
  put_token kubernetes
  put_token mysql
  box agents
}

cmd_invite() {
  local name=${1:?invite <name>} dir
  box invite "$name"
  dir=$STATE/invites/$name; mkdir -p "$dir"; chmod 700 "$dir"
  aws ssm get-parameter --region $REGION --name "/landfall-lab/invites/$name" --with-decryption \
    --query Parameter.Value --output text > "$dir/invite.json"
  chmod 600 "$dir/invite.json"
  jq -r '"apiVersion: v1\nkind: Config\nclusters:\n- name: lab\n  cluster:\n    server: \(.kubernetes.server)\n    tls-server-name: \(.kubernetes.tlsServerName)\n    certificate-authority-data: \(.kubernetes.ca)\nusers:\n- name: guest\n  user:\n    token: \(.kubernetes.token)\ncontexts:\n- name: lab\n  context:\n    cluster: lab\n    user: guest\n    namespace: \(.kubernetes.namespace)\ncurrent-context: lab"' \
    "$dir/invite.json" > "$dir/kubeconfig"
  jq -r '"# Landfall demo lab\n\nKubernetes (read-only, namespace shop, valid 4 hours):\n\n    export KUBECONFIG=$PWD/kubeconfig\n    kubectl get pods\n\nMySQL (read-only, TLS required):\n\n    mysql -h \(.mysql.host) -P \(.mysql.port) -u \(.mysql.user) -p --ssl-mode=REQUIRED \(.mysql.database)\n    password: \(.mysql.password)\n"' \
    "$dir/invite.json" > "$dir/README.md"
  rm -f "$dir/invite.json"
  chmod 600 "$dir"/*
  say "guest bundle for $name in $dir (kubeconfig and README.md); send it privately, never by email"
}

cmd_incident() {
  local scenario=${1:-schema} out pid
  case $scenario in schema|config|connlimit|both) ;; *) echo "incident schema|config|connlimit|both"; exit 2 ;; esac
  # Never break a shop that is not healthy, and clear stale alert rooms: an open one swallows the new alert.
  shop_gate || { say "refusing to start: fix the shop first (./lab.sh reset)"; exit 1; }
  node "$HERE/landfall.mjs" archive-alert-rooms
  out=$(mktemp)
  node "$HERE/landfall.mjs" watch 8 > "$out" 2>&1 &
  pid=$!
  if [ "$scenario" = both ]; then box break schema && box break config; else box break "$scenario"; fi
  say "broken ($scenario). Grafana fires in about 3 minutes and the room opens by itself; waiting for it."
  if wait $pid; then cat "$out"; rm -f "$out"; return 0; fi
  cat "$out"; rm -f "$out"
  say "the alert opened no room; opening one by hand"
  node "$HERE/landfall.mjs" alert "checkout-api: order error rate above 20% for 2 minutes" sev2
}

cmd_preflight() {
  local id state until
  read -r id state < <(instance)
  until=$(aws ec2 describe-tags --region $REGION --filters Name=resource-id,Values="$id" Name=key,Values=landfall:keep-until --query 'Tags[0].Value' --output text)
  say "instance $id is $state, kept up until $until (UTC)"
  [ "$state" = running ] || { say "not running: ./lab.sh up 6"; return 1; }
  box status | grep -E 'ministack|lab-obs|ministack-bridge|landfall|checkout-api|catalog|loadgen|Ready|READY' | head -20
  node "$HERE/landfall.mjs" agents
  node "$HERE/landfall.mjs" health loki
  node "$HERE/landfall.mjs" health prometheus
  node "$HERE/landfall.mjs" open-rooms
}

cmd=${1:-}; shift || true
case "$cmd" in
  up) cmd_up "$@" ;;
  setup) cmd_up "${1:-4}"; node "$HERE/landfall.mjs" connect; put_token kubernetes; put_token mysql; box shop; box agents; box observe; box status ;;
  down)
    id=$(instance | cut -f1)
    aws ec2 delete-tags --region $REGION --resources "$id" --tags Key=landfall:keep-until
    aws ec2 stop-instances --region $REGION --instance-ids "$id" >/dev/null
    say "stopping $id" ;;
  status) instance; box status; node "$HERE/landfall.mjs" agents ;;
  break|fix)
    what=${1:?$cmd schema|config|connlimit|both}
    if [ "$what" = both ]; then box "$cmd" schema; box "$cmd" config; else box "$cmd" "$what"; fi ;;
  incident) cmd_incident "$@" ;;
  preflight) cmd_preflight ;;
  alert)
    # Normally the alert opens the room itself: the Grafana rule on the checkout error rate posts to
    # Landfall's /triggers/grafana. This opens one by hand when the pipeline is not running.
    title=${1:-"checkout-api: order error rate above 20% for 2 minutes"}
    node "$HERE/landfall.mjs" alert "$title" sev2 ;;
  reset) box reset ;;
  observe) box observe ;;
  watch) node "$HERE/landfall.mjs" watch "$@" ;;
  archive) node "$HERE/landfall.mjs" archive "${1:?archive <incident-id>}" ;;
  invite) cmd_invite "$@" ;;
  revoke) box revoke "${1:?revoke <name>}"; rm -rf "$STATE/invites/${1}" ;;
  tokens) cmd_tokens ;;
  box) box "$@" ;;
  *) sed -n 2,21p "$0"; exit 2 ;;
esac
