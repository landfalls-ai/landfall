# Quickstart: Centralized Log Collection

How to deploy, use, and tune this feature. Assumes 035's environment is already standing — see
`deploy/aws/README.md` for that. Everything here is additive to the existing runbook.

## Prerequisites

- 035 applied for the target environment (`dev` is live; `prod` is not yet applied).
- AWS CLI credentials for the account, `us-east-1`.
- The `landfall-budget-alerts` SNS email subscription **confirmed** (035's manual step) — the
  volume alarm delivers through it, so an unconfirmed subscription means silent alarms.

## Deploying

Order matters only in that `envs/shared` must be applied before the environment roots, which is
already 035's rule.

```bash
# 1. Shared — creates the landfall-logs-reader policy and updates the cost-report Lambda
cd deploy/aws/envs/shared
terraform init -backend-config="bucket=<state-bucket-name>"
terraform apply

# 2. The environment — creates its log groups + volume alarm, then rolls the new
#    docker-compose logging config out to the RUNNING instance
cd ../dev
terraform apply
```

**No instance replacement happens.** The `logging:` blocks land in
`templates/docker-compose.yml.tftpl` → the `/landfall-compose/{env}/docker-compose-yml` SSM
parameter → `null_resource.redeploy_compose`, which sends an SSM Run Command to the live instance
and runs `docker compose up -d`. Containers restart; the instance does not.

**Expect `terraform apply` to show**, for `envs/dev`: 9 `aws_cloudwatch_log_group` creations, 1
`aws_cloudwatch_metric_alarm` creation, 1 in-place IAM role-policy update (the narrowed write
grant), and a replacement of the two `null_resource`s that roll out compose. If you see an
`aws_instance` replacement, **stop** — something changed `user_data`, which this feature must not.

## Verifying it worked (maps to spec.md Success Criteria)

```bash
# SC-004 — every expected group exists and is receiving data (9 in dev, 9 in prod)
aws logs describe-log-groups --log-group-name-prefix /landfall/dev \
  --query 'logGroups[].{name:logGroupName,retention:retentionInDays,bytes:storedBytes}' --output table

# G4 — the 036 sandbox is deliberately NOT collected; this must return nothing
aws logs describe-log-groups --log-group-name-prefix /landfall/dev/localstack \
  --query 'logGroups[].logGroupName' --output text

# SC-001 / FR-002 — a real line, with its JSON fields individually queryable.
# This is THE acceptance check: if `level` and `context` come back as columns rather than
# being buried in @message, the whole mechanism choice is validated.
QID=$(aws logs start-query \
  --log-group-names /landfall/dev/core-api /landfall/dev/gateway \
  --start-time $(($(date +%s) - 3600)) --end-time $(date +%s) \
  --query-string 'fields @timestamp, @log, level, context, message | sort @timestamp desc | limit 20' \
  --query queryId --output text)
sleep 5 && aws logs get-query-results --query-id "$QID"

# FR-003 — severity filter across services
#   ... --query-string 'fields @timestamp, @log, level, message | filter level in ["error","fatal"] | sort @timestamp desc'

# Story 1 scenario 3 — trace correlation
#   ... --query-string 'fields @timestamp, @log, context, message | filter traceId = "<trace-id>" | sort @timestamp asc'
```

The full canned query set is in `contracts/log-groups.md` §4.

**Day-to-day, use the console**: CloudWatch → Logs Insights → select the `/landfall/dev/` groups →
paste a query from the contract. That is the intended engineer workflow (FR-003), and it needs no
SSM session at all.

## Granting someone read access (FR-003 / SC-006)

Terraform creates the policy but attaches it to nothing — there is no human IAM principal in this
account's Terraform state. Attach it deliberately:

```bash
aws iam attach-user-policy --user-name <engineer> \
  --policy-arn "$(cd deploy/aws/envs/shared && terraform output -raw logs_reader_policy_arn)"
# or --role-name for an SSO/assumed role
```

This is read-only: no `Put*`, no `Delete*`, and notably no `PutRetentionPolicy`, so a reader cannot
extend retention and create storage cost.

## Watching the budget

Two signals, both on 035's existing channels — nothing new to subscribe to:

1. **The twice-daily cost-report email** now carries a `Log volume (month-to-date)` block showing
   each environment's GB and the combined percentage of the 5 GB free-tier ingest. This is the
   *trend* signal — check it, not the alarm, to see volume creeping up.
2. **The daily `IncomingBytes` alarm** (dev 34 MB/day, prod 100 MB/day) fires to the
   `landfall-budget-alerts` SNS topic. This is the *threshold* signal.

Check month-to-date volume by hand at any time:

```bash
aws cloudwatch get-metric-statistics --namespace AWS/Logs --metric-name IncomingBytes \
  --dimensions Name=LogGroupName,Value=/landfall/dev/core-api \
  --start-time "$(date -u -v1d +%Y-%m-01T00:00:00Z 2>/dev/null || date -u +%Y-%m-01T00:00:00Z)" \
  --end-time "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --period 86400 --statistics Sum
```

**If the alarm fires**, it means volume is trending over that environment's allocation — not that
anything is broken and **not** that logs are being dropped (nothing throttles; FR-005). In order of
preference: (a) find the noisy source with query Q4 in the contract and fix the code that is
over-logging; (b) shorten that group's retention; (c) accept the overage — it is $0.50/GB, so even
a sustained 1 GB/month overrun is $0.50/month; (d) if volume is structurally high, adopt the
Fluent Bit "Tier B" path (research.md Decision 1) to sample before ingest.

## Tuning retention

One map per environment in `envs/{dev,prod}/main.tf`:

```hcl
module "logging" {
  # ...
  retention_days = {
    default = 7   # application tier
    caddy   = 3   # highest volume, lowest diagnostic value per byte
    nats    = 3
    redis   = 3
  }
}
```

`terraform apply` changes retention **in place** — it does not recreate groups, and shortening
retention deletes data older than the new window on CloudWatch's next sweep.

After ~2 weeks of real data, replace research.md Decision 3's *estimated* volume table with
measured numbers and re-derive the retention and alarm thresholds (task T021). The estimates were
sized to tolerate being wrong by ~3×, but they are estimates.

## Costs to know about

| | |
|---|---|
| Ingest / storage | **$0** at expected volume — inside the always-free 5 GB + 5 GB. Overage is $0.50/GB, billed, never dropped. |
| Alarms | **$0** — 2 of the always-free 10. |
| Cost-report `GetMetricData` | ~**$0.007/month**. The only new recurring charge. |
| **Logs Insights queries** | **$0.005 per GB scanned — NOT free.** Trivial for interactive use (the largest possible single query over all retained data is ~$0.005), but **never poll Insights from a script over wide time ranges** — that is the one way this feature could produce a surprising bill. Use `FilterLogEvents` or narrow time ranges for anything automated. |

## Reading logs during an incident, without CloudWatch

The 035 runbook's `docker logs <container>` over SSM is expected to keep working: Docker's
dual-logging cache retains a local buffer even when a non-`json-file` driver is configured. Task
T022 verifies this explicitly on the live instance. If it does not hold, the runbook's
`docker logs` step is superseded by the CloudWatch path above — which is the point of the feature —
but you should know which is true before you need it at 3am.

## What is deliberately not here

- **Metrics** — out of scope (FR-010). research.md Decision 9 records what a future spec must
  decide and why metrics cost structurally more than logs ($0.30/custom metric/month).
- **The 036 LocalStack sandbox's logs** — excluded on purpose (attacker-controlled volume, no
  diagnostic value). Caddy's access log still records every request to it.
- **RDS database logs in prod** — `enabled_cloudwatch_logs_exports` left off deliberately.
- **Alerting on log content** (e.g. "page me on 5 errors/min") — that needs metric filters, which
  create billable custom metrics. Out of scope; noted as a costed future option.
