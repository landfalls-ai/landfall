# Tasks: Heartbeat Sweep — Silence Opens an Incident, Recovery Appends

**Input**: Design documents from `/specs/067-heartbeat-sweep/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/heartbeat-sweep.md, quickstart.md

**Cross-branch dependency**: Sibling story #224 (`specs/066-tenant-heartbeats/`, branch
`066-tenant-heartbeats`) is NOT yet merged to `dev`. It owns the `heartbeats` Prisma model/table
and the ping controller/service. Every task below that reads/writes that table or edits
`heartbeats.service.ts` is marked **[BLOCKED: #224]** and cannot be completed until that branch
merges. All other tasks (this feature's own `libs/heartbeat-sweep` lib and
`apps/core-api/src/heartbeat-sweep/` module) are unblocked today.

**Tests**: Included — this codebase's established convention (every sibling feature in this repo)
is a pure-logic unit-test layer plus a Testcontainers integration spec proving the full lifecycle.

**Organization**: Tasks are grouped by user story (spec.md) to enable independent implementation
and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1/US2/US3)
- **[BLOCKED: #224]**: Cannot be completed until sibling story #224 merges to `dev`

## Path Conventions

Single project (NestJS monorepo) — `libs/heartbeat-sweep/`, `apps/core-api/src/heartbeat-sweep/`,
`apps/core-api/test/integration/`, per plan.md's Project Structure.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Scaffold the new lib and module.

- [ ] T001 Create `libs/heartbeat-sweep/` package scaffold (`project.json`, `tsconfig.json`,
      `src/index.ts`) mirroring `libs/self-monitoring/`'s existing structure exactly.
- [ ] T002 [P] Create `apps/core-api/src/heartbeat-sweep/` directory with an empty
      `heartbeat-sweep.module.ts` (NestJS `@Module({})` placeholder, filled in by T009).
- [ ] T003 [P] Add `HeartbeatSweepModule` to `apps/core-api/src/app.module.ts`'s imports list.

**Checkpoint**: Package/module scaffolding compiles with no logic yet.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The event vocabulary and pure decision logic every user story depends on.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T004 [P] Define `HEARTBEAT_SWEEP_EVENT_TYPES` (`MARKED: 'heartbeat.silence.marked'`,
      `RECOVERED: 'heartbeat.silence.recovered'`) and the two payload interfaces
      (`HeartbeatSilenceMarkedPayload`, `HeartbeatSilenceRecoveredPayload`) per data-model.md, in
      `libs/heartbeat-sweep/src/events.ts` — mirror `libs/self-monitoring/src/events.ts`'s style
      and doc-comment density exactly.
- [ ] T005 [P] Unit test the two payload shapes are exported with the exact field names in
      data-model.md, in `libs/heartbeat-sweep/src/events.spec.ts`.
- [ ] T006 [US-shared] Implement the pure sweep decision function `decideSweepAction(input)` in
      `libs/heartbeat-sweep/src/decision.ts`, taking `{ isSilent: boolean; hasOpenEpisode:
      boolean }` and returning one of `'open' | 'noop' | 'recover' | 'no-episode-noop'` per
      data-model.md's decision table — no I/O, no NestJS, no Postgres (depends on T004).
- [ ] T007 [P] Unit test `decideSweepAction` exhaustively against all four rows of data-model.md's
      decision table, in `libs/heartbeat-sweep/src/decision.spec.ts` (depends on T006).
- [ ] T008 [P] Implement the pure silence-check helper `isHeartbeatSilent(lastSeenAt: Date | null,
      registeredAt: Date, expectedIntervalSeconds: number, graceSeconds: number, now: Date):
      boolean` in `libs/heartbeat-sweep/src/decision.ts` (spec.md Edge Cases: a never-pinged
      heartbeat is silent from its computed registration-based deadline, not given unbounded
      grace) — depends on T006, same file.
- [ ] T009 [US-shared] Scaffold `HeartbeatSweepService` (constructor-injects `PrismaService`,
      `IncidentsService`, `AppConfigService`) and wire it into
      `apps/core-api/src/heartbeat-sweep/heartbeat-sweep.module.ts` — no business logic yet
      (depends on T002, T006).

**Checkpoint**: Foundation ready — event vocabulary and pure decision logic are implemented and
unit-tested; user story implementation can now begin.

---

## Phase 3: User Story 1 - A silent heartbeat opens a real incident (Priority: P1) 🎯 MVP

**Goal**: The sweep detects a silent heartbeat and opens exactly one incident per continuous
silence episode.

**Independent Test**: Register a heartbeat with a short interval/grace (via #224), let it go
silent, run one sweep pass, and verify exactly one incident is opened and attributed to it; run
the sweep again and verify no second incident appears.

### Tests for User Story 1

- [ ] T010 [P] [US1] Integration test: a silent heartbeat produces exactly one incident with a
      `heartbeat.silence.marked` event on seq 2, title/summary identifying the heartbeat and
      silence duration (spec.md Acceptance Scenario 1), in
      `apps/core-api/test/integration/heartbeat-sweep.integration-spec.ts` **[BLOCKED: #224]**
      (needs a real registered heartbeat via #224's endpoint).
- [ ] T011 [P] [US1] Integration test: a second sweep pass over an already-open episode opens no
      second incident (Acceptance Scenario 2), same file **[BLOCKED: #224]**.
- [ ] T012 [P] [US1] Integration test: after a human closes the incident, a later silence of the
      same heartbeat opens a genuinely new incident (Acceptance Scenario 3), same file
      **[BLOCKED: #224]**.
- [ ] T013 [P] [US1] Integration test: two different tenants' simultaneously-silent heartbeats
      each get their own incident, visible only in their own organization (Acceptance Scenario
      4), same file **[BLOCKED: #224]**.
- [ ] T013a [P] [US1] Unit test: a sweep pass that throws partway through (simulate a Postgres
      error mid-iteration) does not update `lastSweepAt` — the next call to `getLastSweepAt()`
      still reflects the last successful pass, not the failed one (FR-010), in
      `apps/core-api/src/heartbeat-sweep/heartbeat-sweep.service.spec.ts` (a new unit-test file;
      does not need #224 — exercised against a mocked Prisma client that throws).

### Implementation for User Story 1

- [ ] T014 [US1] Implement `lookupOpenEpisode(tx, heartbeatId): Promise<{openIncidentId: string |
      null}>` in `apps/core-api/src/heartbeat-sweep/heartbeat-sweep.service.ts` — the
      `heartbeat.silence.marked`-keyed query from data-model.md's "Episode lookup" section,
      reusing feature 040's `CLOSED_STATUSES` constant (import from
      `apps/core-api/src/selfmon/selfmon.service.ts` or hoist it to a shared location if importing
      across feature directories is awkward — confirm at implementation time) (depends on T009).
- [ ] T015 [US1] Implement `openSilenceIncident(org, heartbeat)` in `heartbeat-sweep.service.ts`:
      `IncidentsService.create()` → `incident.triggered` (seq 0, title identifies the heartbeat
      and silence duration per FR-002) → `severity.proposed` (seq 1) → `heartbeat.silence.marked`
      (seq 2, payload per data-model.md) — mirrors `SelfMonService.createIncident()`
      (`apps/core-api/src/selfmon/selfmon.service.ts:322-368`) structurally (depends on T004,
      T014).
- [ ] T016 [US1] Implement `HeartbeatSweepService.sweep()` with `@Cron(CronExpression
      .EVERY_5_MINUTES)` (research.md R6): **[BLOCKED: #224]** for the "read every registered
      heartbeat across all tenants" query (needs #224's `heartbeats` table) — query all
      heartbeats, compute `isHeartbeatSilent()` (T008) per row, look up its open episode (T014),
      and call `decideSweepAction()` (T006) to route to `openSilenceIncident()` (T015) or no-op;
      wrap the whole pass in try/catch so a mid-pass failure does not update `lastSweepAt` (FR-010)
      (depends on T006, T008, T014, T015).
- [ ] T017 [US1] Add an in-process `lastSweepAt: Date | null` field to `HeartbeatSweepService`,
      reset-to-null semantics on replica restart (research.md R6, mirrors
      `SelfMonReconcileService.lastSweepAt`), updated only on a fully successful pass, in
      `heartbeat-sweep.service.ts` (depends on T016).

**Checkpoint**: User Story 1 is independently functional once #224 merges — a silent heartbeat
reliably opens exactly one incident per episode.

---

## Phase 4: User Story 2 - A resumed ping records recovery without closing the incident (Priority: P1)

**Goal**: A ping arriving for a heartbeat with an open silence incident appends a recovery entry
immediately, without ever touching incident status.

**Independent Test**: With an open silence incident (from US1), send a ping for that heartbeat and
verify a `heartbeat.silence.recovered` entry appears on the incident's timeline immediately, and
the incident's status is unchanged.

### Tests for User Story 2

- [ ] T018 [P] [US2] Integration test: a ping for a heartbeat with an open silence incident
      appends `heartbeat.silence.recovered` and leaves `status` unchanged (Acceptance Scenario 1),
      in `apps/core-api/test/integration/heartbeat-sweep.integration-spec.ts` **[BLOCKED: #224]**
      (needs #224's real ping endpoint).
- [ ] T019 [P] [US2] Integration test: a ping for a heartbeat with NO open silence incident
      creates no recovery entry (Acceptance Scenario 3 / FR-006), same file **[BLOCKED: #224]**.
- [ ] T020 [P] [US2] Integration test: recovery is visible on the same request/response cycle as
      the ping — no dependency on the next sweep pass (SC-003), same file **[BLOCKED: #224]**.
- [ ] T021 [P] [US2] Unit test the sweep-side recovery safety net: given a heartbeat with an open
      episode and a `last_seen_at` inside the window, `decideSweepAction()` returns `'recover'`
      exactly once and not again on a subsequent pass with no new silence in between (research.md
      R6), in `libs/heartbeat-sweep/src/decision.spec.ts` (depends on T006/T007 — extends T007's
      existing table coverage, not a new file).
- [ ] T021a [P] [US2] Integration test: a heartbeat flaps through silent → recovered (via ping) →
      silent again, multiple times, all before a human closes the incident — verify throughout
      that exactly one incident exists for the whole flap sequence and each recovery/re-silence is
      reflected on that same incident's timeline (SC-002, spec.md Edge Cases), in
      `apps/core-api/test/integration/heartbeat-sweep.integration-spec.ts` **[BLOCKED: #224]**.

### Implementation for User Story 2

- [ ] T022 [US2] Implement `appendRecovery(org, incidentId, heartbeatId, detectedBy: 'ping' |
      'sweep')` in `heartbeat-sweep.service.ts` — appends `heartbeat.silence.recovered` (payload
      per data-model.md) and explicitly does NOT append or touch `status.changed` (FR-004/FR-005,
      mirrors `SelfMonService.appendRecover()`'s restraint) (depends on T004, T014).
- [ ] T023 [US2] Implement `HeartbeatSweepService.onPing(tenantId: string, heartbeatId: string):
      Promise<void>` — looks up the open episode (T014) and calls `appendRecovery(..., 'ping')` if
      one exists, no-ops otherwise (FR-006); logs and swallows any internal error rather than
      throwing, per contracts/heartbeat-sweep.md's "Integration point" note (a ping's own success
      must not depend on this hook) (depends on T014, T022).
- [ ] T024 **[BLOCKED: #224]** [US2] Wire `HeartbeatsService.recordPing()` (sibling story #224's
      `apps/core-api/src/heartbeats/heartbeats.service.ts`) to call
      `HeartbeatSweepService.onPing(tenantId, heartbeat.id)` as the last step after its own
      `last_seen_at` update transaction commits — requires importing `HeartbeatSweepModule` into
      `HeartbeatsModule` (depends on T023, and on #224 merging).
- [ ] T025 [US2] Extend `HeartbeatSweepService.sweep()` (T016) with the safety-net branch: when
      `decideSweepAction()` returns `'recover'` for a heartbeat with an open episode that is no
      longer silent, call `appendRecovery(..., 'sweep')`, guarded so it only fires once per
      recovery (not on every subsequent healthy sweep pass) — track "already recovered since last
      silence" via a lookup on whether a `heartbeat.silence.recovered` newer than the current
      episode's `heartbeat.silence.marked` already exists (depends on T016, T022).

**Checkpoint**: User Stories 1 AND 2 both work independently once #224 merges — silence opens one
incident per episode, and recovery is visible immediately via the ping path with the sweep as a
safety net.

---

## Phase 5: User Story 3 - Sweep coverage is honestly reported (Priority: P2)

**Goal**: An authenticated tenant member can always tell "sweep healthy, nothing silent" apart
from "sweep hasn't run."

**Independent Test**: Read coverage after a normal sweep run (recent `lastSweepAt`, not stale) and
again after simulating a stopped sweep (`lastSweepAt` null or older than 2x the interval), and
verify the two states are distinguishable in the response.

### Tests for User Story 3

- [ ] T026 [P] [US3] Integration test: `GET /o/:slug/heartbeats/coverage` returns
      `sweepStale: false` and a recent `lastSweepAt` after the sweep has run (Acceptance Scenario
      1), in `apps/core-api/test/integration/heartbeat-sweep.integration-spec.ts` (does not need
      #224 — can run against `HeartbeatSweepService` directly with `sweep()` invoked manually in
      the test, per quickstart.md's note that this feature's own module is testable standalone).
- [ ] T027 [P] [US3] Integration test: with `lastSweepAt` simulated as null / stale, the coverage
      endpoint reports `sweepStale: true` (Acceptance Scenario 2, SC-005), same file.
- [ ] T028 [P] [US3] Integration test: a session/policy-guard check — a non-member of the tenant
      is rejected from `GET /o/:slug/heartbeats/coverage` exactly like every other member-gated
      route, same file.

### Implementation for User Story 3

- [ ] T029 [US3] Implement `HeartbeatSweepService.isSweepStale(now?: Date): boolean` and
      `getLastSweepAt(): Date | null`, mirroring `SelfMonReconcileService`'s exact formula
      (`lastSweepAt === null || now - lastSweepAt > 2 * SWEEP_INTERVAL_MS`) in
      `heartbeat-sweep.service.ts` (depends on T017).
- [ ] T030 [US3] Implement `openSilenceIncidents(tenantId): Promise<number>` — counts this
      tenant's heartbeats currently in an open episode, reusing the T014 lookup query pattern
      aggregated per tenant, in `heartbeat-sweep.service.ts` **[BLOCKED: #224]** (needs the real
      `heartbeats` table to enumerate which heartbeats belong to the tenant; the episode-count
      query itself is timeline-only, so only the "which heartbeats belong to this tenant" join is
      blocked — confirm at implementation time whether a heartbeat-agnostic count over
      `heartbeat.silence.marked` events scoped by tenant already suffices without touching the
      `heartbeats` table at all, which would unblock this task).
- [ ] T031 [US3] Implement `GET /o/:slug/heartbeats/coverage` in a new
      `apps/core-api/src/heartbeat-sweep/heartbeat-sweep.controller.ts`, guarded by
      `SessionAuthGuard, PoliciesGuard` + `@RequirePermission('member', { objectType:
      'organization', param: 'slug' })` (contracts/heartbeat-sweep.md), returning the JSON shape
      from that contract (depends on T029, T030).
- [ ] T032 [US3] Register `HeartbeatSweepController` in `heartbeat-sweep.module.ts` (depends on
      T031).

**Checkpoint**: All three user stories are independently functional and the coverage endpoint
never presents a false-healthy reading.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Validation and documentation.

- [ ] T033 [P] Run quickstart.md's full manual walkthrough end-to-end once #224 has merged and
      both branches are rebased together, recording any deviation found back into quickstart.md.
- [ ] T034 [P] Add a doc comment block at the top of
      `apps/core-api/src/heartbeat-sweep/heartbeat-sweep.service.ts` summarizing the
      episode/recovery model and explicitly citing feature 040's `SelfMonService`/
      `SelfMonReconcileService` as the pattern being mirrored, matching this codebase's existing
      convention of a file-header rationale comment (see `selfmon-reconcile.service.ts`'s own
      header).
- [ ] T035 Verify SC-001–SC-005 each have a passing test asserting them by name/comment reference,
      cross-checked against T010–T031.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — can start immediately.
- **Foundational (Phase 2)**: Depends on Setup — BLOCKS all user stories. Fully unblocked today
  (no dependency on #224).
- **User Story 1 (Phase 3)**: Depends on Foundational. Tests and the "read all heartbeats" part of
  `sweep()` (T016) are `[BLOCKED: #224]`; the episode-lookup and incident-opening logic (T014,
  T015) can be implemented and unit-tested against fixtures today.
