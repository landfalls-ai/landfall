# Tasks: Declare-incident path always opens a real timeline

**Input**: Design documents from `/specs/20260831-062021-declare-incident-opened-event/`
**Prerequisites**: plan.md, research.md, spec.md — all revised 2026-08-31 per the mandatory
senior design review (constitution v1.3.0). The review's corrected findings (a missed
`SelfMonService` caller that would otherwise break in production, a wrong realtime-fan-out claim,
an unaccounted-for ~10-file test migration, and an overclaimed `bySeverity` success criterion) are
folded into this task list directly — see research.md R3/R4/R4a/R6 and spec.md FR-008/FR-009 for
the full reasoning behind tasks that might otherwise look unmotivated.

**Tests**: Included — constitution Principle VII requires test-backed delivery; every new
behavior AND every explicit non-regression requirement (FR-004/FR-005/FR-006/FR-009) gets a task.
`IncidentsService` is never unit-instantiated anywhere in this codebase today (`grep -rn "new
IncidentsService("` → zero hits); new coverage below follows the existing integration-test
convention rather than introducing a first-of-its-kind mocked unit harness for it.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task serves (US1/US2); Setup/Foundational tasks are
  shared by both — this feature is one small, atomic code change with two observable
  consequences, not two independently-implementable slices.

## Phase 1: Setup

- [ ] T001 Confirm the pre-change baseline is green: `apps/core-api/src/incidents/incident-events.spec.ts`,
      `libs/org-metrics/test/metrics.spec.ts`, and the full `apps/core-api/test/integration/` suite
      all pass on the current branch tip before any change.

---

## Phase 2: Foundational (blocking prerequisite for both user stories)

**Purpose**: The one code change both user stories depend on — `IncidentsService.create()`
appends a real opening event by default, with the four existing callers that already supply
their own opting out (research.md R3) — plus keeping `create()`'s own response self-consistent
(research.md R4a) and guarding against a future caller silently missing the classification
(FR-008).

**⚠️ CRITICAL**: Both user stories' acceptance scenarios depend on this phase. Do not skip the
opt-out tasks (T007-T010) — omitting any one of them reproduces exactly the kind of production
break the design review caught in this feature's own first draft (research.md R3).

### Tests for the foundational change (write first, confirm they fail)

- [ ] T002 [P] New integration spec `apps/core-api/test/integration/incident-open-event.integration-spec.ts`:
      `POST /o/:slug/incidents` (all defaults, i.e. through `IncidentsController.create()` exactly
      as `DeclareIncidentButton` calls it) results in a timeline with exactly one event at seq 0,
      `type: 'incident.opened'`, `payload.status === 'open'`, no `payload.severity`,
      `actorType === 'human'`, `actorId` equal to the creating user, and `payload.number` equal to
      the incident's stamped number.
- [ ] T003 [P] In the same new spec: assert the `POST` response itself already reflects
      `status: 'open'` (not `null`) — i.e. this test must fail before T011 (research.md R4a) even
      once T007 makes the timeline non-empty, and only passes once the response is rebuilt from
      post-append state.
- [ ] T004 [P] In `apps/core-api/test/integration/trigger.integration-spec.ts` (or
      `trigger-ingest-app.integration-spec.ts` — confirm which already covers `TriggersService.ingest()`
      end-to-end): non-regression assertion that a trigger-created incident's timeline is still
      exactly `incident.triggered` (seq 0) then `severity.proposed` (seq 1) — no third event
      inserted ahead of them.
- [ ] T005 [P] In `apps/core-api/test/integration/selfmon-ingest.integration-spec.ts` (or
      `selfmon-coverage.integration-spec.ts` — confirm which covers `SelfMonService.reconcile()`'s
      creation path): non-regression assertion that a self-monitoring incident's timeline is
      still exactly `incident.triggered` (0), `severity.proposed` (1), `selfmon.marked` (2), then
      the raise/notification event (3) — this is the caller the first draft of research.md missed
      (R3); its own dedicated test is not optional.
