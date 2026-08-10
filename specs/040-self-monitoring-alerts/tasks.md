---
description: "Task list for feature 040 — Landfall Monitors Its Own Infrastructure"
---

# Tasks: Landfall Monitors Its Own Infrastructure

**Input**: Design documents from `/specs/040-self-monitoring-alerts/`
**Prerequisites**: plan.md ✅, spec.md ✅, research.md ✅, data-model.md ✅, contracts/ ✅

**Tests**: Test tasks ARE included. The spec's US2 is a P1 security story whose Independent Test is
literally "send unsigned, wrongly-signed, replayed and malformed payloads and confirm every one is
rejected", and SC-004 requires each be *verified by attempting it*. For a new public,
incident-creating endpoint the negative-path tests are the deliverable, not an optional extra.

**Organization**: Grouped by user story so each is independently implementable and testable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: US1 / US2 / US3
- Every task names exact file paths

---

## Phase 1: Setup

**Purpose**: Create the new lib and wire dependencies. Nothing here is user-visible.

- [x] T001 Scaffold the `libs/self-monitoring` pure library — `libs/self-monitoring/package.json`, `libs/self-monitoring/project.json`, `libs/self-monitoring/tsconfig.json`, `libs/self-monitoring/src/index.ts` — following `libs/vetting/`'s layout exactly (same Nx targets: `build`, `lint`, `test`)
- [x] T002 Register the `@landfall/self-monitoring` path alias in the root `tsconfig.base.json`
- [x] T003 Add `sns-validator` (`^0.3.5`) to `apps/core-api/package.json` dependencies and **promote `@aws-sdk/client-cloudwatch` from devDependencies to dependencies** (the reconciliation sweep needs it at runtime); run `pnpm install`. **Verify at this point** that the package resolves and its constructor signature is `new MessageValidator(hostPattern, encoding)` — if it does not, switch to the hand-rolled `node:crypto` verifier documented in `contracts/sns-ingest.md` §4.1 and record that in research.md Decision 4
- [x] T004 [P] Add the six `SELFMON_*` env vars to `libs/config/src/config.schema.ts` per data-model.md §8, each with the documented default and an explanatory comment
- [x] T005 [P] Add the `selfMonitoring` accessor to `libs/config/src/app-config.service.ts` returning `{ enabled, topicArn, orgSlug, region, maxIncidentsPerDay, reconcileEnabled }`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The projection change and the alarm-noise prerequisite. **No user story can ship
without these.**

**⚠️ CRITICAL**: T008–T010 gate *enablement* (Phase 7, via T055/T056), not code delivery — but they are listed here
because they are the feature's stated hard prerequisite (research.md Decision 13) and are the
longest-lead item (a 24-hour measurement window).

