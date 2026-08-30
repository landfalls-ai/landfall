# Tasks: Org Dashboard Metrics Trust Gap

**Input**: Design documents from `/specs/20260830-171928-dashboard-metrics-trust/`
**Prerequisites**: plan.md, spec.md, research.md

**Tests**: Included — spec.md's Acceptance Scenarios are unit/component-testable for both stories,
and SC-003 explicitly requires live verification, so test tasks are load-bearing, not decoration.

**Organization**: Two independent user stories (US1 backend fold fix, US2 frontend UI note) — each
independently shippable and independently testable, matching spec.md's own "requires no backend
change to ship independently" framing for US2. No Setup or Foundational phase: no new infra, no new
dependency, two existing files touched plus one new component file.

## Phase 1: User Story 1 - Trigger-created incidents get a real status in org metrics (Priority: P1) 🎯 MVP

**Goal**: `computeIncidentMetrics` folds `incident.triggered` by defaulting `status` to `'open'`
(matching `incident-events.ts`'s own precedent) without ever folding `severity.proposed` into
`severity` (Principle V) — so `byStatus` stops silently omitting trigger-created,
status-undecided incidents.

**Independent Test**: Feed `computeIncidentMetrics` a `[incident.triggered, severity.proposed]`
timeline and confirm `status === 'open'` and `severity === null`.

### Tests for User Story 1 ⚠️

> Written first, confirmed failing (status folds to `null` today) before T003's implementation.

- [ ] T001 [P] [US1] In `libs/org-metrics/test/metrics.spec.ts`, add a case: timeline
  `[incident.triggered, severity.proposed]` folds to `status: 'open'`, `open: true`,
  `severity: null` (FR-001, Acceptance Scenario 1).
- [ ] T002 [P] [US1] Same file: negative-case test — timeline
  `[incident.triggered, severity.proposed{severity: 'sev1'}]` still folds to `severity: null`
  (FR-002, Acceptance Scenario 2) — this is the load-bearing negative assertion research.md's R1
  confirms is structurally guaranteed today, and this test is what catches a future regression
  that starts folding `severity.proposed` by accident.
- [ ] T003 [P] [US1] Same file: regression case — timeline
  `[incident.triggered, status.changed→'archived']` folds to `status: 'archived'`, `open: true`
  (Acceptance Scenario 4) — proves the new default never overrides a later `status.changed`, and
  that `archived` staying non-terminal is unaffected by this change.

### Implementation for User Story 1

- [ ] T004 [US1] In `libs/org-metrics/src/metrics.ts`'s `computeIncidentMetrics` fold loop, add an
  `else if (ev.type === 'incident.triggered')` branch that sets `status = status ?? 'open'` when
  `status` is not already set (FR-001). Do NOT touch `severity` in this branch (FR-002) — no
  read of `severity.proposed`'s payload at all, matching `incident-events.ts:247-258`'s shape
  exactly minus the fields FR-002 forbids.
- [ ] T005 [US1] Run T001-T003 and confirm all three pass against T004.

**Checkpoint**: User Story 1's structural acceptance scenarios (1, 2, 4) are done and CI-verifiable;
scenario 3 (a live org's `byStatus` actually changing) needs a real `dev` org and is covered by
Phase 3 below.

---

## Phase 2: User Story 2 - The Overview screen explains its own numbers (Priority: P1) 🎯 MVP

**Goal**: The Overview tab renders a short, always-visible, non-hover-only note near the
MTTR/MTTA/Open/Resolved/Total stat block explaining that demo/self-monitoring incidents are
excluded from these counts.

**Independent Test**: Render the new note component in isolation and confirm it contains real
visible text naming the exclusion — no metrics data or API client needed.

### Tests for User Story 2 ⚠️

> Written first, confirmed failing (component does not exist yet) before T007's implementation.

- [ ] T006 [P] [US2] Create `apps/web/src/features/org/MetricsExclusionNote.test.tsx` — using
  `react-dom/server`'s `renderToStaticMarkup` (the pattern `apps/web/src/ds/SourceBadge.test.tsx` /
  `apps/web/src/features/shared/Attribution.test.tsx` already use, per research.md R1's correction
  to the original `features/org` sibling citation), assert the rendered markup contains visible
  text naming both "demo" and "self-monitoring" (case-insensitive) — not merely a `title` attribute
  (Acceptance Scenario 3).

### Implementation for User Story 2

- [ ] T007 [US2] Create `apps/web/src/features/org/MetricsExclusionNote.tsx` — a small, pure
  component (no import from `../../api` or any data-fetching hook, FR-005) rendering a short note,
  e.g. in the `od-muted` style class this page's other captions already use
  (`apps/web/src/pages/OrgDashboardPage.tsx`'s existing `od-muted` usages), stating that demo and
  self-monitoring incidents are excluded from these counts (FR-004). Unconditional — always
  rendered, no prop gating it on whether any incidents are actually excluded (Acceptance Scenario
  2).
- [ ] T008 [US2] In `apps/web/src/pages/OrgDashboardPage.tsx`, import `MetricsExclusionNote` and
  render it once, near the `.od-cards` stat block in the `tab === 'overview'` branch (around the
  existing `<Stat label="Total" .../>`/`<Breakdown .../>` block) — one import line, one render
  line, no other change to this file.
- [ ] T009 [US2] Run T006 and confirm it passes against T007/T008.

**Checkpoint**: User Story 2 is fully done and CI-verifiable — no live dependency, ships
independently of Phase 1/3 (spec.md's own "requires no backend change" framing).

---

## Phase 3: Live verification (SC-003, SC-004)

**Goal**: Prove Phase 1's fix actually changes a real org's `byStatus` shape, and confirm Phase 2's
note actually renders on `dev` — the same live-verification standard issue #1444 itself was
originally observed against.

- [ ] T010 [US1] Against a `dev` org with real trigger-created incidents (e.g. `landfall`, the same
  org issue #1444 was observed against): record the CURRENT `GET /o/:slug/metrics` response
  (`totalIncidents`, `openIncidents`, `byStatus`), then separately count how many of that org's
  non-excluded incidents are trigger-created with no `status.changed` event (research.md R2 finding
  1 / spec.md Assumptions — this count determines whether a "no change" result after the fix means
  "nothing to fix here" or "the fix didn't work"). Record both numbers before proceeding.
- [ ] T011 [US1] Deploy/run T004's fix, then invoke the existing `IncidentsService.rebuildIncidentMetrics(slug)`
  repair method directly (e.g. via a Nest REPL or an ad hoc script — FR-007, no new route/CLI) for
  that same org, and re-read `GET /o/:slug/metrics`. Confirm `byStatus` now includes an `"open"`
  count that increased by exactly T010's non-excluded-trigger-incident count (SC-003), and that
  `totalIncidents`/`openIncidents` are unchanged (FR-003 — this fix must not move those numbers).
- [ ] T012 [US2] Load `dev`'s org Overview tab in a real browser and confirm
  `MetricsExclusionNote` renders visibly next to the stat block (SC-004); capture a screenshot for
  the PR description.
- [ ] T013 Record T010-T012's actual results (before/after `byStatus`, the non-excluded-trigger
  count, the screenshot) in this feature's PR description per this repo's live-verification
  convention — including explicitly noting if T010's count was zero (a legitimate "nothing to
  verify against on this org" outcome, not a failure, per spec.md's Assumptions) rather than
  silently marking SC-003 done either way.

**Checkpoint**: SC-001/SC-002 verified by unit test (Phase 1); SC-004 verified by component test +
live screenshot (Phase 2); SC-003 verified live or explicitly recorded as "no non-excluded
trigger-incidents to observe on this org", never silently assumed.

## Dependencies & Execution Order

- T001-T003 (tests) before T004 (implementation) — write-tests-first per this feature's Tests
  section.
- T004 before T005 (confirm tests pass).
- T006 (test) before T007 (implementation) before T008 (wiring into the page).
- T008 before T009 (confirm test passes — note T009 exercises the same component T006 tests, not
  the page itself, since the page's own API-client imports keep it out of this app's current unit
  test conventions per research.md/plan.md's Testing section).
- Phase 1 and Phase 2 have no dependency on each other and may be implemented/reviewed in either
  order or in parallel.
- T005 and T009 (both stories' CI-verifiable acceptance) before Phase 3 (live verification) — no
  reason to spend a live `dev` check on a change that hasn't passed its own tests yet.
- T010 before T011 (the before-state and non-excluded count must be captured before the fix changes
  anything, or the comparison in T011 has nothing to compare against).

## Implementation Strategy

Two independent single-file-plus-test changes, one PR. Phase 1 alone (T001-T005) and Phase 2 alone
(T006-T009) are each safely mergeable and CI-verifiable independently of each other; Phase 3
(T010-T013) is the live-credential/live-org proof this repo's own delivery discipline (constitution
VII) requires before the feature is considered actually done, not merely code-complete — matching
`specs/20260830-170207-real-account-agent-gaps`'s identical Phase-1-vs-Phase-2 structure for an
equally narrow prior feature.