- [ ] T006 [P] In `apps/core-api/src/demo/demo-seed.service.spec.ts`: non-regression that the
      guided-demo incident's timeline is still exactly `demo.marked` at seq 0. Also update this
      file's existing exact-arguments assertion at line 65
      (`expect(create).toHaveBeenCalledWith('acme', 'user-1', undefined, 'demo')`) to include the
      new 5th argument once T009 lands (research.md R6) — write the test to expect
      `{ appendOpeningEvent: false }` now so it fails for the right reason until T009 is done.
- [ ] T007 [P] In `apps/core-api/src/incidents/incidents.service.spec.ts` or the nearest
      integration coverage of `seedDemoIncidents()`: non-regression that its scripted event list
      still starts at seq 0 exactly as before — no collision, no extra event.
- [ ] T008 [P] New structural test (mirroring the existing pattern in
      `apps/core-api/test/service-entrypoints.structural.spec.ts` / `apps/core-api/src/triggers/
      opsgenie-module-registration.spec.ts`) that enumerates every call expression of
      `IncidentsService.create(` across `apps/core-api/src` (a source-grep-based test, not a
      runtime one) and asserts each is one of the five already-known, already-classified call
      sites (`incidents.controller.ts`, `triggers.service.ts` ×2, `selfmon.service.ts`,
      `demo-seed.service.ts`, `incidents.service.ts`'s own `seedDemoIncidents`) — so a future,
      sixth call site fails this test instead of silently inheriting (or silently colliding with)
      the new default (FR-008; this is the guard the missing-`SelfMonService`-caller review
      finding (research.md R3) argues no plan should ship without).

### Implementation

- [ ] T009 In `apps/core-api/src/incidents/incidents.service.ts`: add an `opts?: { appendOpeningEvent?:
      boolean }` parameter to `create()` (default `appendOpeningEvent: true`). Inside the existing
      `createIncident(tx)` closure, after the `IncidentMetrics` insert, when `appendOpeningEvent`
      is true, call `appendEventInTx(tx, tenantId, created.id, { type: 'incident.opened',
      expectedSeq: 0, payload: { status: 'open' } }, 'human', actor)` before the closure returns
      (research.md R4 — same transaction, so the incident and its opening event commit
      atomically).
- [ ] T010 In the same method: fix the stale-return hazard (research.md R4a) — build the returned
      `IncidentView` from the state *after* the append (re-read the row, or reuse the folded state
      `appendEventInTx` already computed) rather than the pre-append `created` row, so the create
      response's `status` already reads `'open'` rather than `null` when an opening event was
      appended.
- [ ] T011 In `apps/core-api/src/triggers/triggers.service.ts`: update both `this.incidents.create(...)`
      call sites (`ingest()`, with and without `afterCreate`) to pass
      `{ appendOpeningEvent: false }`.
- [ ] T012 In `apps/core-api/src/selfmon/selfmon.service.ts:332`: update the
      `this.incidents.create(org.slug, actorId, undefined, 'trigger')` call to pass
      `{ appendOpeningEvent: false }`. **Do not skip this call site** — research.md R3 documents
      that it calls `create()` directly (not via `TriggersService`) and would otherwise break
      Landfall's own self-monitoring alert pipeline on its very first append.
- [ ] T013 In `apps/core-api/src/demo/demo-seed.service.ts`: update `seedDemoIncident()`'s
      `this.incidents.create(slug, actorUserId, undefined, 'demo')` call to pass
      `{ appendOpeningEvent: false }`.
- [ ] T014 In `apps/core-api/src/incidents/incidents.service.ts`: update `seedDemoIncidents()`'s
      internal `this.create(slug, actorUserId)` call to pass `{ appendOpeningEvent: false }`
      (it already supplies its own full scripted timeline starting at seq 0 — research.md R3).
- [ ] T015 Update the now-inaccurate "Create an incident with an empty ordered timeline" doc
      comments (research.md R1): `incidents.controller.ts:63` (hand-edit) and
      `libs/contracts/src/dto/incidents.ts:4` (hand-edit, then regenerate
      `libs/contracts/src/client/api-types.ts` via the repo's existing OpenAPI-generation
      script — do not hand-edit the generated file).
- [ ] T016 Run T002-T008 — confirm all now pass.

**Checkpoint**: `create()`'s new default is implemented, self-consistent, and every existing
caller's behavior (including the previously-missed `SelfMonService` path) is proven unchanged.
Both user stories can now be verified.

---

## Phase 3: Test migration — existing specs whose sequence-0 assumption changes (FR-009)

**Purpose**: These ~10 files are not testing anything this feature intentionally changes about
*other* creation paths — every one of them exercises the *manual*-declare path (via each file's
own `createIncident(...)` test helper) and then hardcodes its own first follow-up append at
`expectedSeq: 0`. After Phase 2, that slot is taken by the auto-appended `incident.opened`, so
every one of these needs its first post-create append moved to `expectedSeq: 1` (or computed
dynamically) — this is the accepted contract change FR-009 names, not a regression to
investigate. Full inventory and rationale: research.md R6.

- [ ] T017 [P] Update `apps/core-api/test/integration/incidents.integration-spec.ts`: shift the
      first post-create append (lines ~53-56) to `expectedSeq: 1`; update the "rejects a stale
      expectedSeq with 409" test (lines ~98-101) and its comment to reflect that seq 0 is now
      taken by the auto-appended opening event, one step earlier than before.
- [ ] T018 [P] Update `apps/core-api/test/integration/metrics.integration-spec.ts`: shift the
      appends at lines ~34 and ~38 by one sequence number each.
- [ ] T019 [P] Update `apps/core-api/test/integration/incidents-list.integration-spec.ts`: shift
      the append at lines ~28-29.
- [ ] T020 [P] Update `apps/core-api/test/integration/incident-number.integration-spec.ts`: shift
      the append at line ~80.
- [ ] T021 [P] Update `apps/core-api/test/integration/incident-pagination.integration-spec.ts`:
      shift the append at line ~47.
- [ ] T022 [P] Update `apps/core-api/test/integration/realtime.integration-spec.ts`: shift the
      append at line ~127.
- [ ] T023 [P] Update `apps/core-api/test/integration/realtime-split.integration-spec.ts`: shift
      the append at line ~127.
- [ ] T024 [P] Update `apps/core-api/test/integration/lifecycle-emails.integration-spec.ts`: shift
      the append at line ~83.
- [ ] T025 [P] Update `apps/core-api/test/integration/resilience.integration-spec.ts`: shift the
      append at line ~64.
- [ ] T026 [P] Update `apps/core-api/test/integration/mcp-connector.integration-spec.ts`: shift
      the three first-appends at lines ~438/782/883 (paired with creates at ~399/431/775).
- [ ] T027 Redesign (not a mechanical shift) the "event-less" fixture in
      `apps/core-api/test/integration/incident-metrics-projection.integration-spec.ts` (~lines
      84-146, specifically ~99-100): the public `createIncident()` helper can no longer produce a
      genuinely event-less incident after this fix, but the test needs one to exercise the
      projection's lazy-backfill fold over a historical/pre-existing empty timeline (research.md
      R5/R6). Construct that one fixture's `Incident`+`IncidentMetrics` rows directly against the
      test database instead of via the creation API, leaving the rest of the test (and its
      `totalIncidents` assertion) intact.