- **User Story 2 (Phase 4)**: Depends on Foundational + US1's `lookupOpenEpisode` (T014). The
  reactive hook's own implementation (T022, T023) is unblocked; wiring it into #224's
  `recordPing()` (T024) is blocked until #224 merges.
- **User Story 3 (Phase 5)**: Depends on Foundational. Mostly unblocked — only T030's
  per-tenant-heartbeat enumeration may need #224's table (task itself notes a possible
  workaround).
- **Polish (Phase 6)**: Depends on all desired user stories being complete; T033 explicitly
  requires #224 merged.

### User Story Dependencies

- **User Story 1 (P1)**: No dependency on US2/US3 for its own correctness, though it shares
  `lookupOpenEpisode` (T014) with US2.
- **User Story 2 (P1)**: Reuses US1's episode lookup (T014) — not independently deployable before
  US1's incident-opening exists, since there would be nothing to recover from, but independently
  testable via T021's pure unit test.
- **User Story 3 (P2)**: Independently testable without US1/US2 ever having opened an incident
  (T026/T027 can run against a directly-invoked `sweep()` with no silent heartbeats at all).

### Parallel Opportunities

- T004, T005 in parallel (different files).
- T007, T008 in parallel with each other once T006 lands (T008 is same file as T006 — sequential
  within that file, but independent of T007).
- All four US1 integration tests (T010–T013) in parallel once written (all `[BLOCKED: #224]`,
  but can be drafted against #224's contract now).
- T026, T027, T028 in parallel (US3 tests, independent of #224).

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup.
2. Complete Phase 2: Foundational (event vocabulary + pure decision logic — fully unblocked
   today).
3. Complete Phase 3: User Story 1's non-blocked tasks (T014, T015, T017) now; T016's full sweep
   and T010–T013's integration tests once #224 merges.
4. **STOP and VALIDATE**: Test User Story 1 independently once unblocked.

### Incremental Delivery

1. Setup + Foundational → fully buildable and unit-tested today, independent of #224.
2. User Story 1 → mostly buildable today; final integration wiring/tests wait on #224.
3. User Story 2 → its pure logic (T022, T023, T021) buildable today; the `recordPing()` wiring
   (T024) is the one hard blocker.
4. User Story 3 → almost entirely buildable and testable today (T030 may have a workaround).
5. Each story adds value without breaking previous stories.
