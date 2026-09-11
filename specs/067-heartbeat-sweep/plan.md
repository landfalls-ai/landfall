# Implementation Plan: Heartbeat Sweep — Silence Opens an Incident, Recovery Appends

**Branch**: `199-tenant-heartbeats` | **Date**: 2026-09-11 (re-verified; originally drafted 2026-08-09 on stale branch `067-heartbeat-sweep`) | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/067-heartbeat-sweep/spec.md` (GitHub Story #226, part
of Epic #199). Depends on sibling story #224 (`specs/066-tenant-heartbeats/`, planned alongside this
one on the same branch) for the `heartbeats` table and ping endpoint.

## Summary

Story #226 turns sibling story #224's heartbeat registration/ping-recording (a last-seen timestamp
nobody watches) into a live dead-man's-switch. **This plan differs substantially from the
2026-08-09 draft on stale branch `067-heartbeat-sweep`, because two features merged in the interim
generalized exactly the mechanisms that draft planned to build bespoke** (see spec.md's
Clarifications section and research.md R1/R4 for the full re-verification):

1. **Silence detection and recovery reuse the generic trigger-dedup pipeline**
   (`specs/20260904-090804-alert-dedup-recovery`'s `TriggersService.decideForExternalRef`/
   `ingestIdentityBearing`), via a one-line wrapper `ingestHeartbeatSilence` — the same shape as the
   existing `ingestVendorStatus`. This means **zero new timeline event types**: silence opens an
   ordinary `incident.triggered`, a still-silent sweep pass is a true no-op (a stable
   "silent-since" `deliveryId` makes it a replay), and a recovery ping appends the existing
   `trigger.recovered` without ever touching incident status — all for free from a mechanism the
   platform already ships and tests, not two new bespoke marker events plus a hand-written
   episode-lookup query.
2. **The periodic sweep is a `ScheduledJob`**, not a bespoke `@Cron` method. `specs/
   20260906-202137-pluggable-core` made this structurally mandatory (`no-cron-outside-registry.
   spec.ts` fails the build on a bare `@Cron` outside `apps/core-api/src/jobs/`) and centralized
   both `BACKGROUND_ROLES` gating and cross-process locking into `ScheduledJobRegistry` — this
   feature writes zero manual locking code.

What remains genuinely new: a pure `isHeartbeatSilent` decision function, a `NormalizedTrigger`
builder producing the stable `externalRef`/`deliveryId` shape, the `HeartbeatSweepJob` itself
(iterating every tenant's heartbeats via a new SECURITY DEFINER tenant-discovery function, the same
pattern `VendorStatusPollJob` already uses, including that job's own extra `org.slug` read —
research.md R5/S2), an explicit `heartbeat` arm in `apps/core-api/src/triggers/resolve.ts` (M1,
senior design review — see research.md R8: without it, every heartbeat-silence incident is
falsely stamped with CloudWatch provenance), and a tenant-scoped
`GET /o/:slug/heartbeat-sweep/coverage` read (moved to its own top-level path segment, not nested
under sibling story #224's `/heartbeats/:name` route — S1, research.md R6) backed by the same
`KV_STORE`-stamp pattern `SelfMonReconcileService` uses (not `GET /health/jobs`, which cannot
answer for a process that never runs this job — research.md R6).

**Senior design review (2026-09-11) fixes applied to this plan**: M1 (missing `resolve.ts`
heartbeat arm — false CloudWatch provenance), M2 (widening `INTERNAL_TRIGGER_SOURCES` touches
three files, not one, and requires a real category decision — `null`, research.md's M2 correction),
S1 (coverage route collision with sibling story #224 — moved to its own path segment), S2 (the
sweep needs an explicit `org.slug` read, mirroring `VendorStatusPollJob`), S3 (the structural
`no-cron-outside-registry.spec.ts` list is not touched — it already has a pre-existing gap this
feature does not need to fix), S7 (FR-007's "closed-while-still-silent re-triggers immediately" is
now an explicit, documented product decision — spec.md Clarifications), S8 (`rawPayload: {}` on the
builder), S9 (FR-008's wording tightened to match the actually-eliminated-not-merely-bounded
concurrency guarantee) are all incorporated below and in the linked research.md/data-model.md/
contracts sections. S10 (Constitution Check N/A reasoning) is addressed in that section directly.

## Technical Context

**Language/Version**: TypeScript (NestJS), matching `apps/core-api`.
**Primary Dependencies**: `@landfall/observability`'s `ScheduledJob`/`@ScheduledJobProvider()`
(already the mandatory mechanism for every periodic job); `@landfall/kv`'s `KV_STORE`/
`DISTRIBUTED_LOCK` (already provided to every `ScheduledJob` transitively via the registry — this
feature injects `KV_STORE` directly only for its own coverage stamp, mirroring
`SelfMonReconcileService`). No new npm dependency.
**Storage**: PostgreSQL — zero new tables; one new migration
(`0065_heartbeat_sweep_tenant_discovery`) adding one SECURITY DEFINER function (research.md R5)
that reads sibling story #224's `heartbeats` table without changing its shape.
**Testing**: Jest unit tests for `isHeartbeatSilent` and the `NormalizedTrigger` builder as pure
functions; a Testcontainers integration spec (`heartbeat-sweep.integration-spec.ts`) proving the
full lifecycle against the real `TriggersService` (contracts/heartbeat-sweep.md's "Shared invariant
test").
**Target Platform**: Linux server (core-api / background-worker containers — this feature's sweep
runs only where `BACKGROUND_ROLES` includes `sweeps`, today `background-worker`).
**Project Type**: Web service (NestJS monorepo) — backend-only; the read surface (US3) is one JSON
endpoint, no web/UI change.
**Performance Goals**: N/A beyond the existing `ScheduledJob` sweep characteristics — one pass every
5 minutes over every tenant with at least one registered heartbeat, each heartbeat evaluated with a
pure in-memory check plus (only when silent) one call into the existing trigger-ingest pipeline.
**Constraints**: MUST NOT open a second incident for an already-open silence episode (FR-003); MUST
NOT change incident status from the sweep or recovery path (FR-004/Principle V); a failed sweep pass
MUST NOT be recorded as successful (FR-010); recovery MUST be visible without waiting for the next
sweep pass (SC-003); MUST register the sweep as a `ScheduledJob` (no bespoke `@Cron` — enforced by a
structural test, research.md R4).
**Scale/Scope**: One new small library (`libs/heartbeat-sweep` — event-free now, per research.md
R1: just the pure decision function + the trigger builder), one new NestJS module
(`HeartbeatSweepJob` + `HeartbeatSweepController`), one new `TriggersService` method
(`ingestHeartbeatSilence`), one new `INTERNAL_TRIGGER_SOURCES` member (`'heartbeat'`), one new read
endpoint, one new SQL function, zero new Prisma models, zero new timeline event types, zero new npm
dependencies.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design against constitution
v2.2.0 (ratified 2026-07-21, last amended 2026-09-06).*

- **I. Buy/Adopt Over Build**: Reuses `@nestjs/schedule` (transitively, via the `ScheduledJob`
  registry — this feature never imports it directly), the existing `TriggersService` dedup pipeline,
  and the existing `KV_STORE`/`DistributedLock` ports. No new scheduling, locking, dedup, or
  workflow library or bespoke mechanism. PASS — and a stronger PASS than the 2026-08-09 draft, which
  would have hand-rolled an episode-lookup query and a marker-event vocabulary the platform has
  since generalized away.
- **II. Security & Multi-Tenant Isolation First**: The sweep's cross-tenant read is a system-actor
  operation via a SECURITY DEFINER function exposing only `tenant_id` (research.md R5, the identical
  pattern two already-shipped sibling features use); every incident it opens and every event it
  appends is scoped to that heartbeat's own tenant via `withTenant`; the new coverage endpoint is
  session+policy-guarded per-tenant like every other org-scoped read. PASS.
- **III. Built for Scale & Statelessness From Day One**: The sweep is a `ScheduledJob`, safe under N
  replicas by construction — `ScheduledJobRegistry` wraps every fire in a real `DistributedLock`, so
  no in-process bookkeeping decides concurrency (this is now enforced structurally, not just
  documented as an accepted residual risk the way the original draft's plan was). PASS.
- **IV. Event-Sourced Truth & Immutable Auditability**: This feature adds **zero** new timeline
  event types — every fact it records (`incident.triggered`, `trigger.repeated`, `trigger.
  recovered`) already exists on the ordinary event log, appended by the existing, already-audited
  `TriggersService.ingest()` path. The incident opened is an ordinary incident; no parallel state
  store. PASS.
- **V. Human-in-the-Loop**: The sweep and recovery hook are read+append-only with respect to
  incident status — `ingestIdentityBearing`'s `kind === 'recovery'` branch (the one this feature's
  ping-triggered call reaches) never touches `status` (verified directly in
  `triggers.service.ts:537-547`). Closing a silence incident is exclusively a human action through
  the existing incident-closure surface, unchanged by this feature. PASS.
- **VI. Monorepo & Framework Discipline**: Ordinary NestJS service/controller inside `apps/core-api`,
  plus one new small shared lib matching `libs/self-monitoring`'s shape. No new deployable service.
  PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: FR-001–FR-011 and SC-001–SC-005 are each directly
  testable; the integration suite proves the full lifecycle against the REAL `TriggersService` (not
  a mock of it), which is the right level of test for a feature whose main value is a specific
  composition of existing, already-tested mechanisms rather than new logic of its own. PASS.

No violations requiring a Complexity Tracking entry.

### Quality Gates: Integration Definition-of-Done (CLAUDE.md "Engineering foundations," item 3)

**S10 (senior design review)**: this section was silently absent from the original draft rather
than explicitly marked N/A — corrected here. This is a distinct check from Principle VI above (a
constitution principle vs. a separate Quality-Gates checklist item the constitution also binds
plans to), so it is broken out under its own heading rather than folded into Principle VI's PASS
line, per the review's nit.

This feature is, textbook-fashion, the constitution's own integration-reuse mandate in its purest form
— it reuses "the existing multi-source trigger pipeline (`libs/triggers`, `apps/core-api/src/
triggers`...) rather than a bespoke path," more literally than most integrations that came before
it, since it adds a new *internal* trigger source rather than a new third-party webhook provider.
Assessed against the DoD's four items:

1. **Docs-site setup guide** — N/A, with reasoning: a heartbeat is a Landfall-native primitive an
   org admin configures inside Landfall itself (sibling story #224's CRUD), not a third-party
   system a customer "connects." There is no external product, credential, or connection flow to
   document a setup guide for. (Story #224's OWN docs obligation — telling a customer the ping
   URL/auth-header shape they need to configure on THEIR side — is a genuinely required FR on that
   sibling spec, addressed there under S10's other half; this feature, the sweep, has nothing
   further to document.)
2. **Dynamic agent discovery (`get_signal_catalog`/`query_signals`)** — N/A, with reasoning: this
   item is about a *read/query* surface for external telemetry (an integration's own signals) that
   the investigator agent should reach generically. A heartbeat's silence is not a query-able
   telemetry stream — it already opens an ordinary incident through the standard trigger pipeline,
   which is itself already agent-visible via the incident/timeline surfaces every other trigger
   source uses. There is no separate "signal catalog" entry a heartbeat could sensibly register.
3. **Incident-triggering from its own signal** — the item this feature actually delivers in full:
   FR-001–FR-011, `ingestHeartbeatSilence` via the shared trigger pipeline. PASS, not N/A.
4. **Docs site "Integrations Architecture" page** — N/A, with reasoning: that page documents
   third-party integration architecture (telemetry sources, comms/paging providers, auth
   providers); a heartbeat is not a third-party integration, it is a native platform primitive, so
   there is no parallel architecture description being forked by omitting it here.

## Project Structure

### Documentation (this feature)

```text
specs/067-heartbeat-sweep/
├── plan.md              # This file
├── research.md          # Phase 0 output (re-verified 2026-09-11)
├── data-model.md         # Phase 1 output (re-verified 2026-09-11)
├── quickstart.md        # Phase 1 output (re-verified 2026-09-11)
├── contracts/
│   └── heartbeat-sweep.md    # (re-verified 2026-09-11)
└── tasks.md             # Phase 2 output (/speckit-tasks — not produced by this plan)
```

### Source Code (repository root)

```text
libs/persistence/prisma/
└── migrations/0065_heartbeat_sweep_tenant_discovery/  # NEW: SECURITY DEFINER function only (research.md R5)

