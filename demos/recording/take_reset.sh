#!/usr/bin/env bash
# take_reset.sh: put the web-edge-demo incident back to "fault, freshly seeded" for a new take.
# Off camera. Stops the sim feed seat, recreates the hosted sandbox's LocalStack container (CloudWatch
# data cannot be deleted, so a clean chart needs a fresh container), waits for it, and re-seeds.
# Does NOT start the feed: `seats.sh start sim` does that, recorded, when the take begins.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
BOX=i-087318982cda2f3a4
REGION=us-east-1
SIM_WT="${SIM_WORKTREE:-$(cd "$HERE/../.." && pwd -P)}"  # the repo: web-edge-demo shipped in #2283

echo "== stop the sim feed seat (if running)"
"$HERE/seats.sh" stop sim 2>/dev/null || true

echo "== recreate the sandbox LocalStack container"
CID=$(aws ssm send-command --region $REGION --instance-ids $BOX --document-name AWS-RunShellScript \
  --comment "demo take: fresh sandbox" \
  --parameters 'commands=["cd /opt/landfall","docker compose up -d --no-deps --force-recreate localstack 2>&1 | tail -2"]' \
  --query Command.CommandId --output text)
until s=$(aws ssm get-command-invocation --region $REGION --command-id "$CID" --instance-id $BOX --query Status --output text 2>/dev/null) \
  && [[ $s == Success || $s == Failed ]]; do sleep 3; done
echo "   ssm: $s"

echo "== wait for the sandbox (cloudwatch running)"
for _ in $(seq 1 40); do
  if curl -s -m 5 https://sandbox-dev.landfalls.ai/_localstack/health | grep -qE '"cloudwatch": ?"(running|available)"'; then ok=1; break; fi
  sleep 3
done
[[ ${ok:-0} == 1 ]] || { echo "sandbox not healthy" >&2; exit 1; }
curl -s https://sandbox-dev.landfalls.ai/_localstack/health | python3 -c 'import json,sys; d=json.load(sys.stdin); print("   localstack", d["version"], {k: d["services"].get(k) for k in ("s3","logs","cloudwatch")})'

echo "== seed"
cd "$SIM_WT"
export AWS_ENDPOINT_URL=https://sandbox-dev.landfalls.ai AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test AWS_REGION=us-east-1 AWS_DEFAULT_REGION=us-east-1
pnpm nx run simulation:web-edge-demo:seed 2>&1 | grep -E "^\[web-edge-demo\]|canary|rollout" | tail -8
pnpm nx run simulation:web-edge-demo:status 2>&1 | grep -E "^(control|seed|s3)|canary" | tail -5
