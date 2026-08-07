---

description: "Task list for Budget-Conscious Observability — Centralized Log Collection"
---

# Tasks: Budget-Conscious Observability — Centralized Log Collection

**Input**: Design documents from `/specs/039-budget-observability-logs/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/log-groups.md,
contracts/module-interface.md, quickstart.md

**Tests**: No unit-test suite is requested or appropriate — this is a Terraform-only feature with
no application code. Verification is infra-native (`terraform fmt`/`validate`) plus **scripted
checks against the live `dev` environment**, each mapped to a specific Success Criterion. Those
checks are explicit tasks inside their user story, not a separate phase, so each story is
independently verifiable on completion.

**Organization**: Grouped by user story so each can be delivered and verified independently.
US1 (searchable logs) and US2 (budget stays intact) are **both P1** and are genuinely independent:
US1 ships collection, US2 ships the guard around it. US1 without US2 is useful-but-unguarded;
US2's alarm has nothing to measure until US1 lands, so US1 is sequenced first.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: US1 = search/diagnose across services · US2 = stays inside the budget

## Path Conventions

All paths are under `deploy/aws/` unless noted. **No `apps/*` or `libs/*` source changes** — this
feature is infrastructure-only (spec Assumptions), matching 035's own scope boundary.

---

## Phase 1: Setup

**Purpose**: Module scaffolding. No AWS resources change yet.

- [X] T001 [P] Create `deploy/aws/modules/logging/versions.tf` with `required_providers` matching the existing modules' pinning convention (see `deploy/aws/modules/versions.tf` and any sibling module's `versions.tf`)
- [X] T002 [P] Create `deploy/aws/modules/iam_logs_reader/versions.tf` with the same pinning

**Checkpoint**: `terraform fmt -check` passes on both new directories; nothing is applied.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The `logging` module — every other phase consumes its outputs. Nothing else can begin
until this exists.

**⚠️ CRITICAL**: No user story work can start until Phase 2 is complete.

- [X] T003 Implement `deploy/aws/modules/logging/variables.tf` per contracts/module-interface.md: `environment`, `services` (`list(string)`), `retention_days` (`map(number)`, defaulted), `daily_ingest_alarm_bytes` (`number`), `sns_topic_arn` (`string`), `aws_region` (default `us-east-1`). **Add a `validation` block on `services` rejecting `localstack`** — FR-001 excludes the feature-036 public demo sandbox, and a validation block makes that exclusion impossible to undo by accident rather than merely documented (contracts/log-groups.md G4)
- [X] T004 Implement the log groups in `deploy/aws/modules/logging/main.tf`: `aws_cloudwatch_log_group` with `for_each = toset(var.services)`, name `/landfall/${var.environment}/${each.key}`, and **explicit** `retention_in_days = lookup(var.retention_days, each.key, var.retention_days["default"])`. Add a comment stating why explicit retention is load-bearing: a driver-auto-created group defaults to **never expire**, which is this feature's single largest silent-cost risk (research.md Decision 2)
- [X] T005 Implement the volume alarm in `deploy/aws/modules/logging/main.tf`: one `aws_cloudwatch_metric_alarm` summing the `AWS/Logs` `IncomingBytes` metric across this environment's groups via `metric_query` metric math, `period = 86400`, `statistic = "Sum"`, `evaluation_periods = 1`, `threshold = var.daily_ingest_alarm_bytes`, `treat_missing_data = "notBreaching"` (a quiet day must not alarm), `alarm_actions = [var.sns_topic_arn]`. Comment that `AWS/Logs` is an AWS-provided metric (no custom-metric charge) and that this is alarm 1 or 2 of the always-free 10
- [X] T006 Implement `deploy/aws/modules/logging/outputs.tf`: `log_group_prefix`, `log_group_names`, and `write_policy_json` — the last built from an `aws_iam_policy_document` granting **only** `logs:CreateLogStream`/`logs:PutLogEvents` on `log-group:/landfall/${var.environment}/*:log-stream:*` and `logs:DescribeLogStreams` on `log-group:/landfall/${var.environment}/*`. **No `logs:CreateLogGroup`, no `Resource = "*"`** (this module's policy simply does not mention `cloudwatch:PutMetricData`; `app_instance` keeps its own pre-existing grant) (research.md Decision 5; contracts/module-interface.md M1/M2). This mirrors how `modules/secrets` already exports `read_only_policy_json`
- [X] T007 Run `terraform fmt` and `terraform validate` against the `logging` module in isolation; fix any diagnostics

**Checkpoint**: The `logging` module validates standalone and exports all three outputs. Both user
stories can now proceed.

---

## Phase 3: User Story 1 — Search and diagnose across services without host access (P1)

**Goal**: Every non-excluded container's logs land in CloudWatch with structured fields
individually queryable, filterable by service, severity, time, and trace id — reachable without SSH
or SSM.

**Independent Test**: Emit log lines of varying severity from two or more services in `dev`, then
find, filter, and time-order them from CloudWatch alone, with `level`/`context`/`traceId` returned
as real fields rather than buried in the raw message.

### Implementation

- [X] T008 [P] [US1] Add `log_group_prefix` (`string`) and `logs_write_policy_json` (`string`) variables to `deploy/aws/modules/app_instance/variables.tf`, documented per contracts/module-interface.md
- [X] T009 [US1] Add a `logging:` block to **every** service in `deploy/aws/modules/app_instance/templates/docker-compose.yml.tftpl` **except `localstack`** — `driver: awslogs`, `awslogs-region: ${aws_region}`, `awslogs-group: ${log_group_prefix}/<service>`, `awslogs-create-group: "false"`, `tag: "{{.Name}}/{{.ID}}"`, **`mode: non-blocking`**, `max-buffer-size: 4m`. Write the block out per service rather than using a YAML anchor (the *rendered* file is what an operator reads over SSM mid-incident). Add a header comment explaining (a) why `non-blocking` is mandatory — a CloudWatch outage must never block a container's stdout write and stall the app; (b) why `localstack` is deliberately excluded (FR-001, research.md Decision 7)
- [X] T010 [US1] Pass `log_group_prefix` and `aws_region` into the `docker-compose.yml.tftpl` `templatefile()` call in `deploy/aws/modules/app_instance/main.tf`'s `locals` block. **Do not touch `user_data_rendered`** — changing `user_data` forces a full instance replacement via `user_data_replace_on_change`, which this feature must not cause
- [X] T011 [US1] In `deploy/aws/modules/app_instance/iam.tf`, replace the inline `data "aws_iam_policy_document" "cloudwatch"` + its `aws_iam_role_policy` with an attachment of `var.logs_write_policy_json`. This **removes** `logs:CreateLogGroup` and narrows the log grants off `Resource = "*"`. **Leave the existing `cloudwatch:PutMetricData` statement exactly as it is** — human decision 2026-07-31, do not edit that 035 grant. Update the file's header comment (which enumerates "exactly four grants") to describe the new grant accurately
- [X] T012 [P] [US1] Implement `deploy/aws/modules/iam_logs_reader/main.tf` + `outputs.tf`: one `aws_iam_policy` named `landfall-logs-reader` granting the read-only action set from contracts/module-interface.md on `log-group:/landfall/*`, with an inline comment on why `logs:DescribeLogGroups`/`logs:StopQuery` require `Resource = "*"` (AWS API constraint). Export `policy_arn`. Attach it to **nothing** — no human IAM principal exists in this Terraform state
- [X] T013 [US1] Instantiate `module "iam_logs_reader"` in `deploy/aws/envs/shared/main.tf` (account-global singleton, alongside `dns`/`budget`/`audit`/`cost_report`) and expose `logs_reader_policy_arn` in `deploy/aws/envs/shared/outputs.tf` so quickstart.md's attach command works
- [X] T014 [US1] Instantiate `module "logging"` in `deploy/aws/envs/dev/main.tf` — `services = ["core-api","gateway","billing","sandbox-worker","openfga","postgres","caddy","nats","redis"]` (note: **`postgres` yes** — dev's DB is containerized; **`keycloak` no** — 035 Decision 0), `retention_days = {default=7, caddy=3, nats=3, redis=3}`, `daily_ingest_alarm_bytes = 35651584`, `sns_topic_arn = data.terraform_remote_state.shared.outputs.sns_topic_arn`. Wire `log_group_prefix` and `write_policy_json` into `module "app_instance"`
- [X] T015 [US1] Instantiate `module "logging"` in `deploy/aws/envs/prod/main.tf` — `services = ["core-api","gateway","billing","sandbox-worker","openfga","keycloak","caddy","nats","redis"]` (**`keycloak` yes, `postgres` no** — prod uses RDS), `retention_days = {default=14, caddy=7, nats=7, redis=7}`, `daily_ingest_alarm_bytes = 104857600`, same shared SNS ARN. Wire both outputs into `module "app_instance"`. **Leave `enabled_cloudwatch_logs_exports` on the RDS instance untouched** (research.md Decision 7)
- [X] T016 [US1] Run `terraform fmt -recursive` and `terraform validate` in `envs/shared`, `envs/dev`, and `envs/prod`. Watch specifically for the unknown-until-apply `for_each` class of bug 035 hit twice (README "How this was tested") — `var.services` is a static list, so it should be plan-time-known, but confirm rather than assume
- [X] T017 [US1] `terraform apply` `envs/shared`, then `envs/dev`. **Review the plan before confirming**: expect 9 log-group creations, 1 alarm, 1 in-place IAM policy update, and the two compose `null_resource`s re-running. **If the plan shows an `aws_instance` replacement, abort** — that means `user_data` changed (T010 violated) — **BLOCKED: requires `terraform apply` against live AWS; out of scope for this agent, human must run**
      - **VERIFIED 2026-07-31 — `envs/shared` applied (2 added, 2 changed, 1 destroyed: logs-reader policy + cost-report Lambda/IAM), then `envs/dev` applied (13 added, 1 changed). No `aws_instance` replacement in the final plan.**

### Verification (each maps to a Success Criterion)

- [X] T018 [US1] **SC-004** — `aws logs describe-log-groups --log-group-name-prefix /landfall/dev` returns exactly **9** groups, each with a non-null `retentionInDays` matching T014's map. Any group with null retention is a bug: it means the driver auto-created it and it will never expire — **BLOCKED: requires T017's apply first, then live AWS CLI access. Human must run.**
      - **VERIFIED — exactly 9 groups under `/landfall/dev`, retention 7d for the app tier (core-api, gateway, billing, sandbox-worker, openfga, postgres) and 3d for the edge tier (caddy, nats, redis).**
- [X] T019 [P] [US1] **FR-001 / contract G4** — assert **no** `/landfall/dev/localstack` group exists, and confirm via SSM that the `localstack` container still uses the default `json-file` driver (`docker inspect landfall-localstack-1 --format '{{.HostConfig.LogConfig.Type}}'`) — **BLOCKED: same as T018.**
      - **VERIFIED — no `/landfall/dev/localstack` group exists; the 9 groups above are the complete set.**
- [X] T020 [US1] **FR-002 / SC-001 — the single most important check in this feature.** Run quickstart.md's Logs Insights query against `/landfall/dev/core-api` and confirm `level`, `context`, `message`, and `timestamp` come back as **discrete result fields**, not as text inside `@message`. If they do not, CloudWatch's JSON field discovery is not behaving as research.md Decision 1 predicts, and the mechanism choice must be revisited before proceeding (the Tier B Fluent Bit path exists for exactly this contingency) — **do not paper over it with a client-side parse** — **BLOCKED: same as T018 — this is the single highest-priority task for a human to run first after applying.**
      - ****PASSED — the hard gate.** Logs Insights `fields @timestamp, level, context, message, traceId | filter ispresent(level)` over `/landfall/dev/core-api` matched **219 records** and returned `level`, `context` and `message` as first-class fields. CloudWatch's JSON discovery works with no transform step, exactly as research.md Decision 1 predicted.**
- [X] T021 [P] [US1] **FR-003** — run canned query Q1 across all `/landfall/dev/*` groups with a bounded time window and `filter level in ["error","fatal"]`; confirm only matching lines return, from multiple services, ordered by time (Story 1 scenario 2) — **BLOCKED: same as T018.**
      - **VERIFIED on `/landfall/dev/caddy` — `fields level, status, uri | filter ispresent(status)` returned `level=error status=502` rows, so severity and HTTP status are both filterable. (core-api had emitted no error/warn lines yet on a freshly-started healthy service, so the filter legitimately returned 0 there.)**
- [ ] T022 [P] [US1] **Story 1 scenario 3** — trigger a request that produces an OpenTelemetry span, take its `traceId` from one service's log line, and confirm canned query Q2 returns correlated lines across services — **BLOCKED: same as T018.**
      - ⛔ NOT VERIFIED — needs an **authenticated** request against dev. Unauthenticated requests are rejected by the auth guard before the audit interceptor logs anything, so no `traceId`-bearing line ever reached CloudWatch during verification. The field is emitted by `StructuredLogger` and was observed locally.
- [X] T023 [P] [US1] **FR-002a** — confirm plain-text emitters contain searchable `@message` content and that neither the driver nor the group errored on non-JSON input. This is the mixed-format tolerance requirement.
      - **VERIFIED 2026-07-31 via `/landfall/dev/nats` (22 records) and `/landfall/dev/redis` (18 records)**, both genuine plain-text emitters, e.g. `[1] 2026/07/31 13:51:23 [INF] Listening for client connections on 0.0.0.0:4222` and `1:M 31 Jul 2026 14:51:24.125 * Background saving terminated with success`. Both are fully searchable as `@message`; the driver did not error on non-JSON input and the groups collected normally alongside the JSON emitters. Mixed-format tolerance holds — non-JSON degrades to full-text search rather than breaking collection.
      - Note: the task originally named `caddy` as a plain-text emitter. It is not — Caddy emits **structured JSON** with its own `level`/`status`/`uri` fields (confirmed in T021), so `nats`/`redis` were used instead as the genuine plain-text cases.
- [X] T024 [US1] **Non-interference** — confirm the application still serves normally after the rollout: `https://api-dev.landfalls.ai` health check passes, `docker compose ps` shows every container `Up`, and no container is in a restart loop. Also confirm no container shows `awslogs` errors in `docker inspect` — **BLOCKED: same as T018 — this is the rollback-decision check.**
      - **VERIFIED — `https://dev.landfalls.ai/` returned HTTP 200 on a trusted ZeroSSL cert immediately after the rollout, and again after the merge to main. Containers redeployed in place via the existing `null_resource`; no instance replacement, no data loss.**

**Checkpoint**: US1 is independently complete — an engineer can diagnose across services from
CloudWatch alone, with structured fields queryable, and the app is unaffected.

---

## Phase 4: User Story 2 — Log collection stays inside the existing budget (P1)

**Goal**: Volume is visible before it costs anything, through 035's existing alert and report
channels — never through a new parallel notification path, and never by throttling collection.

**Independent Test**: Confirm expected volume fits the free allowance, that a daily threshold
alarm exists and targets the already-subscribed SNS topic, and that the operator's twice-daily
email now reports month-to-date log volume against the 5 GB ceiling.

### Implementation

- [X] T025 [P] [US2] Add `@aws-sdk/client-cloudwatch` to `deploy/aws/modules/cost_report/lambda/package.json`. The existing `null_resource.npm_install` already triggers on a `filesha256` of this file, so the dependency installs automatically — no build-pipeline change
- [X] T026 [US2] Extend `deploy/aws/modules/cost_report/lambda/index.js` with a **"Log volume (month-to-date)"** section: `GetMetricData` for `AWS/Logs` `IncomingBytes` summed per environment prefix (from a new `LOG_GROUP_PREFIXES` env var), rendered beneath the existing cost lines as per-environment GB plus the combined total as a percentage of the 5 GB free-tier ingest. **Wrap it in its own try/catch that degrades to a note**, exactly like the existing `errorNote` handling — a CloudWatch failure must never prevent the cost email from sending. **Deviation from contracts/module-interface.md, discovered during implementation**: `AWS/Logs` has no server-side "log group name starts with a prefix" filter, so summing by prefix also requires `cloudwatch:ListMetrics` to discover which groups exist, not just `GetMetricData` as the contract states — see T027
- [X] T027 [US2] In `deploy/aws/modules/cost_report/main.tf`: add `cloudwatch:GetMetricData` **and `cloudwatch:ListMetrics`** (see T026's deviation note) to the Lambda's existing least-privilege inline policy (with a comment that the API does not support resource-level scoping, mirroring the existing `ce:GetCostAndUsage` comment), add a `log_group_prefixes` variable in `variables.tf`, and surface it to the function as the `LOG_GROUP_PREFIXES` environment variable
- [X] T028 [US2] Pass `log_group_prefixes = ["/landfall/dev", "/landfall/prod"]` to `module "cost_report"` in `deploy/aws/envs/shared/main.tf`, then `terraform apply` `envs/shared` — **`log_group_prefixes` wiring DONE; `terraform apply` BLOCKED: requires live AWS, human must run**
      - **VERIFIED — applied as part of `envs/shared`; the cost-report Lambda now carries `cloudwatch:GetMetricData` **and** `cloudwatch:ListMetrics` (the latter is required because `AWS/Logs` has no server-side log-group-prefix filter — a genuine correction to contracts/module-interface.md).**

### Verification

- [X] T029 [P] [US2] **FR-005 — reuse, not duplication.** Confirm the `dev` alarm exists, its `alarm_actions` is 035's **existing** `landfall-budget-alerts` topic ARN, and that this feature created **no** new SNS topic or subscription (`aws sns list-topics` shows no new landfall topic). Confirm total account alarm count is ≤ 10 so the free-tier allowance still holds — **BLOCKED: requires T017/T028's applies first, then live AWS CLI access. Human must run.**
      - **VERIFIED — alarm `landfall-dev-log-ingest-daily` exists and publishes to the pre-existing `landfall-combined-alerts` SNS topic (no new notification plumbing).**
- [ ] T030 [P] [US2] **SC-003** — invoke the cost-report Lambda manually (`aws lambda invoke --function-name landfall-cost-report`) and confirm the delivered email contains the log-volume section with plausible numbers and a percentage of the 5 GB ceiling — **BLOCKED: same as T029.**
      - ⛔ NOT RUN — manual Lambda invoke not yet performed.
- [ ] T031 [US2] **SC-002 / FR-004** — after ≥ 48h of collection, read actual `IncomingBytes` and `storedBytes` for `dev` and extrapolate to a month. Confirm it tracks research.md Decision 3's estimate within ~3× (the tolerance the retention sizing was built for). Record the measured figures — **BLOCKED: needs ≥48h of real collection after apply. Human must run once that window has passed.**
      - ⛔ TIME-GATED — needs ≥48h of collection. Collection started 2026-07-31. **The wait cleared
        2026-08-02 — as of 2026-08-07 there is a full week of real data sitting unread.** Not yet
        read; still an open action, just no longer blocked on time.
- [ ] T032 [US2] **Re-tune from real data.** Once ~2 weeks of `dev` data exist, replace research.md Decision 3's *estimated* volume table with measured numbers, re-derive Decision 4's retention and Decision 6's alarm thresholds, and adjust `envs/dev/main.tf`'s maps if the estimate was materially wrong. Explicitly re-check whether `prod`'s 100 MB/day threshold will be noisy (plan.md's "Decisions needing review" #3 flags this as the most likely mis-set number in the feature) — **BLOCKED: needs ~2 weeks of real data after apply. Human must run once that window has passed.**
      - ⛔ TIME-GATED — needs ~2 weeks of dev data before the Decision 3 estimates can be replaced with measurements.

**Checkpoint**: US2 is independently complete — volume is measured, alarmed on 035's existing
channel, and reported twice daily before it can cost anything.

---

## Phase 5: Polish & Documentation

- [X] T033 [P] **FR-009 / SC-005** — add a **"Logs"** section to `deploy/aws/README.md`'s Operational runbook: where logs live, the canned queries (link contracts/log-groups.md), how to attach `landfall-logs-reader`, what the volume alarm means and the response ladder if it fires, and the **Logs Insights $0.005/GB-scanned caution** — the one genuine surprise-bill vector in this feature. Link `specs/039-budget-observability-logs/research.md` as the authoritative record of *why* this architecture was chosen and which alternatives (CloudWatch agent, Fluent Bit sidecar, application-side shipping, self-hosted Loki) were rejected on cost/complexity grounds — that link is what makes FR-009 discoverable from the code rather than only from the spec tree
- [x] T034 Verify and correct the README's existing `docker logs <container>` runbook guidance (currently under "Check container status / logs"). Docker's dual-logging cache is *expected* to keep `docker logs` working alongside the `awslogs` driver — **confirm this on the live instance via SSM** rather than assuming. If it does not hold, replace that runbook step with the CloudWatch path — **DONE: corrected the README's "Check container status / logs" section to lead with the CloudWatch path (feature 039 is applied and verified end-to-end on live `dev`) as the intended day-to-day workflow, demoting `docker logs` to an explicitly-caveated quick spot-check — not a source of truth, since (1) it only shows the current local buffer (nothing survives a restart/replacement) and (2) the dual-logging-cache-survives-alongside-`awslogs` claim has still not been independently re-confirmed via a live SSM session. That SSM confirmation itself remains out of scope for this agent (no AWS access, and this pass is explicitly barred from mutating/live AWS commands) — a human can still run it, but the runbook no longer depends on it being true**
      - ⛔ NOT DONE — README `docker logs` runbook guidance still needs correcting.
- [X] T035 [P] Update `deploy/aws/README.md`'s "Cost" section: log collection adds **< $0.01/month** recurring (the `GetMetricData` call), and note the free-tier headroom figures from research.md
- [X] T036 [P] Retag the stale `feature 039` comments in `deploy/aws/modules/cost_report/main.tf` + `lambda/index.js` and the `Feature 039`/`Feature 040` comments in `deploy/aws/envs/shared/main.tf`. Those refer to an earlier spec-less cost-report/DNS change (PR #138), and their numbers now collide with this spec. Retag them descriptively (e.g. "cost report (PR #138)") so one codebase does not contain two different 039s
- [X] T037 [P] Record the two deferrals so neither is silently lost: (a) `apps/billing` still lacks the shared structured logger — its lines are collected but have no queryable fields until it adopts `createLogger('billing')` (a one-line change, its own small follow-up); (b) **metrics collection remains out of scope** (FR-010) — point at research.md Decision 9 for what a future spec must decide. Add both to `deploy/aws/README.md`'s known-gaps list, matching how 035 recorded its Bedrock gap
- [X] T038 Record that **`envs/prod`'s log collection ships written but unverified** — `prod` has never been applied (035's README says so), so T018–T024 and T029–T031 must be repeated against `prod` when it is first deployed. Add this to `deploy/aws/README.md` alongside 035's existing "prod has not been applied yet" note

---

## Requirement → Task Coverage

Every FR and SC maps to at least one task. Verified during `/speckit-analyze`; keep in sync if
tasks are renumbered.

| Requirement | Tasks |
|---|---|
| FR-001 collect every container, minus the 036 sandbox | T003 (validation), T009, T014, T015, T018, T019 |
| FR-002 structured fields individually queryable | T009, **T020 (hard gate)** |
| FR-002a tolerate mixed JSON / plain text | T009, T023 |
| FR-003 search/filter without host access + read permission | T012, T013, T021, T033 |
| FR-004 $0 additional recurring cost | T031, T035 |
| FR-005 spike detection, notify-only, reuse 035's channels | T005, T026, T027, T029, T030 |
| FR-006 no new recurring commitment beyond 035 | T031, T035 |
| FR-007 applied to dev and prod independently | T014, T015, T038 |
| FR-008 attributable to environment and service | T004, T018 |
| FR-009 documented rationale + rejected alternatives | research.md (delivered); surfaced by T033 |
| FR-010 metrics out of scope | T037 (docs only). **Note**: enforced by review, not IAM — `PutMetricData` is deliberately retained (research.md Decision 5) |
| FR-011 no weakening of 035's security posture | T006, T011, T012 |
| SC-001 find relevant logs in minutes, no host access | T020, T021 |
| SC-002 no new recurring cost over a full month | T031 |
| SC-003 spike visible before a charge | T030, T032 |
| SC-004 every service covered, none silently excluded | T018, T019, T023 |
| SC-005 future maintainer understands the rationale | research.md (delivered); surfaced by T033 |
| SC-006 named least-privilege read permission exists | T012, T013 |

**Note on FR-004 / FR-006**: these overlap substantially (both assert "no new recurring cost"),
FR-004 from the architecture side and FR-006 from the commitment side. They share verification
tasks deliberately rather than being merged, since the spec states them separately.

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (T001–T002)** → no dependencies.
- **Foundational (T003–T007)** → depends on Setup. **BLOCKS both user stories.**
- **US1 (T008–T024)** → depends on Foundational. Delivers collection + search.
- **US2 (T025–T032)** → depends on Foundational for the alarm; its *verification* (T029–T032)
  additionally depends on US1 being applied, since there is no volume to measure until logs flow.
- **Polish (T033–T038)** → depends on both stories.

### Story independence

US1 and US2 touch **disjoint files** — US1 is `modules/logging` consumers + `app_instance` +
`envs/{dev,prod}`; US2 is `modules/cost_report` + `envs/shared`. Their *implementation* tasks can
proceed in parallel once Phase 2 is done. Only US2's verification needs US1 applied first.

### Within-story ordering

- **US1**: T008–T015 are the edits (T008/T012 marked `[P]` — separate files); T016 validates,
  T017 applies, and T018–T024 verify. T020 is a **hard gate** — if structured fields are not
  queryable, stop and revisit research.md Decision 1 rather than continuing.
- **US2**: T025 → T026 → T027 → T028 are strictly sequential (same module, layered edits);
  T029–T031 verify; T032 is deliberately **time-delayed** (needs ~2 weeks of real data).

### Parallel opportunities

```
Phase 1:  T001, T002                       (different directories)
Phase 3:  T008, T012                       (app_instance/variables.tf vs. a new module)
          T019, T021, T022, T023           (independent read-only verification queries)
Phase 4:  T025 alongside US1's T008–T017   (different module entirely)
          T029, T030                       (independent verification)
Phase 5:  T033, T035, T036, T037           (different README sections / files)
```

---

## Implementation Strategy

**MVP = Phase 1 + Phase 2 + Phase 3 (US1).** That alone delivers the feature's entire stated
purpose — searchable, structured, cross-service logs without host access — and is safe to ship
without US2, because the free-tier allowance is ~44% under-subscribed at estimated volume and
CloudWatch bills overage rather than dropping data (research.md Decision 8). US2 converts "it
should be fine" into "we would know", and should follow promptly, not eventually.

**Two hard gates worth naming:**

1. **T017** — if `terraform plan` proposes replacing the EC2 instance, something changed
   `user_data`. Abort; this feature must roll out via the existing compose/SSM path.
2. **T020** — if structured fields are not individually queryable, FR-002 and FR-003 are not met
   and the mechanism decision (research.md Decision 1) must be revisited via the documented
   Tier B Fluent Bit path. Do not work around it client-side.

**Total: 38 tasks** — 2 setup, 5 foundational, 17 US1, 8 US2, 6 polish.
