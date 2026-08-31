# Tasks: Declare-incident path always opens a real timeline

**Input**: Design documents from `/specs/20260831-062021-declare-incident-opened-event/`
**Prerequisites**: plan.md, research.md, spec.md

**Tests**: Included — constitution Principle VII requires test-backed delivery; every new
behavior AND every explicit non-regression requirement (FR-004/FR-005/FR-006) gets a task.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task serves (US1/US2); Setup/Foundational tasks are
  shared by both — this feature is one small, atomic code change with two observable
  consequences, not two independently-implementable slices.

## Phase 1: Setup

- [ ] T001 Confirm the pre-change baseline is green: `apps/core-api/src/incidents/incident-events.spec.ts`,
      `libs/org-metrics/test/metrics.spec.ts`, and `apps/core-api/src/incidents/incidents.service.spec.ts`
      (create it if it does not yet exist) all pass on the current branch tip before any change.

---

## Phase 2: Foundational (blocking prerequisite for both user stories)

**Purpose**: The one code change both user stories depend on — `IncidentsService.create()`
appends a real opening event by default, with the three existing callers that already supply
their own opt-ing out (research.md R3).

**⚠️ CRITICAL**: Both user stories' acceptance scenarios depend on this phase.

### Tests for the foundational change (write first, confirm they fail)

- [ ] T002 [P] In `apps/core-api/src/incidents/incidents.service.spec.ts`: unit test that
      `create(slug, actor)` (all defaults) results in a timeline with exactly one event at seq 0,
      `type: 'incident.opened'`, `payload.status === 'open'`, no `payload.severity`,
      `actorType === 'human'`, `actorId === actor`, and `payload.number` equal to the incident's
      stamped number.
- [ ] T003 [P] In the same spec file: unit test that `create(slug, actor, tx, 'trigger')` and
      `create(slug, actor, tx, 'demo')` append **no** event themselves (their callers are
      responsible for their own follow-up events, per T005/T006) — i.e. confirm `create()`
      respects an explicit `{ appendOpeningEvent: false }` and does not double-default it back on.
- [ ] T004 [P] In `apps/core-api/src/triggers/triggers.service.spec.ts` (or nearest existing
      trigger-ingest test): non-regression test that a trigger-created incident's timeline is
      still exactly `incident.triggered` (seq 0) then `severity.proposed` (seq 1) — no third
      event inserted ahead of them.
- [ ] T005 [P] In `apps/core-api/src/demo/demo-seed.service.spec.ts` (or nearest existing test):
      non-regression test that the guided-demo incident's timeline is still exactly `demo.marked`
      at seq 0 — no event inserted ahead of it.
- [ ] T006 [P] In `apps/core-api/src/incidents/incidents.service.spec.ts`: non-regression test
      that `seedDemoIncidents()`'s bulk-seeded incidents still have their scripted event list
      starting at seq 0 exactly as before — no collision, no extra event.

### Implementation

- [ ] T007 In `apps/core-api/src/incidents/incidents.service.ts`: add an `opts?: { appendOpeningEvent?:
      boolean }` parameter to `create()` (default `appendOpeningEvent: true`). Inside the existing
      `createIncident(tx)` closure, after the `IncidentMetrics` insert, when `appendOpeningEvent`
      is true, call `appendEventInTx(tx, tenantId, created.id, { type: 'incident.opened',
      expectedSeq: 0, payload: { status: 'open' } }, 'human', actor)` before the closure returns
      (research.md R4 — same transaction, so the incident and its opening event commit
      atomically).
- [ ] T008 In `apps/core-api/src/triggers/triggers.service.ts`: update both `this.incidents.create(...)`
      call sites (`ingest()`, with and without `afterCreate`) to pass
      `{ appendOpeningEvent: false }`.
- [ ] T009 In `apps/core-api/src/demo/demo-seed.service.ts`: update `seedDemoIncident()`'s
      `this.incidents.create(slug, actorUserId, undefined, 'demo')` call to pass
      `{ appendOpeningEvent: false }`.
- [ ] T010 In `apps/core-api/src/incidents/incidents.service.ts`: update `seedDemoIncidents()`'s
      internal `this.create(slug, actorUserId)` call to pass `{ appendOpeningEvent: false }`
      (it already supplies its own full scripted timeline starting at seq 0 — research.md R3).