- [ ] T028 Run the full `apps/core-api/test/integration/` suite — confirm every file above is
      green again and nothing else regressed.

---

## Phase 4: User Story 1 - Org metrics count every hand-declared incident correctly (Priority: P1) 🎯 MVP

**Goal**: A hand-declared incident with no further action shows up under `byStatus.open` /
contributes to `openIncidents` the same way any other open incident does. (`bySeverity` is
explicitly NOT claimed fixed here — FR-003/SC-002.)

**Independent Test**: `POST /o/:slug/incidents` (no follow-up calls), then `GET /o/:slug/metrics`
— the new incident is present under `byStatus.open`.

- [ ] T029 [P] [US1] In `apps/core-api/test/integration/metrics.integration-spec.ts` (the file that
      already covers `byStatus` assertions, e.g. its existing `byStatus.resolved` check — research.md
      R6/SF-5): declare an incident via the real `POST /o/:slug/incidents` endpoint, take no
      further action, call `getOrgMetrics(slug)`, and assert the incident is counted in both
      `openIncidents` and `byStatus.open`, and that it is absent from `bySeverity` (both before
      and after this fix — FR-003). This test must fail before T009 and pass after.
- [ ] T030 [US1] Run the full `libs/org-metrics/test/` suite plus the updated integration suite —
      confirm SC-001 and SC-002 hold and nothing else in that suite regresses.

