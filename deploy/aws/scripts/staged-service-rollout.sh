#!/usr/bin/env bash
# staged-service-rollout.sh — recreate the app instance's five Node services
# ONE AT A TIME, waiting for each to report healthy before the next.
#
# Extracted 2026-09-20 so this logic has exactly ONE home. Before this file
# existed, .github/workflows/deploy-aws-dev.yml's `redeploy` job and
# Terraform's own `redeploy_compose` provisioner (app_instance/main.tf) each
# kept an inline copy of this loop. The CI copy got the staged-rollout fix
# after the 2026-09-05 outage (PR #2185's deploy wedged the host — SSM agent
# lost, TLS never completing, ~40 min down — because `docker compose up -d`
# recreated core-api and its three workers plus sandbox-worker simultaneously,
# five Node processes each running `prisma migrate deploy` at boot on a
# 1.8 GB t4g.small while the old five were still exiting). Terraform's own
# redeploy path never got that fix and reproduced the identical wedge on
# 2026-09-20 rolling out specs/20260919-voice-passive-presence — two copies
# of safety-critical logic drifted apart exactly the way two copies do.
#
# Usage: staged-service-rollout.sh <service> [<service> ...]
# Must run from the compose project directory (cwd), after `docker compose
# pull` has already fetched the images this rollout will recreate against.
#
# The gate matches the literal `(healthy)`: `unhealthy` contains `healthy`,
# so a bare substring match would wave a failing service through (caught in
# review of the original CI version); `unhealthy`, `Exited` and `Restarting`
# fail the rollout at once. core-api and sandbox-worker have no healthcheck:
# core-api is ready when Nest logs its start line, sandbox-worker when it has
# stayed Up for 20s.
#
# The core-api log check reads the whole log with `grep -c`, never `grep -q`.
# Under pipefail, `logs | grep -q` fails exactly when it matches early: grep
# exits on the first hit, `docker compose logs` is still writing and dies of
# SIGPIPE (141), and pipefail reports the pipeline as failed. A quiet core-api
# fits in the pipe buffer and got through; a chatty one never became "ready".
# That stopped PR #2288's deploy on 2026-09-29 after core-api, up in 20s,
# timed out at 180s, leaving the three workers on the previous image.
set -euo pipefail

for svc in "$@"; do
  docker compose up -d --no-deps "$svc"
  ok=0
  st=
  for i in $(seq 1 36); do
    sleep 5
    st=$(docker compose ps "$svc" --format "{{.Status}}")
    case "$st" in
      *unhealthy*|Exited*|Restarting*|"")
        echo "$svc failed: ${st:-not running}"
        docker compose logs --tail 40 "$svc"
        exit 1
        ;;
      *"(healthy)"*)
        ok=1
        break
        ;;
    esac
    if [ "$svc" = core-api ] && docker compose logs core-api 2>&1 | grep -c "Nest application successfully started" >/dev/null; then
      ok=1
      break
    fi
    if [ "$svc" = sandbox-worker ] && [ "$i" -ge 4 ]; then
      case "$st" in Up*) ok=1; break;; esac
    fi
  done
  if [ "$ok" = 1 ]; then
    echo "$svc ready: $st"
  else
    echo "$svc did not become ready: $st"
    docker compose logs --tail 40 "$svc"
    exit 1
  fi
done
