# Implementation Plan: Budget-Conscious Observability — Centralized Log Collection

**Branch**: `039-budget-observability-logs` | **Date**: 2026-07-31 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/039-budget-observability-logs/spec.md`

## Summary

Ship centralized, searchable log collection for 035's live AWS environments (`dev` and `prod`) at
**$0 additional recurring cost**, by configuring Docker's built-in **`awslogs` log driver** on every
container in each environment's compose set and shipping to **Terraform-owned CloudWatch log groups**
named `/landfall/{environment}/{service}`. Because `libs/observability`'s `StructuredLogger` already
emits one flat JSON object per line, CloudWatch's JSON field discovery makes `level`, `message`,
`context`, `timestamp`, `traceId`, and `spanId` **individually queryable** with no transform step —
which is what makes FR-002/FR-003 actually true rather than nominally satisfied (research.md
Decision 1). No new container, no agent process, no application code change; the `logging:` block
lives in `templates/docker-compose.yml.tftpl`, which 035 already renders into SSM and rolls out to
the **running** instance via `null_resource.redeploy_compose` — so this deploys with no instance
replacement.

Two-tier retention (application 7d/14d, edge-infra 3d/7d across dev/prod) sizes storage to
**~0.90 GB against the 5 GB always-free ceiling**, while ingest — the actual binding constraint at
**~2.8 GB against 5 GB/month** — is guarded by two signals that **extend 035's existing machinery
rather than duplicating it**: a per-environment daily `IncomingBytes` alarm publishing to 035's
already-subscribed `landfall-budget-alerts` SNS topic, and a new "Log volume" section in 035's
existing twice-daily `cost_report` Lambda email (research.md Decisions 3, 4, 6). The guard is
**notification-only and never throttles collection**, because the spec's own edge case is an
incident's error surge arriving exactly when logs matter most — quantified in research.md Decision
8 as a worst-case **$0.30 for a 10× single-day prod surge**, since CloudWatch bills overage rather
than dropping events. **Metrics collection is explicitly not designed here** (FR-010); research.md
Decision 9 records what a future metrics spec must decide and why its cost structure is
categorically different.

This is a **Terraform-only** feature within `deploy/aws/`, matching 035's own scope boundary.

## Technical Context

**Language/Version**: HCL (Terraform, AWS provider) for all new infrastructure; one small
JavaScript addition to the existing Node.js 20 `cost_report` Lambda
(`deploy/aws/modules/cost_report/lambda/index.js`). **No TypeScript/application code changes.**
**Primary Dependencies**: Docker's built-in `awslogs` logging driver (already present in the
Docker daemon `user_data.sh.tftpl` installs — nothing new to install); AWS CloudWatch Logs;
`@aws-sdk/client-cloudwatch` added to the existing cost-report Lambda's dependencies.
**Storage**: CloudWatch Logs — 18 log groups across two environments (9 each; research.md Decision 2),
Standard log class, explicit per-group retention. No new database, volume, or bucket.
**Testing**: `terraform validate` / `terraform fmt` on all modules; then verification against the
**live `dev` environment** mapped 1:1 to Success Criteria — a real emitted log line retrieved with
its fields queryable (SC-001/FR-002), a severity+time-window filter across services (FR-003), a
trace-id filter (Story 1 scenario 3), and confirmation that every non-excluded container has a
populated group (SC-004). `prod` is not yet deployed, so its verification is deferred and recorded.
**Target Platform**: AWS `us-east-1`, the two 035 environments — `dev` (live since 2026-07-30) and
`prod` (Terraform written, not yet applied).
**Project Type**: Infrastructure-as-code extension of an existing deployed environment. No new
application surface, no new service, no schema change.
**Performance Goals**: None beyond not degrading the application. The one hard requirement is
**non-interference**: `mode: non-blocking` on the log driver guarantees that a CloudWatch outage,
throttle, or network failure can never block a container's `stdout` write and stall the app.
**Constraints**: **$0 additional recurring cost under normal traffic** (FR-004/FR-006) — the whole
feature must live inside CloudWatch's always-free 5 GB ingest + 5 GB storage + 10 alarms; no new
inbound port, credential, or trust boundary (FR-011); no instance replacement; must not weaken
035's no-SSH/least-privilege posture; **metrics are out of scope** (FR-010), enforced by review
rather than by IAM — the operator elected to leave the existing `cloudwatch:PutMetricData` grant
untouched rather than edit working 035 infrastructure (research.md Decision 5).
**Scale/Scope**: 18 log groups (9 dev + 9 prod), 2 alarms, 1 new Terraform module, 1 new read-only
IAM policy, 9 `logging:` blocks per environment in one compose template, 1 Lambda section.
Estimated combined volume ~2.8 GB ingest/month.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design — still passing.*

| Principle | Status | Notes |
|---|---|---|
| I. Buy/Adopt Over Build — Core-Only Engineering | **PASS** | Nothing is built. The chosen mechanism is a **built-in Docker feature** plus a **managed AWS service**, i.e. the maximal adopt-over-build position. research.md Decision 1 records the full evaluation — CloudWatch agent, Fluent Bit sidecar, and application-side shipping all considered with explicit rejection rationale, per this principle's evidence requirement. Note the principle's Platform Constraints name Prometheus/Grafana for self-observability; that is a **metrics** stack, deferred by FR-010 and addressed head-on in research.md Decision 9 — which requires a future metrics spec to justify *not* using it. For logs specifically, a self-hosted stack (Loki) was ruled out by explicit user direction on cost grounds *and* would violate this principle's spirit by putting infra we must operate on a 2GB instance. |
| II. Security & Multi-Tenant Isolation First | **PASS** | Strictly improves posture. The instance's log-write grant is narrowed from `Resource: "*"` to this environment's own group ARNs, so `dev` cannot write to or enumerate `prod`'s logs (research.md Decision 5). `logs:CreateLogGroup` is **removed**; `cloudwatch:PutMetricData` is deliberately left untouched (operator decision). Log data never leaves the AWS account/region the app already runs in — no new trust boundary (spec Assumptions). No new inbound port, credential, or admin path; SSM-only access is untouched (FR-011). A new **read-only, resource-scoped** `landfall-logs-reader` policy replaces "give someone console admin to read logs" as the access path (FR-003/SC-006). Pre-existing risk of services logging secrets is unchanged and explicitly out of scope. |
| III. Built for Scale & Statelessness From Day One | **PASS** | Log shipping is per-container and stateless — no ordering dependency, no shared state, no single-node assumption introduced. It would work unchanged across N instances (each container's stream is independently named by container ID). This feature does **not** inherit 035's Principle III deviation: it adds no new single-node assumption of its own. |
| IV. Event-Sourced Truth & Immutable Auditability | **PASS** (complementary, not overlapping) | Distinct from the application's event-sourced incident timeline and from 035's CloudTrail infrastructure audit trail: this is *operational diagnostics*, a third and separate concern. It strengthens the others by preserving `traceId`/`spanId` correlation, and CloudWatch Logs is append-only with no delete permission granted to any principal this feature creates. |
| V. Human-in-the-Loop for State-Changing Actions | **PASS** | Deliberately reinforced. FR-005's spike guard is **notification-only** — no automation throttles, samples, or disables collection; a human decides. The one pre-existing automatic action (035's $200 Budget Action) is untouched. |
| VI. Monorepo & Framework Discipline (NestJS) | **PASS** | New Terraform lives under `deploy/aws/modules/logging/`, following the existing per-concern module convention exactly — and mirrors the `secrets` module's established pattern of exporting a scoped IAM policy document as an output for `app_instance` to consume. No app structure or framework change. |
| VII. Spec-Driven, Test-Backed Delivery | **PASS** | specify → clarify → plan → tasks → analyze followed. Success criteria are measurable and each maps to a verification task against the live `dev` environment. `contracts/log-groups.md` is an authoritative published contract (naming, field schema, canned queries) that future work — including the deferred metrics spec — depends on. |

**No Complexity Tracking table is required — no principle is violated.**

## Project Structure

### Documentation (this feature)

```text
specs/039-budget-observability-logs/
├── plan.md                    # This file
├── research.md                # Phase 0 — 9 decisions: mechanism, naming, volume math,
│                              #   retention, IAM, spike guard, dev/prod split, incident
│                              #   surge, deferred metrics
├── data-model.md              # Phase 1 — the Terraform resource/state model + the log
│                              #   record field schema
├── quickstart.md              # Phase 1 — how to deploy, query, and tune this
├── contracts/
│   ├── log-groups.md          # Phase 1 — group/stream naming, retention, guaranteed
│   │                          #   queryable field set, canned Logs Insights queries
│   └── module-interface.md    # Phase 1 — the `logging` module's inputs/outputs and the
│                              #   `app_instance` variable additions
├── checklists/
│   └── requirements.md        # Pre-existing, passing
└── tasks.md                   # Phase 2 output (/speckit-tasks)
```

### Source Code (repository root)

```text
deploy/aws/
├── modules/
│   ├── logging/                        # NEW — this feature's only new module
│   │   ├── main.tf                     #   aws_cloudwatch_log_group set (per-service, explicit
│   │   │                               #   retention) + the daily IncomingBytes metric-math alarm
│   │   ├── variables.tf                #   environment, services list, retention map,
│   │   │                               #   daily_ingest_alarm_bytes, sns_topic_arn
│   │   ├── outputs.tf                  #   log_group_prefix, log_group_names,
│   │   │                               #   write_policy_json  (mirrors modules/secrets'
│   │   │                               #   read_only_policy_json pattern)
│   │   └── versions.tf
│   ├── app_instance/
│   │   ├── iam.tf                      # MODIFIED — swap the broad `cloudwatch` policy for the
│   │   │                               #   logging module's scoped write policy; DROP
│   │   │                               #   logs:CreateLogGroup. KEEP cloudwatch:PutMetricData
│   │   │                               #   (human decision — do not edit that 035 grant)
│   │   ├── main.tf                     # MODIFIED — pass log_group_prefix/aws_region into the
│   │   │                               #   docker-compose templatefile() call
│   │   ├── variables.tf                # MODIFIED — new log_group_prefix + logs_write_policy_json
│   │   └── templates/
│   │       └── docker-compose.yml.tftpl # MODIFIED — a `logging:` block per container
│   │                                    #   (LocalStack sandbox deliberately excluded — FR-001)
│   ├── cost_report/
│   │   ├── main.tf                     # MODIFIED — add cloudwatch:GetMetricData to the Lambda
│   │   │                               #   policy; pass the log-group prefixes as env vars
│   │   └── lambda/
│   │       ├── index.js                # MODIFIED — add the "Log volume" section
│   │       └── package.json            # MODIFIED — + @aws-sdk/client-cloudwatch
│   └── iam_logs_reader/                # NEW (small) — the read-only landfall-logs-reader policy
│       ├── main.tf                     #   (FR-003 / SC-006); created, not attached
│       ├── outputs.tf
│       └── versions.tf
├── envs/
│   ├── dev/main.tf                     # MODIFIED — instantiate `logging` (7d/3d, 34MB/day
│   │                                   #   alarm), wire outputs into app_instance
│   ├── prod/main.tf                    # MODIFIED — instantiate `logging` (14d/7d, 100MB/day
│   │                                   #   alarm), wire outputs into app_instance
│   └── shared/main.tf                  # MODIFIED — instantiate iam_logs_reader (account-wide
│                                       #   singleton, like dns/budget/audit/cost_report)
└── README.md                           # MODIFIED — new "Logs" runbook section; correct the
                                        #   `docker logs` guidance; record the deferred-metrics
                                        #   pointer
