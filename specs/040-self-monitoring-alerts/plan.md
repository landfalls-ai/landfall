# Implementation Plan: Landfall Monitors Its Own Infrastructure

**Branch**: `040-self-monitoring-alerts` | **Date**: 2026-07-31 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/040-self-monitoring-alerts/spec.md`

## Summary

Close the dogfooding loop: an alarm on Landfall's own AWS deployment becomes a real incident
**inside Landfall**, in the operator's own organization, with the product's full response
machinery pointed at the platform itself.

The mechanism is a **second subscription** on the SNS topic 035 created and 039 already publishes
to (`landfall-combined-alerts`) — protocol `https`, endpoint `POST /triggers/aws-sns` on core-api.
The existing email subscription is untouched and remains the primary, Landfall-independent channel
(FR-010); Landfall is strictly an *additional* consumer.

The one genuinely new trust boundary is that public endpoint, and it is the centre of gravity of
this plan. **Feature 011's ingest token is not sufficient and is not used here** — SNS cannot set
an `Authorization` header, and (more importantly) a bearer token proves knowledge of a string, not
*origin*, which is what FR-005 actually requires. Authentication is instead **AWS SNS message
signature verification** (`SignatureVersion 2` / RSA-SHA256, via AWS's own `sns-validator`,
wrapped to add a region-anchored `SigningCertURL` host allow-list, a mandatory exact **topic-ARN
pin**, a ±1h timestamp window, and a bounded cert cache) behind a cost-ascending check pipeline in
which every rejection short of a forged AWS signature costs one string comparison
(research.md Decisions 1–5).

Duplicate handling uses **two distinct keys** (Decision 6): SNS `MessageId` for at-least-once
delivery replay (FR-006), and **`alarmKey` = the alarm's `AlarmArn`** for episode identity — where
an episode stays open until a *human* resolves the incident, not until the alarm returns to OK.
That single definition makes repeat, recovery and flapping all collapse to one incident
(FR-003/FR-004/FR-013) with no auto-close. A Postgres transaction-scoped advisory lock on the
alarm key serializes concurrent deliveries.

Which alarms may open incidents is a **checked-in TypeScript constant** (Decision 7), not an env
var — adding a noisy alarm requires a commit, a diff and a review, which is what FR-014 is
actually asking for. Non-allow-listed alerts are audited and dropped, never silently discarded.

For US3, the plan is deliberately honest (Decision 12): the email path is pinned with
`prevent_destroy`; **SNS delivery-failure feedback** logs every failed delivery to CloudWatch
*outside* Landfall and alarms to a **separate, HTTPS-free topic** so the gap detector cannot feed
itself; and a 15-minute in-app sweep reconciles CloudWatch `DescribeAlarmHistory` against
Landfall's own timeline so an unrecorded window is visibly *unrecorded* rather than visibly
healthy. What remains unsolvable is stated plainly rather than papered over — above all that 035's
Budget Action stops compute exactly when the most important alarm fires.

**Zero database schema change.** The self-monitoring marker and the episode key ride the existing
event-sourced projection exactly as feature 036's `synthetic` flag does — but as a **separate,
orthogonal** `selfMonitoring` field, because these incidents are *real* and calling them synthetic
would be false (Decision 11).

**Hard prerequisite**: live `dev`'s core-api currently emits an OTel export failure with a full
stack trace every ~30s (~5 MB/day = ~15% of dev's 34 MB/day log-ingest alarm threshold). Enabling
a log-derived alarm-to-incident bridge over that baseline would make the feature's first output
junk. Fixing/silencing it, re-measuring, and re-tuning the threshold blocks enablement
(Decision 13).

## Technical Context

**Language/Version**: TypeScript 5.x / Node.js 20, NestJS 11 (core-api). HCL (Terraform, AWS
provider) for the SNS subscription, topic attributes and the gap-detection topic/alarm.
**Primary Dependencies**: `sns-validator` `^0.3.5` (**new** — AWS's own JS SNS message validator,
`github.com/aws/aws-js-sns-message-validator`; Principle I buy-over-build, with a documented
hand-rolled `node:crypto` fallback in `contracts/sns-ingest.md` §4);
`@aws-sdk/client-cloudwatch` (**already a core-api devDependency — promoted to a dependency**) for
`DescribeAlarmHistory`; `@nestjs/schedule` (already used by `slo-evaluator.service.ts`);
`@nestjs/throttler` (already global); `node:crypto` (already used); Prisma/`withTenant` (existing).
**Storage**: **No schema change.** State lives in the existing `timeline_events` /`incidents`
tables via new `selfmon.*` timeline event types folded into the existing projection. Concurrency
via `pg_advisory_xact_lock`. Cert cache and rejection-aggregation counters are bounded in-process
(non-authoritative, safe to lose).
**Testing**: Vitest unit tests for the pure lib (`libs/self-monitoring`) — canonical-string
construction incl. the `Subject`-only-if-present rule, cert-URL allow-list including the seven named
bypass shapes, allow-list matching, episode-key derivation, both payload shapes, gap diffing.
Testcontainers integration tests for the endpoint — the four US2 rejection classes (unsigned,
wrongly-signed, replayed, malformed), the handshake, one-episode-one-incident across
repeat/recovery/flap, and the circuit breaker. Then live verification against **`dev`** mapped 1:1
to the success criteria.
**Target Platform**: AWS `us-east-1` — the 035 `dev` environment (live since 2026-07-30) and
`prod` (Terraform written, never applied).
**Project Type**: Backend service extension (one new core-api module + one new pure lib) plus a
Terraform extension of an existing deployed environment. No frontend work in P1; one small
optional web surface in US3.
**Performance Goals**: None beyond non-interference. The binding property is that the ingest
endpoint must **never** return 5xx for a message it cannot process (a 5xx makes SNS retry
forever); unprocessable-but-authentic messages return 200 and are audited.
**Constraints**: $0 additional recurring cost (SNS HTTP delivery and `Describe*` calls are within
free tiers; one extra SNS topic is free); no new inbound port (reuses 443/Caddy); no new
long-lived credential in core-api beyond the existing instance role; must not weaken 035's no-SSH
posture; **must not disable or replace the email channel** (FR-010); default-OFF until explicitly
enabled (Decision 14); blocked on the OTel noise fix (Decision 13).
**Scale/Scope**: 3 allow-listed alarms initially; expected volume single-digit alerts/month. One
new pure lib, one new core-api module (~7 files), 4 new timeline event types, 2 new projection
fields (+1 latent title/status projection fix — data-model.md §3.1), 1 read-only API endpoint, ~5 Terraform resource additions across 2 modules.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design — still passing.*

| Principle | Status | Notes |
|---|---|---|
| **I. Buy/Adopt Over Build — Core-Only Engineering** | **PASS** | The security-critical crypto is **adopted, not built**: `sns-validator` is AWS's own published validator (research.md Decision 4), with the gaps it leaves enumerated and the hand-rolled fallback documented so the dependency is replaceable rather than load-bearing. Delivery is a managed AWS primitive (SNS HTTPS subscription), not a queue/poller we operate. Rate limiting is `@nestjs/throttler`, scheduling is `@nestjs/schedule`, concurrency control is Postgres advisory locks — all existing/first-party. Decision 0 records four rejected delivery mechanisms with rationale, satisfying this principle's evidence requirement. Nothing infra-shaped is built. |
| **II. Security & Multi-Tenant Isolation First** | **PASS** | This feature *is* a security design (US2 is P1 alongside US1, deliberately). Default-deny throughout: the module is not mounted unless `SELFMON_ENABLED=true`; an unset topic ARN fails **closed** (503), never open; every check is an allow-list (topic ARN exact-equality, cert-URL host anchored regex, alarm allow-list) rather than a deny-list. Tenant isolation is preserved — all writes go through `withTenant` under RLS against exactly one configured org, and the endpoint has no tenant-selection input an attacker could steer. The `SigningCertURL` SSRF primitive is closed by construction (single allowed host + bounded cache + timeout). Audit coverage is complete and, per Decision 10, designed so it cannot itself be turned into an amplification vector. |
| **III. Built for Scale & Statelessness From Day One** | **PASS** | The handler is stateless; all durable state is in Postgres. Concurrency across replicas is handled by a **database** advisory lock, not process memory — so it is correct with N replicas. The in-process cert cache and rejection-aggregation counters are explicitly non-authoritative (losing them costs one cert fetch / a few extra audit rows). The scheduled sweep is the one component needing single-execution semantics across replicas; this is called out as a known limitation with the same posture as the existing `slo-evaluator` (see Complexity Tracking). |
| **IV. Event-Sourced Truth & Immutable Auditability** | **PASS** | Strongly reinforced. Every alert becomes an append-only timeline event; `selfMonitoring` and `alarmKey` are **projections**, never independently mutated columns — the same fold-based approach 031 and 036 established. Recovery is a `selfmon.alert.recovered` event, deliberately **not** a `status.changed`, so nothing auto-mutates lifecycle state. Every claim carries provenance: the raw SNS `MessageId`, `AlarmArn`, metric, threshold and the verbatim `NewStateReason` are on the timeline, so a responder can trace every statement to the payload it came from (SC-002). Rejections are audited (FR-009). |
| **V. Human-in-the-Loop for State-Changing Actions** | **PASS** | Deliberately reinforced by FR-004: an alarm returning to OK **does not close the incident** — a human decides when it is genuinely resolved. The feature's only automatic write is *opening* an incident and appending to its timeline, which is the same propose-only posture feature 002's trigger gateway has had since day one; it executes no remediation, mutates no infrastructure, and touches no tenant state beyond one configured org. The `SubscriptionConfirmation` auto-confirm is the one automatic outbound action and is gated on a verified signature **plus** the pinned topic ARN **plus** a host-checked `SubscribeURL`, and is audited. |
| **VI. Monorepo & Framework Discipline (NestJS)** | **PASS** | Pure logic in `libs/self-monitoring`, IO in `apps/core-api/src/selfmon/` — the exact split 027/028/029/030 use. Framework building blocks used rather than reinvented: a **Guard** for signature verification, a **Pipe** (Zod) for envelope validation, `@Throttle` for rate limiting, `@Cron` for the sweep, `AppConfigService` for config, the existing `AuditService` interceptor path. Conditional mounting via `SelfMonitoringModule.register()` copies `McpGatewayModule.register()` verbatim. |
| **VII. Spec-Driven, Test-Backed Delivery** | **PASS** | specify → clarify → plan → tasks → analyze followed. `contracts/sns-ingest.md` is an authoritative contract (envelope schema, ordered check pipeline, canonical-string rules, status-code semantics incl. the never-5xx rule) that the tests assert against. Every success criterion maps to a verification task; SC-004's four rejection classes are each a named test. The negative-path tests double as a regression suite for the trust boundary. |

**One documented deviation** — see Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/040-self-monitoring-alerts/
├── plan.md                     # This file
├── research.md                 # Phase 0 — 15 decisions: delivery mechanism, why 011's token is
│                               #   insufficient, endpoint identity, the full signature algorithm,
│                               #   check ordering, the two dedup keys, the allow-list, payload
│                               #   shapes, loop prevention, rate limiting, ownership + metrics
│                               #   exclusion, the paradox, the OTel prerequisite, default-OFF
├── data-model.md               # Phase 1 — new timeline event types + projection fields (no schema
│                               #   change), the episode state machine, Terraform resource model
├── quickstart.md               # Phase 1 — enablement order, local testing, live verification,
│                               #   runbook, how to add an alarm to the allow-list
├── contracts/
│   ├── sns-ingest.md           # Phase 1 — THE authoritative security contract: envelope schema,
│   │                           #   the ordered check pipeline, canonical string, status codes
│   ├── alarm-allowlist.md      # Phase 1 — the enumerated alarm set (FR-014) + how to extend it
│   └── coverage-api.md         # Phase 1 — GET /o/:slug/self-monitoring/coverage (US3)
├── checklists/
│   └── requirements.md         # Pre-existing
└── tasks.md                    # Phase 2 output
```