- [x] T006 Extend the incident projection in `apps/core-api/src/incidents/incident-events.ts`: add `'selfmon.marked'` to `INCIDENT_EVENT_TYPES`, add `selfMonitoring: boolean` and `alarmKey: string | null` to `IncidentState`, add them to `emptyState()`, and add the `case 'selfmon.marked'` fold — mirroring the existing `demo.marked` → `synthetic` handling exactly (data-model.md §3)
- [x] T006a **Fix the latent title/status gap** in the same file (data-model.md §3.1): add `'incident.triggered'` to `INCIDENT_EVENT_TYPES` and fold it to `title: readString(payload,'title')` and `status: 'open'`. **Required by FR-002 and spec Acceptance Scenario 1** ("an incident ... whose title identifies the alarm") — today `title` and `status` are only folded from `incident.opened`, which the feature-002 trigger gateway never appends, so *every* trigger-created incident has `title = null` and `status = null`. This is a pre-existing feature-002 defect that this feature surfaces; the fix is strictly additive (those fields are `null` today) and repairs 002's path at the same time. **Do not** fold `severity.proposed` → `severity`: a proposal is not a decision (Principle V), and the proposed severity is already on the timeline
- [x] T007 [P] Unit-test both projection changes in `apps/core-api/test/incident-events.spec.ts` (or the existing projection spec): `selfmon.marked` sets `selfMonitoring` + `alarmKey`; `incident.triggered` sets `title` + `status: 'open'`; a later `incident.opened` or `status.changed` still wins; unrelated events leave everything untouched; `synthetic` and `selfMonitoring` are independent and never both true; `severity` is **not** set by `severity.proposed`
- [x] T008 **[PREREQUISITE — needs a human]** Diagnose and resolve the OTel exporter failure loop on live `dev` core-api (a full stack trace every ~30s, ~5 MB/day): either point the exporter at a working collector or set `OTEL_TRACES_EXPORTER=none` in `deploy/aws/envs/dev/main.tf`'s `module.secrets`, recording *which* and why in research.md Decision 13. **Done** — commit `e8a8843` (`fix(observability): stop dev's OTLP retry loop without losing trace ids`). Added support for `OTEL_TRACES_EXPORTER=none`/`OTEL_METRICS_EXPORTER=none`, deliberately keeping the OTel SDK *running* (not `OTEL_SDK_DISABLED=true`, which would skip SDK startup entirely and silently strip `traceId`/`spanId` off every log line — the exact correlation 039 depends on) while shipping no spans/metrics. Set both env vars in dev's compose parameter, applied in place with no instance replacement. **Verified live on dev**: OTel exporter errors went from ~20 per 5 minutes to **0**, while the app continues logging normally with trace/span ids intact. T009/T010 remain open — they need a 24-hour clean measurement window that has not yet run.
- [ ] T009 **[PREREQUISITE — needs a human, 24h wall-clock]** After T008, measure `dev`'s real daily CloudWatch Logs ingest over 24 clean hours (`aws cloudwatch get-metric-data` on `AWS/Logs IncomingBytes`, or 039's existing cost-report "Log volume" section) and record the clean baseline in `contracts/alarm-allowlist.md` §5
      - ⛔ TIME-GATED, cleared — T008 landed 2026-07-31 ~21:30 UTC+3, so the 24h clean window has been
        available since 2026-08-01. As of 2026-08-07 it still hasn't been read. Still an open action,
        just no longer blocked on time — this is also what's holding T010, T055, and everything in
        Phase 7 behind it.
- [ ] T010 **[PREREQUISITE]** Re-tune `daily_ingest_alarm_bytes` in `deploy/aws/envs/dev/main.tf` and `deploy/aws/envs/prod/main.tf` against T009's clean baseline (039's own research flagged prod's threshold as sitting at ~77% of estimate and needing re-measurement)

**Checkpoint**: The projection understands self-monitoring incidents, and the alarm being ingested
is no longer measuring our own noise. User-story work can proceed.

---

## Phase 3: User Story 2 — The ingest path cannot be used to forge incidents (Priority: P1) 🎯 SECURITY GATE

> **Deliberately sequenced before US1.** Both are P1, but US1's endpoint cannot be exposed without
> US2's guard, and the spec is explicit that US2 "must ship with US1 rather than after it". Building
> the trust boundary first means there is never a commit in which an unauthenticated
> incident-creating endpoint exists.

**Goal**: `POST /triggers/aws-sns` exists, is publicly reachable, and rejects everything that is not
a genuinely AWS-signed message on our own topic.

**Independent Test**: Send unsigned, wrongly-signed, replayed and malformed payloads; confirm every
one is rejected with no incident created, while a validly-signed fixture message passes
verification.

### Tests for User Story 2 ⚠️ Write first; they must FAIL before implementation

- [x] T011 [P] [US2] Test fixture: self-signed RSA keypair + cert + a canonical-string signer, in `libs/self-monitoring/test/fixtures/sign.ts` — reusing the **production** canonical-string builder so the tests cannot pass against a wrong one (quickstart.md §3). **No `NODE_ENV==='test'` bypass in the verifier, ever**
- [x] T012 [P] [US2] Unit tests for the canonical string in `libs/self-monitoring/test/canonical.spec.ts`: exact field order per `contracts/sns-ingest.md` §4 for all three message types, **plus the two `Subject` cases** — present (pair included) and absent (pair omitted entirely, NOT emitted as `Subject\n\n`)
- [x] T013 [P] [US2] Unit tests for the `SigningCertURL` allow-list in `libs/self-monitoring/test/cert-url.spec.ts`: the valid case plus **each of the seven rejection shapes** in `contracts/sns-ingest.md` §3 (suffix-appended host, host-in-query, embedded credentials, `http://`, wrong region, `.com.cn` partition, non-`.pem` path)
- [x] T014 [P] [US2] Unit tests for envelope validation + freshness + version + ARN pin in `libs/self-monitoring/test/verify.spec.ts`: valid signature passes; tampered `Message` fails; `SignatureVersion: '1'` rejected; timestamp >1h old or >1h future rejected; `TopicArn` mismatch rejected (and rejected **before** any cert fetch — assert the fetch stub was never called)
- [x] T015 [P] [US2] Integration tests in `apps/core-api/test/integration/selfmon-security.integration-spec.ts` covering the four SC-004 classes end-to-end — FR-005 (unsigned → 401, wrongly-signed → 401), FR-006 (replayed → 200 `duplicate` with no second incident), FR-008 (malformed → 400) **plus**: missing header → 400, `>30` requests/min → 429, uniform reason-free 401 bodies across all auth failures, and **zero incidents created** in every rejection case
- [x] T016 [P] [US2] Integration test for the `SubscriptionConfirmation` handshake in the same file: a validly-signed confirmation for the pinned topic triggers exactly one outbound `GET` to a `SubscribeURL` on the allow-listed host and is audited; a confirmation with an off-host `SubscribeURL` is rejected 401 with no outbound request; an `UnsubscribeConfirmation` is logged but **never acted on**
- [x] T017 [P] [US2] Integration test that rejections are recorded (FR-009): cheap rejections produce an aggregated `selfmon.rejected` audit entry with `{count, firstAt, lastAt}` capped at one per (IP, reason) per minute; a bad-signature rejection produces an individual `selfmon.rejected.signature` entry