```

**Structure Decision**: One new `deploy/aws/modules/logging/` module instantiated **once per
environment** (like `network`, `secrets`, `app_instance`), plus one small `iam_logs_reader` module
instantiated **once in `envs/shared/`** (like `dns`, `budget`, `audit`, `cost_report`) because an
IAM policy is account-global and would collide if created twice. This follows 035's existing
split between per-environment and singleton resources exactly. The `logging` module exporting
`write_policy_json` for `app_instance` to attach deliberately mirrors how `modules/secrets`
already exports `read_only_policy_json` — an established pattern in this codebase, not a new one.

`envs/dev` and `envs/prod` keep **separate state**, so `dev`'s log groups and `prod`'s remain
independently managed (FR-007). The `logging` module must be applied before `app_instance`'s
containers start, since `awslogs-create-group` is `false`; Terraform's implicit dependency through
the `log_group_prefix`/`logs_write_policy_json` variables enforces that ordering with no explicit
`depends_on`.

## Decisions needing review

Every item below was decided by the implementing agent under an autonomous-run instruction, not by
a human. Each is defensible and grounded in 035's existing practice, but each is a genuine choice
a human may want to overrule.

| # | Decision | Where | Main tradeoff |
|---|---|---|---|
| 1 | Collect from **all** compose containers, excluding only the 036 LocalStack sandbox | spec Clarifications; research.md Decision 7 | More diagnostic coverage (Caddy/OpenFGA/Keycloak are often where the answer is) vs. more volume. Excluding the sandbox removes an attacker-controlled, metered-service ingest risk at zero diagnostic cost. |
| 2 | Retention **dev 7d/3d, prod 14d/7d** (app/edge tiers) | research.md Decision 4 | 14d covers a full incident→postmortem cycle; longer would eat headroom for a retention nobody asked for. Two tiers add a little config surface for the main volume lever. |
| 3 | Ingest allocation **dev 1 GB, prod 3 GB, 1 GB reserve**; alarms at 34 / 100 MB per day | research.md Decision 6 | prod's estimate sits at 77% of its alarm, so the alarm may fire on ordinary growth. That is arguably correct behaviour for an early-warning signal, but it will be noisy if the volume estimate is low. Re-tune after T021's real measurement. |
| 4 | ~~Remove `cloudwatch:PutMetricData`~~ → **OVERRULED by the operator 2026-07-31: the grant stays.** | research.md Decision 5 | Working 035 infrastructure is not edited for a hypothetical. Consequence: FR-010 is enforced by intention and review, not by IAM — a future change could publish billable custom metrics without hitting a permissions wall. Compensating controls are the twice-daily cost report and 035's Budget Action; neither prevents the charge, both make it visible fast. |
| 5 | Verification is **`dev`-only**; `prod` deferred | plan Technical Context; tasks Phase 5 | `prod` has never been applied (035 README), so this feature's prod path ships **written but unverified**, exactly like the rest of `envs/prod`. |
| 6 | **RDS log export stays OFF** in prod | research.md Decision 7 | Avoids an unbounded volume source behind an innocuous parameter-group edit; costs prod's database logs. |
| 7 | `billing`'s missing structured logger is a **follow-up**, not this feature | spec Clarifications + Assumptions | Preserves the infra-only boundary; `billing`'s lines stay plain-text-searchable but without queryable fields until it's done. |
| 8 | Accept `GetMetricData`'s **~$0.007/month** as within "$0 recurring" | research.md Decision 6 | Strictly, FR-004 says $0. This is sub-cent and disclosed rather than rounded away, but it is a literal-reading deviation. |
| 9 | Retag the stale `feature 039`/`040` comments in `deploy/aws` | research.md preamble; task T024 | Touches files outside this feature's conceptual scope, but leaving two different "039"s in one codebase is a real trap. |

## Complexity Tracking

> Not required — the Constitution Check above records no violations.