### Source Code (repository root)

```text
libs/self-monitoring/                     # NEW — pure, IO-free, unit-testable
├── src/
│   ├── index.ts
│   ├── envelope.ts                       #   Zod schemas for the 3 SNS message types
│   ├── verify.ts                         #   verifySnsEnvelope(): canonical string, cert-URL
│   │                                     #     allow-list, sns-validator wrapper, ARN pin,
│   │                                     #     freshness window, bounded cert cache
│   ├── normalize.ts                      #   Message → NormalizedAlert; BOTH shapes (CloudWatch
│   │                                     #     alarm JSON + AWS Budgets plain text)
│   ├── allowlist.ts                      #   matchAllowedAlarm() (pure matcher; the DATA lives in
│   │                                     #     apps/core-api — see below)
│   ├── episode.ts                        #   alarmKey derivation + episode state machine
│   ├── reconcile.ts                      #   diffAlarmHistory(): AWS history vs Landfall events
│   └── events.ts                         #   SELFMON_EVENT_TYPES + payload types
├── test/                                 #   Vitest unit tests
├── package.json
└── project.json

apps/core-api/src/selfmon/                # NEW — the IO/Nest layer
├── selfmon.module.ts                     #   .register() — mounts nothing unless SELFMON_ENABLED
├── selfmon.controller.ts                 #   POST /triggers/aws-sns  + GET .../coverage
├── sns-signature.guard.ts                #   the ordered check pipeline (Decision 5)
├── selfmon.service.ts                    #   dedup, advisory lock, episode routing, incident
│                                         #     create/append, circuit breaker
├── rejection-audit.ts                    #   individual vs. aggregated rejection recording (FR-009)
├── alarm-allowlist.ts                    #   THE enumerated alarm set (FR-014) — checked-in const
└── selfmon-reconcile.service.ts          #   @Cron 15m sweep vs DescribeAlarmHistory (US3)

apps/core-api/src/
├── app.module.ts                         # MODIFIED — import SelfMonitoringModule.register()
├── incidents/incident-events.ts          # MODIFIED — fold `selfmon.marked` → selfMonitoring +
│                                         #   alarmKey (mirrors 036's `demo.marked` → synthetic);
│                                         #   ALSO fold `incident.triggered` → title + status,
│                                         #   fixing a latent feature-002 gap (data-model.md §3.1)
└── package.json                          # MODIFIED — + sns-validator; promote
                                          #   @aws-sdk/client-cloudwatch to a dependency

libs/config/src/
├── config.schema.ts                      # MODIFIED — SELFMON_* env vars
└── app-config.service.ts                 # MODIFIED — selfMonitoring accessor

deploy/aws/
├── modules/budget/
│   ├── main.tf                           # MODIFIED — signature_version = 2 on the topic;
│   │                                     #   prevent_destroy on the email subscription;
│   │                                     #   optional https subscription; SNS failure-feedback
│   │                                     #   role + the separate landfall-selfmon-gap-alerts
│   │                                     #   topic + its metric-filter alarm
│   ├── variables.tf                      # MODIFIED — enable_self_monitoring, selfmon_endpoint_url
│   └── outputs.tf                        # MODIFIED — sns_topic_arn already exported; add
│                                         #   gap_alerts_topic_arn
├── envs/shared/main.tf                   # MODIFIED — pass the new budget-module variables
├── envs/dev/main.tf                      # MODIFIED — SELFMON_* into module.secrets
├── envs/prod/main.tf                     # MODIFIED — same (written, not applied)
└── README.md                             # MODIFIED — new "Self-monitoring" runbook section
```

