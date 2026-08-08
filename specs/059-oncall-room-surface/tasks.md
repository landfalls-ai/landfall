# Tasks: On-call room surface — now / next / handoff warning

**Input**: Design documents from `/specs/059-oncall-room-surface/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: Included — Constitution Principle VII requires test-backed delivery
for this repo; every pure function and every new endpoint/sweep gets a task.

**Organization**: Tasks are grouped by user story (US1/US2/US3, priorities
from spec.md) so each story is independently implementable and testable.

**Dependency on sibling story #212**: Tasks that call
`PagerDutyIntegrationAdapter.readSchedules()` (or the `IntegrationsService`
passthrough to it) directly are marked **[BLOCKED: #212]** — story #212
(`specs/058-pd-schedules-escalation/`, branch `058-pd-schedules-escalation`)
has not yet merged to `dev`. Every other task operates on fixture/injected
`ScheduleResolution`/`ScheduleReadResult` data and has no dependency on
#212's landing order (research.md R4).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)
- **[BLOCKED: #212]**: Cannot land until sibling story #212 merges

## Phase 1: Setup

**Purpose**: Confirm the touched libs/apps build and test cleanly before any
change, so a later failure is attributable to this feature.

- [ ] T001 Run `pnpm nx run-many -t build,test --projects=oncall,dashboard-engine,mcp-gateway,core-api,web` and confirm a clean baseline before starting

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared types + event vocabulary every user story's tasks build
on. Nothing in Phase 3+ can start until this phase is complete.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T002 [P] Add `ScheduleShift`, `ScheduleResolutionOutcome`, `ScheduleResolution`, `HandoffWarning`, `HandoffRecord` types to `libs/oncall/src/types.ts` per data-model.md (reuses existing `OnCallResponder` unchanged)
- [ ] T003 [P] Add `ONCALL_EVENT_TYPES.scheduleResolved` (`'oncall.schedule.resolved'`) and `.handoffOccurred` (`'oncall.handoff.occurred'`) plus `scheduleResolvedEvent()`/`handoffOccurredEvent()` builder functions to `libs/oncall/src/events.ts`, mirroring `resolvedEvent()`'s shape (contracts/oncall-schedule-events.md)
- [ ] T004 [P] Unit tests for the two new event builders in `libs/oncall/test/events.spec.ts` — assert payload shape matches contracts/oncall-schedule-events.md exactly, including the `outcome`-conditional `detail`/`current`/`next` fields
- [ ] T005 Export the new types, event constants, and builders from `libs/oncall/src/index.ts` (depends on T002, T003)
- [ ] T005a [P] Add nullable `Organization.onCallHandoffWarningMinutes Int?` column to `libs/persistence/prisma/schema.prisma` + a new migration under `libs/persistence/prisma/migrations/` (data-model.md — `NULL` = platform default of 30 minutes; no admin endpoint in this feature, see spec Assumptions)

**Checkpoint**: Shared types/events exist — user story implementation can begin.

---

## Phase 3: User Story 1 - See who is on call now and who is next (Priority: P1) 🎯 MVP

**Goal**: The room shows the current + next on-call responder for an
incident's linked schedule, by display name, with honest no-coverage/
unavailable states.

**Independent Test**: Resolve a schedule with a fixture/injected active +
next shift; confirm the room widget shows both names, never a raw id, and
that no-coverage/unavailable inputs render the room's honest placeholder
states instead of a blank section.

### Tests for User Story 1

- [ ] T006 [P] [US1] Unit tests for `resolutionFromSchedule()` fold in `libs/oncall/test/schedule.spec.ts` — fixture `ScheduleReadResult` → `ScheduleResolution` for `resolved`/`no-coverage`/`lookup-failed`, asserting the honesty guard (never a fabricated responder for a non-`resolved` outcome, mirrors `roster.spec.ts`'s existing style)
- [ ] T007 [P] [US1] Unit tests for `planOnCallWidget()` composer in `libs/dashboard-engine/test/oncall-widget.spec.ts` — each `ScheduleResolutionOutcome` maps to the correct `data.outcome`/`current`/`next` widget fields, names never raw ids

### Implementation for User Story 1

- [ ] T008 [US1] Implement `resolutionFromSchedule()` pure fold in `libs/oncall/src/schedule.ts`, mirroring `roster.ts`'s `toResolution()`/`rosterHistory()` shape (depends on T002)
- [ ] T009 [US1] [BLOCKED: #212] Add `IntegrationsService.readSchedules()` passthrough in `apps/core-api/src/integrations/integrations.service.ts`, mirroring the existing `readOnCall()` method (~line 468) — calls `pagerDutyAdapter.readSchedules(config, q, { tenantId })`
- [ ] T010 [US1] [BLOCKED: #212] Implement `OnCallService.resolveSchedule()` in `apps/core-api/src/oncall/oncall.service.ts`, mirroring `resolveOnCall()`/`appendResolvedEvent()` exactly (calls T009, appends `oncall.schedule.resolved` via the existing OCC-retry `appendSystemEvent` path) — depends on T003, T009
- [ ] T011 [US1] Implement `OnCallService.getScheduleResolution()` read-only projection in `apps/core-api/src/oncall/oncall.service.ts`, mirroring `getRoster()` (folds the timeline via `resolutionFromSchedule()`, no PagerDuty call) — depends on T008
- [ ] T012 [US1] Add `POST .../oncall/schedule/resolve` and `GET .../oncall/schedule` endpoints to `apps/core-api/src/oncall/oncall.controller.ts` per contracts/oncall-room-api.md (same guard stack as existing `/oncall` routes) — depends on T010, T011
- [ ] T013 [US1] Implement `planOnCallWidget()` pure composer in `libs/dashboard-engine/src/widget-plan/oncall-widget.ts`, mirroring `error-budget-widget.ts`'s header/style (depends on T002)
- [ ] T014 [US1] Export `planOnCallWidget` (and its result type) from `libs/dashboard-engine/src/index.ts` (depends on T013)
- [ ] T015 [US1] In `apps/core-api/src/oncall/oncall.service.ts`, append `agent.widget.executed` (`widgetId: 'w-oncall'`, `type: 'oncall'`, `data` from `planOnCallWidget()`) using `OnCallService`'s own existing `appendOcc()` helper whenever a schedule is (re)resolved — mirrors `DiagnosisService`'s identical `STATUS_WIDGET_ID`/`agent.widget.executed` pattern (`apps/core-api/src/diagnosis/diagnosis.service.ts:80`) but wired locally, with no cross-module call into `DiagnosisService` — depends on T011, T013
- [ ] T016 [US1] Add `OnCallBody` render component to `apps/web/src/widgets/bodies.tsx` — current/next name+initials, and the three honest states (`resolved`/`no-coverage`/`lookup-failed` → "unavailable") per data-model.md's `OnCallWidget` shape
- [ ] T017 [US1] Route widget `type: 'oncall'` to `OnCallBody` in `apps/web/src/widgets/WidgetCard.tsx`, mirroring the existing per-type routing (depends on T016)
- [ ] T018 [US1] Add `getOnCallSchedule()` client function to `apps/web/src/api/oncall.ts`, mirroring `getOnCallJoinStates()`'s style (depends on T012)
- [ ] T019 [US1] [BLOCKED: #212 for the `resolved`-outcome case only] Integration test in `apps/core-api/test/integration/oncall-schedule.integration-spec.ts` — covers the honest `no-coverage`/`lookup-failed`/no-linked-schedule outcomes end-to-end today (no #212 dependency); the `resolved` case (real fixture-backed adapter call) is added once #212 lands — depends on T012

**Checkpoint**: User Story 1 is independently functional and testable (the
`no-coverage`/`unavailable` paths work today; the `resolved` path activates
the moment #212 merges, with no further code change to this story's tasks).

---

## Phase 4: User Story 2 - Get warned before the primary hands off mid-incident (Priority: P1)

**Goal**: The room shows a "primary hands off in NN minutes" warning ahead
of a shift boundary inside an open incident, and exactly one
`oncall.handoff.occurred` event is appended when that boundary is crossed.

**Independent Test**: Feed a fixture `ScheduleResolution` whose `current`
shift ends inside the warning window; confirm the warning renders with both
names. Run the sweep decision function against a boundary already crossed
for an open vs. a closed incident; confirm exactly one append for the open
case and zero for the closed case, including under simulated concurrent
sweep ticks.

### Tests for User Story 2

- [ ] T020 [P] [US2] Unit tests for `dueHandoffWarning()` in `libs/oncall/test/handoff.spec.ts` — inside/outside the window, exactly-at-boundary, no-`next`-shift, and clockless (injected `now`) determinism

### Implementation for User Story 2

- [ ] T021 [US2] Implement `dueHandoffWarning()` pure, clockless decision function in `libs/oncall/src/handoff.ts` — takes the warning-window minutes as an explicit parameter (no default baked in; the caller resolves `org.onCallHandoffWarningMinutes ?? 30`) (depends on T002)
- [ ] T022 [US2] Add `GET .../oncall/handoff-warning` endpoint + `OnCallService.getHandoffWarning()` to `apps/core-api/src/oncall/oncall.controller.ts`/`oncall.service.ts` per contracts/oncall-room-api.md — reads server `now` at the HTTP boundary (research.md R2) and the org's `onCallHandoffWarningMinutes` (falling back to 30) via the existing `OrganizationsService`/org lookup already available to `OnCallService`'s constructor scope — depends on T005a, T011, T021
- [ ] T023 [US2] Implement `OnCallService.sweepHandoffs()` in `apps/core-api/src/oncall/oncall.service.ts` — for each open incident with a linked schedule, resolve the org's warning window the same way as T022, compute the deterministic `idempotencyKey`, check the timeline for an existing `oncall.handoff.occurred` with that key, and OCC-append if absent (mirrors `pageResponders()`'s `existingKeys` pattern) — depends on T003, T005a, T021
- [ ] T024 [US2] Create `OncallHandoffSweepProvider` (NestJS interval provider, mirrors sibling #210's sweep shape) in `apps/core-api/src/oncall/oncall-handoff-sweep.provider.ts`, calling `sweepHandoffs()` per open incident with a resolved schedule; register it in `apps/core-api/src/oncall/oncall.module.ts` — depends on T023
- [ ] T025 [US2] Extend `OnCallBody` (`apps/web/src/widgets/bodies.tsx`) with the handoff-warning banner (outgoing/incoming names, minutes-until, live client-side countdown per research.md R2) — depends on T016
- [ ] T026 [US2] Extend `planOnCallWidget()` (`libs/dashboard-engine/src/widget-plan/oncall-widget.ts`) to include the optional `handoffWarning` field — depends on T013, T021
- [ ] T027 [US2] Integration test in `apps/core-api/test/integration/oncall-handoff-sweep.integration-spec.ts` — simulate concurrent sweep ticks (multi-replica race) crossing the same boundary and assert exactly one `oncall.handoff.occurred` event, with its `sourceLookupSeq`/`scheduleRef` traceable back to the resolving `oncall.schedule.resolved` event (FR-009 provenance); assert zero events for a closed incident's crossed boundary (spec FR-005) — depends on T023, T024

**Checkpoint**: User Stories 1 AND 2 both work independently; the sweep's
idempotency guarantee is proven under concurrency.

---

## Phase 5: User Story 3 - On-call facts appear in the manager brief (Priority: P2)

**Goal**: A resolved on-call schedule's current/next names appear in the
manager brief as recorded facts; an unresolved one falls back to the
existing `UNKNOWN_ONCALL` unknown, unchanged.

**Independent Test**: Generate a brief with `BriefInput.onCallSchedule` set
vs. absent; confirm the recorded-fact output and the unchanged unknown
fallback respectively.

### Tests for User Story 3

- [ ] T028 [P] [US3] Unit tests in `libs/mcp-gateway/test/brief.spec.ts` — `onCallSchedule` present → `recordedFact()`-wrapped output on `ManagerBriefView`; absent → existing `UNKNOWN_ONCALL` behavior byte-for-byte unchanged

### Implementation for User Story 3

- [ ] T029 [US3] Add optional `onCallSchedule` field to `BriefInput` and `ManagerBriefView` in `libs/mcp-gateway/src/types.ts` per data-model.md
- [ ] T030 [US3] Populate `ManagerBriefView.onCallSchedule` via `recordedFact()` in `libs/mcp-gateway/src/brief.ts` when `input.onCallSchedule` is present, leaving all existing fields/branches untouched — depends on T029
- [ ] T031 [US3] In `apps/core-api/src/mcp-gateway/incident-reader.ts` (the confirmed `BriefInput`-construction site — already builds `ownership` there the same way), read the latest `oncall.schedule.resolved` via `OnCallService.getScheduleResolution()` and populate `onCallSchedule` when `outcome === 'resolved'` — depends on T011, T030

**Checkpoint**: All three user stories are independently functional.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T032 [P] Run quickstart.md's full end-to-end validation (steps 3–8) once story #212 has merged, and record the result in this feature's implementation notes
- [ ] T033 [P] Confirm zero behavior change to existing `oncall.*` consumers — run the full existing `libs/oncall` + `apps/core-api` oncall test suites unmodified and green (spec Assumptions / Constitution Principle VII)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup — BLOCKS all user stories.
- **User Stories (Phase 3–5)**: All depend on Foundational completion.
  - US1 and US2 are both P1 and share `OnCallBody`/`planOnCallWidget()` —
    implement US1 first (US2 extends the same files), but US2's own
    `dueHandoffWarning()`/sweep logic has zero dependency on US1's
    PagerDuty-adapter-blocked tasks (T009/T010).
  - US3 (P2) depends only on `getScheduleResolution()` (T011, unblocked)
    and can proceed in parallel with US2.
- **Polish (Phase 6)**: Depends on all desired stories being complete.

### Story Independence Note

Every task NOT marked `[BLOCKED: #212]` is implementable and testable today
against fixture data. Only T009/T010 (and transitively, the `resolved`-
outcome half of T012/T019) require sibling story #212 to have merged.

### Parallel Opportunities

- T002, T003 (Phase 2) — different files.
- T006, T007 (US1 tests) — different files.
- T020 (US2 test) can run alongside any US1 task once Phase 2 is done.
- T028 (US3 test) can run alongside US1/US2 tasks once Phase 2 is done.
- T032, T033 (Polish) — independent checks.

---

## Parallel Example: Phase 2 + early US1/US2/US3 tests

```bash
# Once Phase 2 lands, these have no cross-dependency and can run together:
Task: "Unit tests for resolutionFromSchedule() fold in libs/oncall/test/schedule.spec.ts"
Task: "Unit tests for planOnCallWidget() composer in libs/dashboard-engine/test/oncall-widget.spec.ts"
Task: "Unit tests for dueHandoffWarning() in libs/oncall/test/handoff.spec.ts"
Task: "Unit tests in libs/mcp-gateway/test/brief.spec.ts for onCallSchedule"
```

---

## Implementation Strategy

### MVP First (User Story 1)

1. Complete Phase 1 (Setup) + Phase 2 (Foundational).
2. Complete Phase 3 (US1) — note T009/T010 are blocked on #212; every other
   US1 task ships today, and the room widget correctly shows the honest
   "unavailable" state until #212 lands, at which point T009/T010 activate
   the `resolved` path with no further change to US1's other tasks.
3. **STOP and VALIDATE**: confirm US1's no-coverage/unavailable paths render
   correctly and no raw id ever appears (spec SC-002).

### Incremental Delivery

1. Setup + Foundational → shared types/events ready.
2. US1 → room shows current/next (or an honest unavailable state) →
   validate independently.
3. US2 → handoff warning + durable handoff event → validate independently
   (fully unblocked, can even land before US1's #212-blocked tasks).
4. US3 → manager brief facts → validate independently.
5. Polish once #212 has merged and the `resolved` path is fully exercised.