### Implementation for User Story 2

- [x] T018 [P] [US2] Zod schemas for the three SNS message types in `libs/self-monitoring/src/envelope.ts` per `contracts/sns-ingest.md` §2 — a malformed payload is rejected cleanly here, before any state is touched (FR-008)
- [x] T019 [P] [US2] `SELFMON_EVENT_TYPES` + payload interfaces in `libs/self-monitoring/src/events.ts` per data-model.md §2
- [x] T020 [US2] The verifier (FR-005) in `libs/self-monitoring/src/verify.ts`: canonical-string builder, `SigningCertURL` allow-list (anchored host from `region`, `https:` only, `.pem` path, no embedded credentials), the `sns-validator` wrapper promisified with `AbortSignal.timeout(3000)` and a 16 KB response cap, the bounded 8-entry/24h cert cache, the `SignatureVersion === '2'` requirement, the exact topic-ARN pin, and the ±1h freshness window
- [x] T021 [US2] `SnsSignatureGuard` (FR-005/FR-008) in `apps/core-api/src/selfmon/sns-signature.guard.ts` implementing the ordered pipeline steps 1–9 of `contracts/sns-ingest.md` §6, attaching the verified envelope to the request; fails **closed** with 503 when `SELFMON_SNS_TOPIC_ARN` or `SELFMON_ORG_SLUG` is unset
- [x] T022 [US2] Rejection auditing in `apps/core-api/src/selfmon/rejection-audit.ts` (FR-009): individual entries for signature/cert failures, LRU-bounded (1000 keys) per-(IP, reason)-per-minute aggregation for cheap rejections, flushed through the existing `AuditService` with `tenantId: null`. **The same aggregation must gate the emitted log lines, not just the audit rows** — this is FR-012's second-order brake: a forged-request flood that emitted one log line each would inflate CloudWatch ingest and fire the very alarm this feature ingests (research.md Decisions 9.4 and 10)
- [x] T023 [US2] `SelfMonitoringModule` in `apps/core-api/src/selfmon/selfmon.module.ts` with a static `.register()` that returns an empty module unless `SELFMON_ENABLED==='true'` — copying `McpGatewayModule.register()`'s pattern; import it in `apps/core-api/src/app.module.ts`
- [x] T024 [US2] The controller in `apps/core-api/src/selfmon/selfmon.controller.ts`: `POST /triggers/aws-sns` with `@Throttle({ limit: 30, ttl: 60_000 })` (FR-007) and `@UseGuards(SnsSignatureGuard)`. **Handle SNS's `Content-Type: text/plain` body** (read `req.rawBody` and `JSON.parse`, per `contracts/sns-ingest.md` §1) and return the exact status/body table in §7 — including the never-5xx invariant
- [x] T025 [US2] The `SubscriptionConfirmation` / `UnsubscribeConfirmation` handler in `apps/core-api/src/selfmon/selfmon.service.ts` per `contracts/sns-ingest.md` §8: auto-confirm only on a verified signature + pinned ARN + host-checked `SubscribeURL`; 5s timeout; audited; never act on an unsubscribe

**Checkpoint**: The endpoint exists and is safe to expose. **It creates nothing yet** — every
authentic message currently returns 200 `ignored`. This is a shippable, verifiable increment.

---

## Phase 4: User Story 1 — An infrastructure alarm opens a real incident (Priority: P1) 🎯 MVP

**Goal**: A verified, allow-listed alarm notification creates exactly one incident in the
operator's organization carrying everything a responder needs.

