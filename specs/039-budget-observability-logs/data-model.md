# Data Model: Budget-Conscious Observability — Centralized Log Collection

Following 035's convention, "data model" here means **the Terraform resource/state model** plus
**the shape of the log record itself** — the only genuine data entity this feature has. There is
no database change, no Prisma migration, and no application schema of any kind.

Entities map 1:1 to spec.md's Key Entities: Log Record, Log Group/Stream, Retention Policy,
Volume/Budget Signal, Log Read Permission.

---

## Log Record

The unit of data. **This feature does not define or change it** — `libs/observability`'s
`StructuredLogger` already produces it (`libs/observability/src/logging/structured-logger.ts`).
Recorded here because FR-002 makes its field set a contract that collection must preserve.

| Field | Type | Always present? | Source | Queryable after collection |
|---|---|---|---|---|
| `level` | string — one of `log`/`error`/`warn`/`debug`/`verbose`/`fatal` | yes | `StructuredLogger.emit()` | **yes** (FR-003 severity filter) |
| `message` | string | yes | stringified; an `Error` becomes its `.stack` | **yes** |
| `context` | string | practically always | logger construction (`createLogger('core-api')`) or Nest's trailing-string convention | **yes** |
| `timestamp` | string, ISO-8601 | yes | `new Date().toISOString()` | **yes** (distinct from CloudWatch's own `@timestamp`) |
| `traceId` | string, hex | only when a span is active | OpenTelemetry `trace.getActiveSpan()` | **yes** (Story 1 scenario 3) |
| `spanId` | string, hex | only when a span is active | same | **yes** |
| `details` | any (object, or array when >1 arg) | only when extra args were passed | remaining `optionalParams` | **partially** — nested keys are addressable as `details.foo`, subject to CloudWatch's discovered-field limits |

**Stream routing**: `error` and `fatal` are written to **stderr**; every other level to **stdout**.
Both are captured — the `awslogs` driver collects both streams into the same log stream, so
severity filtering must use the `level` **field**, never the OS stream.

**Non-JSON records.** Containers that do not use `StructuredLogger` (`billing`, `nats`, `redis`,
`postgres`, `keycloak`, and Caddy's non-access output) produce lines with **no** fields above.
They are stored as plain text in `@message` and remain full-text searchable (FR-002a). A
multi-line JVM stack trace from Keycloak arrives as **one record per line** — an accepted
limitation (research.md Decisions 1 and 8).

**Billed size** = message bytes + **26 bytes** of per-event overhead. Planning figure: **350 bytes**
(research.md Decision 3).

---

## Log Group

The per-environment, per-service destination. One `aws_cloudwatch_log_group` **resource per entry
below**, owned by Terraform — never auto-created by the log driver (research.md Decision 2, which
is the feature's primary cost control: an auto-created group defaults to *never expire*).

**Name**: `/landfall/{environment}/{service}` · **Class**: Standard · **Encryption**: CloudWatch's
default service-side encryption (no customer KMS key — consistent with 035 Decision 10's use of
default AWS-managed keys at no extra cost).

| Log group | Tier | dev retention | prod retention | Exists in |
|---|---|---|---|---|
| `/landfall/{env}/core-api` | application | 7 d | 14 d | both |
| `/landfall/{env}/gateway` | application | 7 d | 14 d | both |
| `/landfall/{env}/billing` | application | 7 d | 14 d | both |
| `/landfall/{env}/sandbox-worker` | application | 7 d | 14 d | both |
| `/landfall/{env}/openfga` | application | 7 d | 14 d | both |
| `/landfall/{env}/postgres` | application | 7 d | — | **dev only** (containerized DB — 035 Decision 5) |
| `/landfall/{env}/keycloak` | application | — | 14 d | **prod only** (035 Decision 0) |
| `/landfall/{env}/caddy` | edge/infra | 3 d | 7 d | both |
| `/landfall/{env}/nats` | edge/infra | 3 d | 7 d | both |
| `/landfall/{env}/redis` | edge/infra | 3 d | 7 d | both |

**9 groups in dev, 9 in prod → 18 total.** (Ten distinct names, two of which are
environment-conditional: `postgres` exists only in dev, `keycloak` only in prod.)

**Deliberately absent**: `localstack` (the feature-036 public demo sandbox). It keeps Docker's
default `json-file` driver and ships nowhere — its volume is attacker-controlled and its
diagnostic value about Landfall is nil (FR-001, research.md Decision 7). This absence is a
**tested property**, not an oversight: task T023 asserts no `/landfall/*/localstack` group exists.

**Also absent**: any RDS log export in prod (`enabled_cloudwatch_logs_exports` untouched —
research.md Decision 7).

---

## Log Stream

Created **by the log driver at container start**, not by Terraform.

**Name**: `{{.Name}}/{{.ID}}` → e.g. `landfall-core-api-1/3f2a9c1b8e4d`, via the driver's `tag`
option. Including the container ID means each container incarnation gets its own stream, so a
crash-loop reads as a burst of short-lived streams — a free diagnostic signal. Streams are
transient and are **not** in Terraform state; they age out with their group's retention.

---

## Retention Policy

Expressed as **one Terraform variable per environment** — a `service → days` map with a default —
so re-tuning after real measurement (task T021) is a one-line change, not a redesign.

```hcl
# envs/dev/main.tf
retention_days = {
  default = 7   # application tier
  caddy   = 3
  nats    = 3
  redis   = 3
}
```

Steady-state storage implied (uncompressed worst case; CloudWatch bills *compressed* bytes, so
real usage is materially lower): **dev ~79 MB + prod ~817 MB ≈ 0.90 GB of the 5 GB always-free
storage allowance — ~82% headroom.** Full arithmetic in research.md Decision 4.

---

## Volume/Budget Signal

Two objects, both extending 035's existing machinery rather than adding a parallel path (FR-005).

**1. `aws_cloudwatch_metric_alarm` — one per environment.**

| Property | Value |
|---|---|
| Metric | `AWS/Logs` → `IncomingBytes`, dimension `LogGroupName`, one per group, summed via metric math |
| Statistic / period | `Sum` / `86400` (1 day), 1 evaluation period |
| Threshold | **dev 34 MB/day**, **prod 100 MB/day** (research.md Decision 6) |
| Alarm action | **035's existing** `landfall-budget-alerts` SNS topic, read from `data.terraform_remote_state.shared.outputs.sns_topic_arn` — the same output `modules/budget/action` already consumes |
| `treat_missing_data` | `notBreaching` — a quiet day must not alarm |
| Cost | **$0** — `AWS/Logs` is an AWS-provided metric (not a custom metric), and 2 alarms sit inside the always-free allowance of 10 |

Allocation of the 5 GB/month free ingest: **dev 1 GB + prod 3 GB + 1 GB unallocated incident
reserve**. The reserve is the quantified answer to the spec's incident-surge edge case
(research.md Decision 8).

**2. The `cost_report` Lambda's new "Log volume" section.** No new resource — a modification to
`deploy/aws/modules/cost_report/lambda/index.js`, which already runs twice daily and already
delivers to a verified SES path. It adds a `cloudwatch:GetMetricData` call for month-to-date
`IncomingBytes` and renders one block beneath the existing cost lines:

```text
Log volume (month-to-date):
  dev:   0.31 GB
  prod:  1.42 GB
  total: 1.73 GB of 5 GB free-tier ingest (35%)
```

This is what makes SC-003 true in the "**before**, not after" sense — the alarm fires only *at* the
threshold, while this shows the trend approaching it. Requires one new IAM action on the Lambda's
existing least-privilege policy and one new dependency (`@aws-sdk/client-cloudwatch`).

**Neither signal ever throttles, samples, or disables collection** (FR-005).

---

## Log Read Permission

One `aws_iam_policy`, **`landfall-logs-reader`**, created in `envs/shared/` (IAM policies are
account-global; creating it per environment would collide).

| Actions | `logs:StartQuery`, `logs:StopQuery`, `logs:GetQueryResults`, `logs:DescribeLogGroups`, `logs:DescribeLogStreams`, `logs:GetLogEvents`, `logs:FilterLogEvents` |
|---|---|
| Resource | `arn:aws:logs:*:{account}:log-group:/landfall/*` (`logs:DescribeLogGroups` and `logs:StopQuery` require `*`, an AWS API constraint noted inline) |
| Excluded | every `Put*`, `Delete*`, `PutRetentionPolicy` — read-only by construction, so a reader cannot silently extend retention and create cost |
| Attachment | **none by Terraform.** No human IAM principal exists in this account's Terraform state; attaching is a documented one-line operator step (quickstart.md) |

Satisfies FR-003's "without direct host or container access" and SC-006 by giving that access a
named, least-privilege identity rather than requiring console admin.

---

## Instance Write Permission (modified)

Not a new entity — a **narrowing** of `deploy/aws/modules/app_instance/iam.tf`'s existing
`cloudwatch-write` policy (research.md Decision 5).

| Action | Before | After |
|---|---|---|
| `logs:CreateLogStream`, `logs:PutLogEvents` | `Resource: "*"` | `log-group:/landfall/{env}/*:log-stream:*` |
| `logs:DescribeLogStreams` | `Resource: "*"` | `log-group:/landfall/{env}/*` |
| `logs:CreateLogGroup` | granted | **removed** — Terraform owns groups |
| `cloudwatch:PutMetricData` | granted | **unchanged — left in place** (human decision 2026-07-31; FR-010 enforced by review, not IAM) |

Net effect: `dev`'s instance can no longer write to, enumerate, or create anything in `prod`'s log
namespace, and neither instance can publish a custom metric.

---

## Relationships

```text
envs/shared  ──→ modules/iam_logs_reader   (landfall-logs-reader policy — account singleton)
             └─→ modules/cost_report        (MODIFIED: + log-volume section, + GetMetricData)
                        │
                        └── reads ──→ AWS/Logs IncomingBytes  (both environments)

envs/{dev,prod} ──→ modules/logging
                       ├── aws_cloudwatch_log_group × 7 (dev) / 5 (prod)
                       ├── aws_cloudwatch_metric_alarm × 1
                       │        └── notifies ──→ shared.outputs.sns_topic_arn  (035's existing topic)
                       └── outputs: log_group_prefix, log_group_names, write_policy_json
                                          │
                                          ▼
                ──→ modules/app_instance
                       ├── iam.tf            consumes write_policy_json  (replaces broad grant)
                       └── docker-compose.yml.tftpl
                                consumes log_group_prefix → a `logging:` block per container
                                          │
                                          ▼
                            rendered → SSM /landfall-compose/{env}/docker-compose-yml
                                          │
                                          ▼
                            null_resource.redeploy_compose (SSM Run Command)
                                → rolls out to the RUNNING instance, no replacement
```

The last two steps are the reason this feature deploys without recreating either instance: 035
already moved the compose body into SSM specifically so a container-config change rolls out in
place, and a `logging:` block is exactly that kind of change.