**Checkpoint**: User Story 1 is independently verifiable and passing.

---

## Phase 5: User Story 2 - A hand-declared incident's origin is a real, visible record (Priority: P2)

**Goal**: A freshly hand-declared incident's timeline/state starts with a real opening record
instead of an empty list.

**Independent Test**: Declare an incident, then read its timeline/state — the first entry is the
opening record (seq 0), not an empty list.

- [ ] T031 [P] [US2] Integration test (can extend T002's new spec file): declare an incident, then
      read its timeline/state (the existing `GET .../state` or timeline-read endpoint) and assert
      `lastSeq >= 0`, the first event is `incident.opened`, and the projected `status` is
      `'open'` with `severity` still `null`.
- [ ] T032 [US2] Extend or confirm existing coverage (`incident-events.spec.ts`) that a later
      `status.changed`/`severity.changed` event on such an incident folds exactly as it already
      does for any other `incident.opened`-led timeline — no special-casing needed, since this is
      additive (spec.md Acceptance Scenario US2#2).

**Checkpoint**: Both user stories independently verifiable and passing.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T033 Run the full non-regression sweep: the complete `apps/core-api` unit suite,
      `libs/org-metrics/test/`, and the full `test:integration` target — confirm byte-identical
      behavior everywhere this feature does not touch (FR-004, FR-006, SC-003, SC-004), and that
      the FR-009-accepted changes (Phase 3) are the *only* other-file diffs in the run.
- [ ] T034 Manually walk spec.md's three US1 acceptance scenarios and both US2 acceptance
      scenarios against a scratch org; record the result in the PR description.
- [ ] T035 Confirm no lint/typecheck regressions (`pnpm nx affected -t lint,typecheck` scoped to
      the touched projects).

---

## Dependencies & Execution Order

- **Setup (T001)**: No dependencies.
- **Foundational (T002-T016)**: Depends on T001. BLOCKS both user stories and Phase 3 — this is
  the one code change they all verify. T009 (the append) must land before T010 (the return-value
  fix) can be meaningfully tested; T011-T014 (opt-outs) can proceed in parallel with each other
  once T009 exists, and must all land before T016's test run.
- **Test migration (T017-T028)**: Depends on Foundational (T009 specifically — these tests only
  start failing once the auto-append exists). All of T017-T026 can run in parallel (different
  files); T027 is the one non-mechanical task and has no cross-file dependency either.
- **User Story 1 (T029-T030)**: Depends on Foundational AND Phase 3 (shares
  `metrics.integration-spec.ts` with T018). Independent of User Story 2.
- **User Story 2 (T031-T032)**: Depends on Foundational. Independent of User Story 1 and of
  Phase 3.
- **Polish (T033-T035)**: Depends on Phases 2-5 all being complete.

### Parallel Opportunities

- T002-T008 (all foundational tests, different files) can be written in parallel.
- T011-T014 (the four opt-out edits, three different files) can proceed in parallel once T009
  exists.
- T017-T026 (ten sequence-bump files) can all proceed in parallel; T027 (the one redesign) has no
  dependency on them either.
- Once Foundational (T009-T016) and Phase 3 are done, T029 (US1) and T031 (US2) can proceed in
  parallel.

## Implementation Strategy

**MVP = Foundational + Test migration + User Story 1** (T001-T030): this alone fixes the headline
symptom (org metrics undercounting hand-declared incidents) with a fully green test suite. User
Story 2 (T031-T032) verifies the same underlying fix from the timeline/state side rather than the
metrics side, and can land in the same change — there is no reason to split this into two PRs.
