# Tasks: Heartbeat Sweep — Silence Opens an Incident, Recovery Appends

**Input**: Design documents from `/specs/067-heartbeat-sweep/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/heartbeat-sweep.md,
quickstart.md. Depends on sibling story #224 (`specs/066-tenant-heartbeats/`) — the `heartbeats`
table (migration `0064`) and `HeartbeatsService.recordPing` must exist first.

**Tests**: Requested — plan.md's Testing section names unit tests for pure functions plus a
Testcontainers integration suite against the real `TriggersService`.

**Organization**: Grouped by user story (US1 silence→incident, US2 recovery, US3 coverage
reporting). Foundational tasks (SQL function, resolve.ts arm, INTERNAL_TRIGGER_SOURCES widening)
block all three.

## Format: `[ID] [P?] [Story] Description`

## Path Conventions

Single project (NestJS monorepo) — `libs/heartbeat-sweep/`, `apps/core-api/src/heartbeat-sweep/`,
`apps/core-api/src/triggers/`, `libs/contracts/`.

---

## Phase 1: Setup

- [x] T001 Confirm sibling story #224 has landed on this branch (its `heartbeats` table/migration `0064` and `HeartbeatsService.recordPing` exist) before starting — `git log --oneline -- specs/066-tenant-heartbeats libs/persistence/prisma/migrations/0064_heartbeats`.
- [x] T002 Confirm migration number `0065_heartbeat_sweep_tenant_discovery` is still free: `/bin/ls libs/persistence/prisma/migrations | sort | tail -5`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The cross-tenant discovery function, the widened trigger-source vocabulary (M2), and
the M1 `resolve.ts` fix — every user story needs these.

- [x] T003 Write `libs/persistence/prisma/migrations/0065_heartbeat_sweep_tenant_discovery/migration.sql` — `CREATE OR REPLACE FUNCTION "landfall_list_heartbeat_tenant_ids"()` (SECURITY DEFINER, `SELECT DISTINCT tenant_id FROM heartbeats`), `GRANT EXECUTE ... TO "landfall_app"`, and a `COMMENT ON FUNCTION` line matching `0061_vendor_status_watch`'s convention (research.md R5/S1 nit).
- [x] T004 [M2] Add `'heartbeat'` to `INTERNAL_TRIGGER_SOURCES` in `libs/contracts/src/trigger-sources.ts`, with a doc-comment sentence mirroring the existing `vendor-status` reasoning (research.md R7).
- [x] T005 [M2] Update `libs/contracts/test/trigger-events.spec.ts`'s hardcoded `expect([...INTERNAL_TRIGGER_SOURCES]).toEqual([...])` array to include `'heartbeat'` as a fourth member.
- [x] T006 [M2] Update `libs/contracts/test/incident-category.spec.ts`'s `EXPECTED` map to add `'heartbeat': null`, with a comment explaining the decision (research.md's M2 correction — no reliable security/infra/app signal, same posture as `vendor-status`). Do NOT add a line to `TRIGGER_SOURCE_CATEGORY_MAP` itself (absence already means `null`).
- [x] T007 [M1] Add an explicit `heartbeat` arm to `apps/core-api/src/triggers/resolve.ts`, mirroring the `vendor-status` arm: entity `{ kind: 'heartbeat', id: trigger.entityHints[0] ?? '' }` resolved directly (not via `resolveEntityFromHints`), `proposedSeverity: 'sev3'`, `severityBasis: "heartbeat silence (dead-man's-switch, no independent severity signal)"` (research.md R8).
- [x] T008 [P] [M1] Add unit tests to `apps/core-api/src/triggers/resolve.spec.ts` for the new `heartbeat` arm — including an explicit regression assertion that `severityBasis` never contains the substring `cloudwatch` for a `source: 'heartbeat'` trigger.
- [x] T009 [P] Create `libs/heartbeat-sweep/src/decision.ts` with `isHeartbeatSilent(lastSeenAt, registeredAt, expectedIntervalSeconds, graceSeconds, now): boolean` — pure function per research.md R1a (silent from `registeredAt + interval + grace` when never pinged, else from `lastSeenAt + interval + grace`).
- [x] T010 [P] Unit tests for `isHeartbeatSilent` in `libs/heartbeat-sweep/test/decision.spec.ts` — exhaustive: never pinged + past deadline, never pinged + within deadline, pinged + past deadline, pinged + within deadline, exact boundary.
- [x] T011 [P] Create `libs/heartbeat-sweep/src/trigger-builder.ts` with `buildHeartbeatSilenceTrigger(heartbeat, now, kind)` — `NormalizedTrigger` per data-model.md: `source: 'heartbeat'`, `title`, `occurredAt`, `entityHints: [heartbeatId]`, `severityHints: {}`, `rawSummary`, `rawPayload: {}` (S8), `externalRef: { system: 'heartbeat', id, deliveryId }` (stable "silent-since" anchor for `kind: 'trigger'`, per-ping-timestamp anchor for `kind: 'recovery'` — research.md R2/R3), `deliveryIdSource: 'provider'`, `kind`.
- [x] T012 [P] Unit tests for the trigger builder in `libs/heartbeat-sweep/test/trigger-builder.spec.ts` — same anchor twice while still silent produces the byte-identical `deliveryId` (R2); a recovery call always produces a fresh `deliveryId`; `rawPayload` is always `{}`.
- [x] T013 Create `libs/heartbeat-sweep/src/index.ts` re-exporting `isHeartbeatSilent`/`buildHeartbeatSilenceTrigger`, and a minimal `project.json`/`tsconfig` for the new lib mirroring `libs/self-monitoring`'s shape.
- [x] T014 Add `TriggersService.ingestHeartbeatSilence(normalized, org, humanInitiated)` to `apps/core-api/src/triggers/triggers.service.ts` — one-line wrapper delegating to the existing private `ingestIdentityBearing(normalized, org, 'internal', undefined, !humanInitiated)`, byte-for-byte mirroring `ingestVendorStatus`'s shape (research.md R1/R3).
- [x] T015 [P] Unit test for `ingestHeartbeatSilence` in `apps/core-api/src/triggers/triggers.service.heartbeat.spec.ts` (or extend an existing spec file) asserting it delegates with `ingestPath: 'internal'` and `suppressible: !humanInitiated`, mirroring `triggers.service.vendor-status.spec.ts`'s own assertions for `ingestVendorStatus`.

**Checkpoint**: The generic pipeline is wired and provenance is correct; all three user stories can now proceed.

---

## Phase 3: User Story 1 - A silent heartbeat opens a real incident (Priority: P1) 🎯 MVP

**Goal**: A periodic sweep detects silence and opens exactly one incident per continuous episode, with correct provenance.

**Independent Test**: Register a heartbeat with a short interval/grace, let it go silent, fire the sweep, verify exactly one incident opens attributed to that heartbeat.

### Tests for User Story 1

- [x] T016 [P] [US1] Unit tests for `HeartbeatSweepJob`'s per-tenant orchestration (mocked Prisma/TriggersService) in `apps/core-api/src/heartbeat-sweep/heartbeat-sweep.job.spec.ts` — silent heartbeat triggers exactly one `ingestHeartbeatSilence('trigger', ...)` call; not-silent heartbeat triggers no call at all; a pass that throws partway through does not write the `lastSweepAt` KV stamp (FR-010).
- [x] T017 [US1] Integration test in `apps/core-api/test/integration/heartbeat-sweep.integration-spec.ts` (contracts/heartbeat-sweep.md's Shared Invariant Test, scenarios 1-2, 4-6): heartbeat silent past interval+grace → sweep → exactly one incident with `externalRef: {system:'heartbeat', id: heartbeatId}` AND `severity.proposed.basis` containing `heartbeat` and never `cloudwatch` (M1 regression); sweep runs again while still silent (same anchor) → true no-op, zero new timeline entries; heartbeat goes silent again within the same still-open incident (new anchor, still open) → `trigger.repeated`, not a second incident; cross-tenant isolation — two tenants' simultaneously-silent heartbeats produce two incidents, each visible only in its own tenant.

### Implementation for User Story 1

- [x] T018 [US1] Implement `HeartbeatSweepJob` in `apps/core-api/src/heartbeat-sweep/heartbeat-sweep.job.ts` — `@ScheduledJobProvider()`, `implements ScheduledJob`, `name: 'heartbeat-sweep'`, `cron: '*/5 * * * *'`, `ownedBy: 'sweeps' as const`; `run()`: (1) `landfall_list_heartbeat_tenant_ids()` via raw query, tolerant try/catch for a `db push` schema (research.md R5); (2) per tenant, `withTenant` read of `org.slug` (research.md S2) + `heartbeat.findMany`; (3) per heartbeat, `isHeartbeatSilent` → if silent, build the trigger and call `this.triggers.ingestHeartbeatSilence(normalized, triggerOrg, false)`; (4) on full success, write the `lastSweepAt` KV stamp; a throw partway through skips the stamp write (FR-010).
- [x] T019 [US1] Create `apps/core-api/src/heartbeat-sweep/heartbeat-sweep.module.ts` registering `HeartbeatSweepJob`, imported into `apps/core-api/src/app.module.ts`.

**Checkpoint**: A silent heartbeat reliably opens exactly one incident per continuous episode, with correct provenance.

---

## Phase 4: User Story 2 - A resumed ping records recovery without closing the incident (Priority: P1)

**Goal**: A ping while an incident is open appends `trigger.recovered` without touching status; a ping with no open episode is a no-op.

**Independent Test**: With an open silence incident, ping the heartbeat and verify a `trigger.recovered` timeline entry appears immediately, status unchanged.

### Tests for User Story 2

- [x] T020 [US2] Integration test (extends `heartbeat-sweep.integration-spec.ts`, T017, Shared Invariant Test scenario 3): a ping lands on an open silence incident → `trigger.recovered` appended, incident status unchanged, with no measurable delay (SC-003 — asserted synchronously within the ping's own request, not via a sweep tick); a ping with NO open episode → no recovery entry created (FR-006).

### Implementation for User Story 2

- [x] T021 [US2] Modify sibling story #224's `apps/core-api/src/heartbeats/heartbeats.service.ts` `recordPing()` — after the `UPDATE` succeeds, call `TriggersService.ingestHeartbeatSilence(normalized, org, false)` unconditionally with `kind: 'recovery'` and a fresh per-ping `deliveryId` (research.md R3) — no pre-check for an open episode needed (the pipeline's own decision logic already no-ops per FR-006).
- [x] T022 [US2] Inject `TriggersService` into `HeartbeatsModule`/`HeartbeatsService`'s constructor (cross-module import from `apps/core-api/src/triggers/`), verifying no circular-module-import error at boot.

**Checkpoint**: Recovery is visible on the incident timeline immediately on ping, status untouched.

---

## Phase 5: User Story 3 - Sweep coverage is honestly reported (Priority: P2)

**Goal**: A tenant-scoped read distinguishes "sweep healthy, nothing silent" from "sweep hasn't run."

**Independent Test**: Read coverage after a normal sweep pass (recent `lastSweepAt`, not stale) and again after simulating a stopped sweep (stale/unknown).

### Tests for User Story 3

- [x] T023 [US3] Integration test (extends `heartbeat-sweep.integration-spec.ts`, T017, Shared Invariant Test scenario 7): `GET /o/:slug/heartbeat-sweep/coverage` reports `sweepStale: false` and a recent `lastSweepAt` after a real sweep pass; reports `sweepStale: true` (or `lastSweepAt: null`) when the KV stamp is missing or older than `2 * sweepIntervalMs`; also assert `GET /o/:slug/heartbeats/coverage` (the OLD, wrong path) does NOT resolve to this endpoint — proves the S1 route-collision fix.

### Implementation for User Story 3

- [x] T024 [US3] Implement `HeartbeatSweepController` in `apps/core-api/src/heartbeat-sweep/heartbeat-sweep.controller.ts` — `GET o/:slug/heartbeat-sweep/coverage` (own top-level path segment, research.md S1/R6), `SessionAuthGuard` + `PoliciesGuard` + `@RequirePermission('member', ...)`; reads `lastSweepAt`/`sweepStale` from the shared `KV_STORE` stamp (`heartbeat-sweep:lastSweepAt`, global key — the sweep itself is cross-tenant in one pass, unlike `SelfMonReconcileService`'s per-org key) and `openSilenceIncidents` via a tenant-scoped SQL read under the caller's own RLS session.
- [x] T025 [US3] Add the `lastSweepAt`/`sweepStale` KV read/write helpers to `HeartbeatSweepJob` (or a small shared `heartbeat-sweep-coverage.ts` helper both the job and controller import), mirroring `SelfMonReconcileService`'s `readStamp()`/`writeStamp()` pattern (research.md R6).
- [x] T026 [US3] Wire `HeartbeatSweepController` into `heartbeat-sweep.module.ts` (T019).

**Checkpoint**: All three user stories independently functional.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [x] T027 [P] Run `pnpm nx run core-api:test -- heartbeat-sweep` and `pnpm nx run heartbeat-sweep:test` (or equivalent lib test target) and confirm green.
- [x] T028 Run `pnpm nx run core-api:test:integration -- heartbeat-sweep` against real Postgres + Redis and confirm all 8 Shared Invariant Test scenarios (contracts/heartbeat-sweep.md, including the M1 regression and S1 route-collision assertions) pass.
- [x] T029 Run `triggers.service.dedup.spec.ts` and `triggers.service.vendor-status.spec.ts` individually and confirm zero diff was needed (plan.md's stated invariant).
- [x] T030 Run `apps/core-api/src/jobs/no-cron-outside-registry.spec.ts` and confirm it stays green WITHOUT adding `HeartbeatSweepJob` to its hardcoded list (research.md S3 — a deliberate non-change, not an oversight).
- [x] T031 Walk through quickstart.md's "What done looks like" checklist item by item and check each box.

---

## Dependencies & Execution Order

- **Setup (Phase 1)** → **Foundational (Phase 2)**: blocks all three user stories. T004-T008 (M1/M2) and T009-T015 (pure lib + `ingestHeartbeatSilence`) can run in parallel with each other but all must land before Phase 3.
- **US1 (Phase 3)**: depends on Foundational only.
- **US2 (Phase 4)**: depends on Foundational AND on sibling story #224's `recordPing` existing (T021 modifies it) — independently testable once US1's sweep exists (needs an open incident to recover from).
- **US3 (Phase 5)**: depends on Foundational and on US1's `HeartbeatSweepJob` existing (T025 shares its KV stamp) — otherwise independent of US2.
- **Polish (Phase 6)**: after all three stories.

## Parallel Example: Foundational Phase

```bash
Task: "Add 'heartbeat' to INTERNAL_TRIGGER_SOURCES in libs/contracts/src/trigger-sources.ts"
Task: "Add explicit heartbeat arm to apps/core-api/src/triggers/resolve.ts"
Task: "Create libs/heartbeat-sweep/src/decision.ts with isHeartbeatSilent()"
Task: "Create libs/heartbeat-sweep/src/trigger-builder.ts"
```

## Implementation Strategy

**MVP** = Phase 1 + 2 + 3 (US1 — silence opens an incident, with correct M1 provenance). **Full
story** adds Phase 4 (US2 — recovery) and Phase 5 (US3 — coverage reporting, P2, can ship after
US1/US2 if needed).