**Structure Decision**: The pure/IO split (`libs/self-monitoring` + `apps/core-api/src/selfmon/`)
is the repo's established shape for exactly this kind of feature (`libs/oncall` + `OnCallModule`,
`libs/vetting` + `VettingModule`, `libs/dual-track`). It matters more than usual here: the
signature verifier, the canonical-string builder and the cert-URL allow-list are the security core,
and putting them in a pure lib makes them exhaustively unit-testable — including the bypass shapes
— without standing up a server.

**The allow-list *data* deliberately lives in `apps/core-api/src/selfmon/alarm-allowlist.ts`, not
in the lib**, while the *matcher* lives in the lib. This keeps the lib environment-agnostic and
reusable, and puts the thing FR-014 wants to be a deliberate act in the application's own source
where a diff to it is obvious in review.

**The endpoint lives under `/triggers/*`** — same URL family as feature 011's `POST /triggers` —
because it *is* the multi-source trigger surface, and it reuses 002/011's entire downstream
pipeline (`IncidentsService.create()` → `incident.triggered` → `severity.proposed`), its
`normalizeCloudWatch()` parser and its audited-rejection pattern. It is a **separate controller
with a separate guard** only because the authentication models are fundamentally different
(cryptographic proof-of-origin vs. a shared bearer token); merging them into one guard would
weaken both. research.md Decision 1 records this in full.