libs/heartbeat-sweep/                              # NEW small shared lib (mirrors libs/self-monitoring's shape)
├── src/
│   ├── decision.ts                                 # isHeartbeatSilent() — pure (research.md R1a)
│   ├── trigger-builder.ts                          # NormalizedTrigger/externalRef builder (research.md R2/R3)
│   └── index.ts

apps/core-api/src/heartbeat-sweep/                  # NEW module
├── heartbeat-sweep.module.ts
├── heartbeat-sweep.job.ts                          # HeartbeatSweepJob implements ScheduledJob
├── heartbeat-sweep.controller.ts                    # GET /o/:slug/heartbeat-sweep/coverage (S1: own path segment)

apps/core-api/src/triggers/
├── triggers.service.ts                             # MODIFY: add ingestHeartbeatSilence() (research.md R1/R3)
└── resolve.ts                                       # MODIFY (M1): add explicit `heartbeat` arm — without
                                                      # it every heartbeat-silence incident is falsely
                                                      # stamped with CloudWatch provenance (research.md R8)

apps/core-api/src/triggers/resolve.spec.ts          # MODIFY: unit coverage for the new `heartbeat` arm,
                                                      # including the "never falls through to cloudwatch"
                                                      # regression (M1)

libs/contracts/src/
└── trigger-sources.ts                              # MODIFY: INTERNAL_TRIGGER_SOURCES += 'heartbeat' (research.md R7)

