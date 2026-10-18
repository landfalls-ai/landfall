#!/usr/bin/env bash
# Send a `docker compose`-rolling-out shell script to the already-running app instance over SSM
# RunCommand, and wait for it to finish. Called from two places, deliberately kept identical
# between them: Terraform's `null_resource.redeploy_compose` (modules/app_instance/main.tf), which
# rolls out BOTH a config change (rendered .env/docker-compose.yml/Caddyfile) AND an image change,
# and .github/workflows/deploy-aws-dev.yml's `redeploy` job, which only ever rolls out an image
# change (no SSM parameter changed, so there is nothing to re-render — see the caller's own
# COMMANDS_JSON for what it actually runs on the instance).
#
# The commands to run ON THE INSTANCE are supplied as a ready-made `--cli-input-json` payload
# (COMMANDS_JSON below) rather than assembled here — Terraform builds its own via `jsonencode()`,
# never an interpolated heredoc, specifically so a `$(...)` meant to run on the EC2 instance can
# never be misread as something to run on the CALLER's machine (the exact footgun this repo's own
# git history has a scar from — see main.tf's prior version of this provisioner).
#
# Usage (all via environment variables, not args — Terraform's `local-exec` `environment` block is
# the one way to hand a value to a subprocess without it passing through a shell a second time):
#   INSTANCE_ID    the EC2 instance id
#   REGION         aws region
#   COMMANDS_JSON  a complete `{"Parameters":{"commands":[...]}}` JSON document
#   STRICT         "true" | "false" (default "false")
#                  Terraform's own call to this script (first-boot-adjacent, config-only changes)
#                  leaves this false: if the instance never reports SSM-Online, that's tolerated —
#                  user_data will still boot it correctly, so the FIRST apply after `terraform
#                  apply` creates a brand-new instance is expected to hit exactly this case.
#                  A CI-triggered redeploy of an ALREADY-RUNNING instance has no such excuse: a
#                  transient SSM Agent hiccup must fail the workflow loudly, not report green while
#                  deploying nothing. CI always passes STRICT=true.
set -euo pipefail

: "${INSTANCE_ID:?INSTANCE_ID is required}"
: "${REGION:?REGION is required}"
: "${COMMANDS_JSON:?COMMANDS_JSON is required}"
STRICT="${STRICT:-false}"

echo "Waiting for ${INSTANCE_ID} to register with SSM..."
STATE="None"
for _ in $(seq 1 30); do
  STATE=$(aws ssm describe-instance-information \
    --filters "Key=InstanceIds,Values=${INSTANCE_ID}" \
    --query "InstanceInformationList[0].PingStatus" --output text \
    --region "$REGION" 2>/dev/null || echo "None")
  if [ "$STATE" = "Online" ]; then break; fi
  sleep 10
done

if [ "$STATE" != "Online" ]; then
  if [ "$STRICT" = "true" ]; then
    echo "Instance never came Online in SSM — failing (STRICT=true, this is a redeploy of an already-running instance)."
    exit 1
  fi
  echo "Instance never came Online in SSM — skipping redeploy (it will still boot correctly via user_data)."
  exit 0
fi

PARAMS_FILE=$(mktemp)
trap 'rm -f "$PARAMS_FILE"' EXIT
printf '%s' "$COMMANDS_JSON" > "$PARAMS_FILE"

CMD_ID=$(aws ssm send-command \
  --instance-ids "$INSTANCE_ID" \
  --document-name "AWS-RunShellScript" \
  --region "$REGION" \
  --cli-input-json "file://${PARAMS_FILE}" \
  --query "Command.CommandId" --output text)
echo "Sent SSM command ${CMD_ID}, waiting for completion..."

# A plain `aws ssm wait command-executed` gives up too early on a first boot (the command can
# block on `cloud-init status --wait` for however long dnf/docker/image-pull takes, well past the
# waiter's fixed default attempt budget) — poll manually instead, with a generous ceiling (~15 min).
STATUS="InProgress"
for _ in $(seq 1 90); do
  STATUS=$(aws ssm get-command-invocation --command-id "$CMD_ID" --instance-id "$INSTANCE_ID" --region "$REGION" --query Status --output text 2>/dev/null || echo "InProgress")
  case "$STATUS" in
    Pending|InProgress|Delayed) sleep 10 ;;
    *) break ;;
  esac
done

echo "SSM command status: ${STATUS}"
if [ "$STATUS" != "Success" ]; then
  # Both streams: `docker compose` writes its progress to stderr, and the staged rollout says which
  # service failed, and prints its last log lines, on stdout. Printing only stderr hid why
  # sandbox-worker crash-looped on 2026-10-18 (#2404). SSM returns the first 24,000 characters of each.
  echo "--- stdout ---"
  aws ssm get-command-invocation --command-id "$CMD_ID" --instance-id "$INSTANCE_ID" --region "$REGION" --query StandardOutputContent --output text
  echo "--- stderr ---"
  aws ssm get-command-invocation --command-id "$CMD_ID" --instance-id "$INSTANCE_ID" --region "$REGION" --query StandardErrorContent --output text
  exit 1
fi