## Decisions needing review

Every item below was decided by the implementing agent under an autonomous-run instruction, not by
a human. Each is defensible and grounded in existing repo practice, but each is a genuine choice a
human may want to overrule. They are also recorded in spec.md's `## Clarifications`.

| # | Decision | Where | Main tradeoff |
|---|---|---|---|
| 1 | **Feature 011's ingest token is replaced, not layered on** — the SNS endpoint uses signature verification and presents no bearer token | research.md D1; contracts/sns-ingest.md | Two ingest surfaces with two auth models now exist and must not be "unified" later. The alternative (a Lambda relay that holds the token) would have preserved a single auth model but adds a deployable unit and *weakens* the trust boundary to "whoever holds the token". |
| 2 | **No secret in the endpoint URL** — fixed public path `/triggers/aws-sns` | research.md D2 | Loses a cheap pre-filter against internet scanners; gains no secret that leaks into Caddy access logs (which 039 now ships to CloudWatch) or SNS subscription attributes. The ordered check pipeline provides the pre-filter for free. |
| 3 | **Require `SignatureVersion 2` (SHA-256); reject v1** — needs `signature_version = 2` on the topic | research.md D3.3 | Correct for a new trust boundary, but creates an **apply-order dependency**: the Terraform change must land before the subscription, or the first delivery is rejected. |
| 4 | **Adopt `sns-validator`** rather than hand-rolling `node:crypto` verification | research.md D4 | A small, low-velocity third-party package in the security-critical path — mitigated by a documented replaceable fallback. Hand-rolling would avoid the dependency but put fiddly canonicalization on us. |
| 5 | **`alarmKey` = `AlarmArn`, and an episode ends on *human resolution*, not on OK** | research.md D6.2 | Makes flapping produce one incident (correct, FR-013) — but means a long-open unresolved incident absorbs a genuinely *new* later occurrence of the same alarm into the same room. Judged correct: if nobody resolved it, it is the same problem. |
| 6 | **Allow-list in checked-in TypeScript, not an env var** | research.md D7 | Adding an alarm needs a commit + redeploy — deliberately slower. That is the point of FR-014, but it means an operator cannot silence a mid-incident noise source without a deploy. Mitigated: `SELFMON_ENABLED=false` is the emergency stop. |
| 7 | **Budget 50%/80% excluded; only 100% opens an incident** | research.md D7 | Avoids cry-wolf (SC-006); accepts that the 50/80 early warnings stay email-only. |
| 8 | **A new `selfMonitoring` projection field rather than reusing 036's `synthetic`** | research.md D11; data-model.md | One more projection field. Rejected reuse because `synthetic` means "never happened", which would be false and would hide these from postmortems. |
| 9 | **These incidents are excluded from product-usage metrics but included in the incident list and postmortems** | research.md D11 | Answers the spec's open Edge Case. Some might argue for full inclusion everywhere; that would distort MTTR/usage benchmarks with Landfall's own infra noise. |
| 10 | **Ownership = the operator's existing org via `SELFMON_ORG_SLUG`**, not a new dedicated org | research.md D11 | Matches the spec's Assumption. A dedicated org would isolate the noise better but would need its own membership/onboarding and would put the incidents somewhere the operator does not look. |
| 11 | **Gap detection publishes to a *separate* topic `landfall-selfmon-gap-alerts`** | research.md D12.2 | One extra topic ($0) to make the delivery-failure loop structurally impossible rather than merely slow. |
| 12 | **Reconciliation sweep every 15 minutes** via `DescribeAlarmHistory` | research.md D12.3 | Up to 15 minutes of blindness after recovery before a gap is surfaced. Tighter polling costs API calls and adds nothing (the alarms are daily-period). |
| 13 | **Circuit breaker: 3 new incidents per `alarmKey` per 24h** | research.md D9 | An arbitrary number. Too low and a genuinely re-firing alarm gets folded into an old incident; too high and the loop brake is weak. 3 chosen because the allow-listed alarms are daily-period, so >1/day already indicates something unexpected. |
| 14 | **Rejection auditing is aggregated for cheap rejections** (1 entry per IP+reason per minute) | research.md D10 | Slight loss of per-request fidelity in the audit log; prevents an attacker turning FR-009 into a DB-write DoS. |
| 15 | **`prevent_destroy` on the email subscription** | research.md D12.1 | Makes a legitimate future teardown a two-step act. Judged worth it: FR-010 is the requirement most likely to be violated by accident. |
| 16 | **`prod` verification is deferred** | plan Technical Context | `prod` has never been applied (035 README), so this feature's prod path ships written-but-unverified, exactly like the rest of `envs/prod`. |