- [ ] T011 Run T002-T006 — confirm all now pass.

**Checkpoint**: `create()`'s new default is implemented and every existing caller's behavior is
proven unchanged. Both user stories can now be verified.

---

## Phase 3: User Story 1 - Org metrics count every hand-declared incident correctly (Priority: P1) 🎯 MVP

**Goal**: A hand-declared incident with no further action shows up under `byStatus.open` /
contributes to `openIncidents` the same way any other open incident does.

**Independent Test**: `POST /o/:slug/incidents` (no follow-up calls), then `GET /o/:slug/metrics`
— the new incident is present under `byStatus.open`.

- [ ] T012 [P] [US1] Integration test (nearest existing incident-creation integration spec, e.g.
      `apps/core-api/test/integration/incidents.integration-spec.ts` or wherever
      `getOrgMetrics`/incident-creation is already covered): declare an incident via the real
      `POST /o/:slug/incidents` endpoint, take no further action, call `getOrgMetrics(slug)`, and
      assert the incident is counted in both `openIncidents` and `byStatus.open` (today it is
      counted in the former and silently absent from the latter — this test must fail before
      T007-T010 and pass after).
- [ ] T013 [US1] Run the full `libs/org-metrics/test/` suite plus the new integration test —
      confirm SC-001 and SC-002 hold and nothing else in that suite regresses.

**Checkpoint**: User Story 1 is independently verifiable and passing.

---

## Phase 4: User Story 2 - A hand-declared incident's origin is a real, visible record (Priority: P2)

**Goal**: A freshly hand-declared incident's timeline/state starts with a real opening record
instead of an empty list.

**Independent Test**: Declare an incident, then read its timeline/state — the first entry is the
opening record (seq 0), not an empty list.

- [ ] T014 [P] [US2] Integration test: declare an incident, then read its timeline/state (the
      existing `GET .../state` or timeline-read endpoint) and assert `lastSeq >= 0`, the first
      event is `incident.opened`, and the projected `status` is `'open'` with `severity` still
      `null`.
- [ ] T015 [US2] Extend or confirm existing coverage (`incident-events.spec.ts`) that a later
      `status.changed`/`severity.changed` event on such an incident folds exactly as it already
      does for any other `incident.opened`-led timeline — no special-casing needed, since this is
      additive (research.md summary; spec.md Acceptance Scenario US2#2).

**Checkpoint**: Both user stories independently verifiable and passing.

---

## Phase 5: Polish & Cross-Cutting Concerns

- [ ] T016 Run the full non-regression sweep: the complete `apps/core-api` unit suite,
      `libs/org-metrics/test/`, and the relevant `test:integration` targets (incidents, triggers,
      demo-seed) — confirm byte-identical behavior everywhere this feature does not touch
      (FR-004, FR-006, SC-003, SC-004).
- [ ] T017 Manually walk spec.md's three US1 acceptance scenarios and both US2 acceptance
      scenarios against a scratch org; record the result in the PR description.
- [ ] T018 Confirm no lint/typecheck regressions (`pnpm nx affected -t lint,typecheck` scoped to
      the touched projects).

---

## Dependencies & Execution Order

- **Setup (T001)**: No dependencies.
- **Foundational (T002-T011)**: Depends on T001. BLOCKS both user stories — this is the one code
  change they both verify.
- **User Story 1 (T012-T013)**: Depends on Foundational. Independent of User Story 2.
- **User Story 2 (T014-T015)**: Depends on Foundational. Independent of User Story 1.
- **Polish (T016-T018)**: Depends on both user stories being complete.

### Parallel Opportunities

- T002-T006 (all foundational tests, different files) can be written in parallel.
- Once Foundational (T007-T011) is done, T012 (US1) and T014 (US2) can proceed in parallel —
  different test files, no shared state.

## Implementation Strategy

**MVP = Foundational + User Story 1** (T001-T013): this alone fixes the headline symptom (org
metrics undercounting hand-declared incidents). User Story 2 (T014-T015) is the same underlying
fix verified from the timeline/state side rather than the metrics side, and can land in the same
change — there is no reason to split this into two PRs.