**Independent Test**: Publish a test alarm notification to the topic; confirm exactly one incident
appears in the operator's org, titled and described from the alarm, with the alarm's data on the
timeline.

### Tests for User Story 1 ⚠️

- [x] T026 [P] [US1] Unit tests for normalization in `libs/self-monitoring/test/normalize.spec.ts`: the CloudWatch alarm JSON shape → all FR-002 fields; the **AWS Budgets plain-text shape** (JSON.parse fails → text path, degraded structure, raw text preserved); `INSUFFICIENT_DATA` → neither raise nor recover; an unrecognized shape → ignored, never thrown
- [x] T027 [P] [US1] Unit tests for the allow-list matcher in `libs/self-monitoring/test/allowlist.spec.ts`: each of the three initial entries matches exactly; near-miss names do **not** match (no prefix/glob behaviour); budget 50%/80% keys do not match
- [x] T028 [P] [US1] Unit tests for the episode state machine in `libs/self-monitoring/test/episode.spec.ts`: `alarmKey` derivation from `AlarmArn` and from a budget notification; every row of data-model.md §5's transition table
- [x] T029 [P] [US1] Integration test in `apps/core-api/test/integration/selfmon-ingest.integration-spec.ts`: a validly-signed, allow-listed ALARM creates **exactly one** incident in the configured org, with `incident.triggered` at seq 0, `severity.proposed` at seq 1, `selfmon.marked` and `selfmon.alert.raised` on the timeline, and every FR-002 field present (SC-001/SC-002)
- [x] T030 [P] [US1] Integration test for one-episode-one-incident (SC-003/FR-003/FR-004/FR-013) in the same file: repeat ALARM → append with `repeat:true`, no second incident; OK → `selfmon.alert.recovered` appended and **`status` unchanged / no `status.changed` event**; flap ALARM→OK→ALARM → still one incident; then human-resolve and fire again → a **new** incident
- [x] T031 [P] [US1] Integration test for the circuit breaker (FR-012) in the same file: the 4th new incident for one `alarmKey` inside 24h is appended to the newest existing incident and audited as `selfmon.circuit_breaker.tripped`
- [x] T032 [P] [US1] Integration test for the non-allow-listed path (FR-014): a validly-signed alarm not in the list returns 200 `ignored`, creates no incident, and produces a `selfmon.alert.ignored` audit entry

### Implementation for User Story 1

- [x] T033 [P] [US1] `libs/self-monitoring/src/normalize.ts` — both payload shapes per `contracts/sns-ingest.md` §5, extending feature 002's `normalizeCloudWatch()` contract (also read `AlarmArn`, `OldStateValue`, `Trigger.ComparisonOperator`) rather than re-implementing it
- [x] T034 [P] [US1] `libs/self-monitoring/src/allowlist.ts` — the pure `matchAllowedAlarm()` matcher (exact string equality only)
- [x] T035 [P] [US1] `libs/self-monitoring/src/episode.ts` — `deriveAlarmKey()` and the pure episode state machine of data-model.md §5
- [x] T036 [US1] The enumerated alarm set in `apps/core-api/src/selfmon/alarm-allowlist.ts` — a frozen const with the three initial entries and their mandatory `noiseNote`s, per `contracts/alarm-allowlist.md` §3
- [x] T037 [US1] Ingest orchestration (FR-006 replay, FR-003 episode, FR-012 circuit breaker) in `apps/core-api/src/selfmon/selfmon.service.ts`: `MessageId` replay check (§4.1 of data-model.md), `pg_advisory_xact_lock(hashtext(alarmKey))` inside `withTenant`, episode lookup, circuit-breaker check, then create-or-append
- [x] T038 [US1] Incident seeding (FR-001/FR-002/FR-015) in the same service, reusing feature 002's pipeline verbatim: `IncidentsService.create()` → `appendSystemEvent('incident.triggered', seq 0)` → `appendSystemEvent('severity.proposed', seq 1)` → `selfmon.marked` → `selfmon.alert.raised`; add `'sns'` to the existing `IngestPath` union in `apps/core-api/src/triggers/triggers.service.ts`
- [x] T039 [US1] Recovery + repeat handling in the same service: append `selfmon.alert.recovered` / `selfmon.alert.raised{repeat:true}` and **never** write `status.changed` (FR-004, Principle V)
- [x] T040 [US1] Success/ignored/throttled audit entries per `contracts/sns-ingest.md` §9