## Complexity Tracking

> One deviation from Principle III (Built for Scale & Statelessness From Day One).

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| **The reconciliation sweep (`@Cron` every 15m) will run once per replica**, so with N core-api replicas the CloudWatch `DescribeAlarmHistory` calls are duplicated N× and two replicas could concurrently detect the same gap. | US3/FR-011 needs a periodic out-of-band comparison against an authority outside Landfall; there is no push mechanism for "an alarm transitioned while you were down". The duplication is **harmless by construction**: `DescribeAlarmHistory` is read-only and free, and gap recording goes through the same `pg_advisory_xact_lock` + `MessageId`-equivalent dedup as the ingest path, so a concurrent double-detection produces one timeline entry. | A distributed leader-election / scheduler lock (Redis lock, or a `@nestjs/schedule` cluster coordinator) is the "correct" answer and is a real option — rejected for now because it introduces a new failure mode (a stuck lock silently disables self-monitoring's safety net, which is worse than running it twice) to solve a problem whose only symptom is a duplicated free API call. **This deviation is inherited, not invented**: `apps/core-api/src/slo/slo-evaluator.service.ts` (feature 032) already runs `@Cron(EVERY_5_MINUTES)` with the same property. If a scheduler-coordination primitive is ever added for that, this sweep adopts it unchanged. Recorded here rather than left implicit, and `dev` currently runs a single instance so the deviation is inert in the only environment this feature is verified against. |