libs/contracts/test/
├── trigger-events.spec.ts                          # MODIFY (M2): hardcoded INTERNAL_TRIGGER_SOURCES array += 'heartbeat'
└── incident-category.spec.ts                       # MODIFY (M2): EXPECTED['heartbeat'] = null

apps/core-api/src/heartbeats/                       # sibling story #224's module
└── heartbeats.service.ts                           # MODIFY (once #224 lands): recordPing() calls
                                                      # TriggersService.ingestHeartbeatSilence(..., 'recovery')
                                                      # unconditionally, as its last step (research.md R3)

apps/core-api/test/integration/
└── heartbeat-sweep.integration-spec.ts              # NEW
```

**S3 note**: `apps/core-api/src/jobs/no-cron-outside-registry.spec.ts` is deliberately NOT in this
list — research.md R4's S3 correction found its hardcoded job list already stale (missing the
shipped `VendorStatusPollJob`), so adding `HeartbeatSweepJob` there is left as a follow-up cleanup
covering both gaps together, not this feature's own task.

**Structure Decision**: Single project (NestJS monorepo). A new small `libs/heartbeat-sweep` (pure
logic only — no event vocabulary, per research.md R1) plus a new `apps/core-api/src/heartbeat-sweep/`
module contributing one `ScheduledJob` and one controller. The cross-cutting edits
(`triggers.service.ts`, `trigger-sources.ts`, sibling story #224's `heartbeats.service.ts`) are each
small, additive, and mirror an already-shipped precedent (`ingestVendorStatus`,
`INTERNAL_TRIGGER_SOURCES` gaining `vendor-status`) rather than introducing a new pattern. No new
deployable app, no new npm dependency, no new Prisma model.

**Cross-branch note**: both sibling stories (#224 and #226) are planned together here, on the same
branch (`199-tenant-heartbeats`), rather than the original two-branch split — see the epic-level
reconciliation report for why. This plan no longer needs the original draft's per-task
`[BLOCKED: #224]` bookkeeping for that reason; ordinary intra-branch task sequencing (produced by
`/speckit-tasks`) covers it.

## Complexity Tracking

None.