**Checkpoint**: US1 + US2 both work. This is the MVP — an alarm becomes an incident, and the
endpoint is safe. Deployable and demonstrable.

---

## Phase 5: User Story 3 — Honest handling of what self-monitoring cannot do (Priority: P2)

**Goal**: A gap in Landfall's own recording is *discoverable* rather than looking healthy — via a
channel that does not depend on Landfall, plus retrospective reconciliation once it is back.

**Independent Test**: Take the platform offline, fire an alarm, and confirm the operator still
learns about it through the pre-existing channel; on recovery, confirm the gap is recorded.

### Tests for User Story 3 ⚠️

- [x] T041 [P] [US3] Unit tests for `diffAlarmHistory()` in `libs/self-monitoring/test/reconcile.spec.ts`: a `→ALARM` transition AWS knows about with no matching Landfall event is a gap; a matching event is not; transitions outside the window are ignored; duplicate detection of the same gap is idempotent
- [x] T042 [P] [US3] Integration test in `apps/core-api/test/integration/selfmon-coverage.integration-spec.ts`: with a stubbed `DescribeAlarmHistory`, the sweep records `selfmon.gap.detected`; `GET /o/:slug/self-monitoring/coverage` returns the shape in `contracts/coverage-api.md` §2, reports `sweepStale: true` before the first sweep, and is 403 for a non-member

### Implementation for User Story 3

- [x] T043 [P] [US3] `libs/self-monitoring/src/reconcile.ts` — the pure `diffAlarmHistory()` comparing AWS state transitions against Landfall's `selfmon.alert.raised` events
- [x] T044 [US3] `SelfMonReconcileService` in `apps/core-api/src/selfmon/selfmon-reconcile.service.ts`: `@Cron` every 15 minutes (gated by `SELFMON_RECONCILE_ENABLED`), calls `DescribeAlarmHistory` for each allow-listed alarm over 24h, records `selfmon.gap.detected`, tracks `lastSweepAt`/`lastGapDetectedAt`. Mirrors `apps/core-api/src/slo/slo-evaluator.service.ts`'s shape, including its documented multi-replica caveat (plan.md Complexity Tracking)
- [x] T045 [US3] `GET /o/:slug/self-monitoring/coverage` in `apps/core-api/src/selfmon/selfmon.controller.ts` per `contracts/coverage-api.md` — `SessionAuthGuard` + `PoliciesGuard` + `@RequirePermission('member', …)`, returning `topicArnConfigured` as a **boolean** (never the ARN) and the constant, honestly-noted `independentChannel.assumedActive`

**Checkpoint**: All three stories functional in code. Infrastructure work remains.

---

## Phase 6: Infrastructure (Terraform)

**Purpose**: The delivery path and the out-of-Landfall gap channel. Ordering inside this phase is
load-bearing.

- [x] T046 Set `signature_version = 2` on `aws_sns_topic.budget_alerts` in `deploy/aws/modules/budget/main.tf` (research.md Decision 3.3) — **must be applied before T050**
- [x] T047 Add `lifecycle { prevent_destroy = true }` to `aws_sns_topic_subscription.budget_alerts_email` in the same file, with a comment citing FR-010 (research.md Decision 12.1)
- [x] T048 [P] Add SNS delivery-status logging in `deploy/aws/modules/budget/main.tf`: the `aws_iam_role` + policy SNS assumes to write to CloudWatch Logs, and `sns_failure_feedback_role_arn` on the topic with **failure sample rate 100 and success feedback OFF** (research.md Decision 12.2)
- [x] T049 [P] Add the gap channel in `deploy/aws/modules/budget/main.tf`: `aws_sns_topic.selfmon_gap_alerts` with an **email-only** subscription (no HTTPS subscriber, by construction), an `aws_cloudwatch_log_metric_filter` on the SNS failure-feedback log group, and `aws_cloudwatch_metric_alarm.sns_delivery_failure` publishing **only** to that new topic; export `gap_alerts_topic_arn` from `deploy/aws/modules/budget/outputs.tf`
- [x] T050 Add the HTTPS subscription `aws_sns_topic_subscription.landfall_https` (`count = var.enable_self_monitoring ? 1 : 0`, `endpoint_auto_confirms = true`) plus the `enable_self_monitoring` / `selfmon_endpoint_url` variables in `deploy/aws/modules/budget/variables.tf`; wire them through `deploy/aws/envs/shared/main.tf`
- [x] T051 [P] Add the `SELFMON_*` values to `module.secrets.secrets` in `deploy/aws/envs/dev/main.tf` (`SELFMON_ENABLED = "false"` initially) and, written-but-unapplied, in `deploy/aws/envs/prod/main.tf`
- [x] T052 [P] Grant `cloudwatch:DescribeAlarmHistory` + `cloudwatch:DescribeAlarms` (resource-scoped to this environment's alarms) to the instance role in `deploy/aws/modules/app_instance/iam.tf`, following 039's scoped-policy pattern
- [x] T053 Run `terraform fmt -recursive` and `terraform validate` in `deploy/aws/envs/shared`, `deploy/aws/envs/dev` and `deploy/aws/envs/prod`; review `terraform plan` output for `envs/shared` and `envs/dev` — **do not apply here**

---

## Phase 7: Enablement & Live Verification

**Purpose**: Turn it on in the documented order and verify against the success criteria. Every task
in this phase **requires a human** — each one applies to real AWS or flips a live flag.

- [X] T054 **[HUMAN]** `terraform apply` `envs/shared` for T046–T049 (signature version, prevent_destroy, feedback role, gap topic + alarm). Confirm the new `landfall-selfmon-gap-alerts` email subscription
      - **COMPLETED 2026-07-31.** `terraform apply envs/shared` ran clean: 7 added, 2 changed, 0 destroyed. Verified against AWS afterwards — `landfall-combined-alerts` now reports `SignatureVersion: 2` (it was unset, i.e. defaulting to 1), and `landfall-selfmon-gap-alerts` was created with its own email subscription, the SNS delivery-failure feedback role, the failure log group/metric filter and the delivery-failure alarm. Applied deliberately while `enable_self_monitoring = false`, so no HTTPS subscription exists yet — which is what makes the T057-before-T058 ordering trap structurally impossible rather than merely documented: the topic is already at v2 before any subscription can be created, so a `SubscriptionConfirmation` can never be rejected for being v1.
- [ ] T055 **[HUMAN]** Confirm T008–T010 are complete (OTel noise resolved, 24h clean baseline measured, alarm thresholds re-tuned). **This gates everything below** (research.md Decision 13)
- [ ] T056 **[HUMAN]** Set `SELFMON_ENABLED=true` + `SELFMON_SNS_TOPIC_ARN` + `SELFMON_ORG_SLUG` in dev's SSM parameters; redeploy core-api
- [ ] T057 **[HUMAN]** Run the full rejection battery from `quickstart.md` §4 against live `https://api-dev.landfalls.ai/triggers/aws-sns` — **before any subscription exists**. Verify all seven cases, zero incidents created, uniform 401 bodies, and audit entries present (SC-004)
- [ ] T058 **[HUMAN]** `terraform apply -var enable_self_monitoring=true` on `envs/dev`; confirm the subscription reaches `Confirmed` and a `selfmon.subscription.confirmed` audit entry exists
- [ ] T059 **[HUMAN]** Live verification per `quickstart.md` §5: `set-alarm-state ALARM` → exactly one incident with all FR-002 fields (SC-001/SC-002); repeat → still one (SC-003); `OK` → recovered appended, status unchanged (FR-004); flap → still one (FR-013); resolve then fire → a new incident
- [ ] T060 **[HUMAN]** US3 verification per `quickstart.md` §6: stop the dev instance, fire an alarm, confirm (a) the email arrives (SC-005), (b) a delivery-failure entry appears in the SNS failure log group and the gap alarm emails via the separate topic, (c) after restart the sweep records `selfmon.gap.detected` within 15 min and `GET .../coverage` reports it (FR-011). Restart the instance
- [x] T061 **[HUMAN]** Record `prod` as **written but unverified** in `deploy/aws/README.md` (prod has never been applied — plan.md Technical Context)

---

## Phase 8: Polish & Cross-Cutting

- [x] T062 [P] Add a "Self-monitoring" runbook section to `deploy/aws/README.md` covering the enablement order, the emergency stop (`SELFMON_ENABLED=false`), the four runbook scenarios from `quickstart.md` §7, an explicit **"never remove the email subscription"** warning (FR-010), and a dated **SC-006 review reminder** — one month after enablement, walk `contracts/alarm-allowlist.md` §6 step 6 and remove any entry the operator did not in fact want to know about
- [x] T063 [P] Add a `selfMonitoring` badge to the incident list / war-room header in `apps/web/` so these incidents are visibly distinguishable from customer incidents (FR-015), reading `state.selfMonitoring` from the existing incident-state read. **Done** — `WarRoomHeader` badges it next to the display id (via `useIncidentMeta`); the org incident list's `IncidentRow` reuses the same `GET .../incidents/:id/state` read per row (the list endpoint itself stays a cheap denormalized read with no `selfMonitoring` column)
- [x] T064 [P] Apply the metrics-exclusion filter (`selfMonitoring = true`) wherever `synthetic = true` is already filtered for product-usage metrics, per data-model.md §3's table — **and confirm these incidents remain included in the incident list and postmortems**
- [x] T065 [P] Add the coverage banner to the org incident list in `apps/web/` when `sweepStale || gapsLast24h > 0`, per `contracts/coverage-api.md` §5. **Done** — `CoverageBanner` in `OrgDashboardPage.tsx`, backed by a new `apps/web/src/api/selfMonitoring.ts` client for `GET .../self-monitoring/coverage`; per §6, never renders green and never surfaces `independentChannel.assumedActive` as confirmation
- [x] T066 Update `CLAUDE.md`'s active-plan pointer to `specs/040-self-monitoring-alerts/plan.md` and move the previous entry to the "Prior plan" list
- [x] T067 Run the full suite: `pnpm test` and `pnpm nx run-many -t test:integration`; confirm CI green

---

## Dependencies & Execution Order

### Phase dependencies

- **Phase 1 (Setup)** — no dependencies
- **Phase 2 (Foundational)** — T006/T006a/T007 depend on Phase 1. **T008→T009→T010 are strictly
  sequential** and include a 24-hour wall-clock wait; start them first, in parallel with everything
  else, because they gate Phase 7
- **Phase 3 (US2)** — depends on Phase 1 + T006/T006a. **Deliberately before US1**
- **Phase 4 (US1)** — depends on Phase 3 (needs the verified envelope on the request) + T006/T006a
- **Phase 5 (US3)** — depends on Phase 1 + T006; independent of US1/US2 code paths, though its
  gap-diff is only meaningful once US1 writes `selfmon.alert.raised`
- **Phase 6 (Terraform)** — independent of Phases 3–5; **T046 must precede T050**
- **Phase 7 (Enablement)** — depends on **all** of Phases 3–6, and is gated by T055 (which is gated
  by T008–T010)
- **Phase 8 (Polish)** — T063–T065 depend on their stories; T067 depends on everything

### Story dependencies

- **US2 (P1)** — independently testable and shippable on its own. It is the security gate
- **US1 (P1)** — depends on US2's guard. Cannot ship first without exposing an unauthenticated
  incident-creating endpoint
- **US3 (P2)** — independently testable. Its infrastructure half (T048/T049) is meaningful even if
  US1/US2 were never enabled

### Parallel opportunities

```bash
# Phase 1
T004, T005                                     # config schema + accessor

# Phase 2 — start the long-lead prerequisite immediately, in parallel with all code work
T008 → T009 (24h) → T010                       # sequential, but off the critical path of Phases 3-6

# Phase 3 tests (all different files)
T011, T012, T013, T014, T015, T016, T017

# Phase 3 implementation
T018, T019                                     # then T020 → T021 → T022 → T023 → T024 → T025

# Phase 4 tests
T026, T027, T028, T029, T030, T031, T032

# Phase 4 pure lib
T033, T034, T035                               # then T036 → T037 → T038 → T039 → T040

# Phase 6 Terraform
T048, T049, T051, T052                         # T046 → T050 is the one ordered pair

# Phase 8
T062, T063, T064, T065
```

---

## Implementation Strategy

### MVP (US2 + US1)

1. Phase 1 Setup, and **kick off T008 immediately** — it has a 24-hour measurement window
2. Phase 2 T006/T006a/T007 (the projection, including the latent title/status fix)
3. Phase 3 — US2 in full. **Stop and validate**: the endpoint exists, is publicly reachable, and
   rejects everything. Shippable with `SELFMON_ENABLED=false`
4. Phase 4 — US1. **Stop and validate**: an alarm becomes exactly one incident
5. Phase 6 Terraform, then Phase 7 enablement in the documented order

### Incremental delivery

| Increment | Contains | Demonstrable value |
|---|---|---|
| 1 | Phases 1–2 | Projection understands self-monitoring incidents; the noise prerequisite is underway |
| 2 | + Phase 3 (US2) | A verified, publicly-exposed endpoint that provably rejects forgery — the trust boundary, shipped and tested, with nothing yet exposed |
| 3 | + Phase 4 (US1) | **MVP** — an alarm on Landfall's own infra opens a real incident inside Landfall |
| 4 | + Phase 5 (US3) | Gaps become discoverable rather than looking healthy |
| 5 | + Phases 6–8 | Live in `dev`, verified against every success criterion, documented |

### What depends on a human

Ten tasks cannot be completed by an agent:

| Task | Why |
|---|---|
| T008 | Diagnosing a live production defect and choosing between two fixes |
| T009 | A 24-hour wall-clock measurement window on live infrastructure |
| T010 | A threshold judgement based on T009's data |
| T054, T058 | `terraform apply` against real AWS (explicitly out of an agent's remit) |
| T055 | The go/no-go gate on the prerequisite |
| T056 | Writing live SSM parameters and redeploying |
| T057, T059, T060 | Verification against a live environment, including stopping and restarting an EC2 instance |
| T061 | Recording an operational decision about `prod` |

---

## Task summary

| Phase | Tasks | Count |
|---|---|---|
| 1 — Setup | T001–T005 | 5 |
| 2 — Foundational | T006, T006a, T007–T010 | 6 |
| 3 — US2 (security gate, P1) | T011–T025 | 15 |
| 4 — US1 (MVP, P1) | T026–T040 | 15 |
| 5 — US3 (P2) | T041–T045 | 5 |
| 6 — Infrastructure | T046–T053 | 8 |
| 7 — Enablement & live verification | T054–T061 | 8 |
| 8 — Polish | T062–T067 | 6 |
| **Total** | | **68** |

Test tasks: 17 (T007, T011–T017, T026–T032, T041, T042). Human-gated: 10.

---

## Notes

- `[P]` = different files, no dependency on an incomplete task
- **Zero database migrations.** The whole feature rides the existing event-sourced projection
- **Never add a `NODE_ENV === 'test'` bypass to the signature verifier.** The tests sign real
  messages with a real throwaway key; the verification path runs for real in every test
- Commit after each task or logical group; each checkpoint is independently validatable

---

## Implementation status (2026-07-31)

**Done: 56 of 68.** Everything that does not require real AWS or a human decision.

**Left to a human — needs live AWS.** T054, T056, T057, T058, T059, T060 all apply to real AWS or
flip a live flag, and are explicitly outside an agent's remit. T057 in particular must be run
BEFORE T058: prove the endpoint rejects everything while no subscription points at it.

**Left to a human — needs a judgement.** T008 (diagnose the live OTel exporter loop and choose
between two fixes), T009 (a 24-hour wall-clock measurement window), T010 (a threshold judgement on
T009's data), T055 (the go/no-go gate on all three).

**Left to another agent — file-ownership split.** T063 (`selfMonitoring` badge) and T065 (coverage
banner) both live in `apps/web/`, which this implementation did not own. Both are additive UI over
data the API already returns: `GET .../incidents/:id/state` now carries `selfMonitoring` and
`alarmKey`, and `GET /o/:slug/self-monitoring/coverage` returns `sweepStale` and `gapsLast24h`.

**Deviations from the plan, recorded:**

1. **T003 — `sns-validator` was NOT adopted.** Its constructor check passed, but three MANDATORY
   rules of `contracts/sns-ingest.md` §3 are structurally unreachable through it (no fetch timeout,
   no response size cap, an unbounded never-expiring cert cache, and `url.parse` instead of
   `new URL()`). Took the pre-documented fallback in §4.1. Full reasoning in research.md
   Decision 4.1. **No new runtime dependency was added.**
2. **`apps/core-api/test/integration/bootstrap.ts` gained an optional, defaulted `overrides`
   parameter.** It lets a test swap a pure TRANSPORT (the certificate fetch) via standard Nest
   `overrideProvider`. There is deliberately no `NODE_ENV === 'test'` branch anywhere in the
   verification path: every test signs a real message with a real RSA key and the real
   canonical-string/host-allow-list/ARN-pin/freshness/RSA-SHA256 path runs for all of them.
3. **T016's suite lives in its own file** (`selfmon-handshake.integration-spec.ts`), because
   `startStack()` can only be called once per test file — `AppConfigModule` snapshots `process.env`
   when `app.module.ts` is first required, and Jest caches that per file.

**A bug the integration tests caught that the unit tests structurally could not:** SNS sends JSON
under `Content-Type: text/plain`, which no registered Express parser touches — so a genuine SNS
delivery arrives with neither a parsed `body` NOR a `rawBody` (Nest's `rawBody: true` only captures
bytes a parser actually processed). Every real message would have been rejected as "malformed
payload" while every hand-crafted `application/json` test passed. The guard now falls back to
reading the unconsumed request stream, with a hard 512 KB pre-authentication cap.

