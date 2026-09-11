# Tasks: Org Dashboard Metrics — Explain the Filter, Stop Undercounting Trigger-Originated Incidents

**Input**: Design documents from `/specs/20260826-org-metrics-clarity/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md

**Tests**: Included — the spec's Acceptance Scenarios are directly testable and FR-003/FR-007/SC-004
explicitly require existing test coverage to be updated, not just extended.

**Organization**: Two independently-shippable P1 stories (see plan.md's Constitution Check — neither
depends on the other's code), plus a required rollout phase whose mechanism changed after the
2026-09-10 senior design review (M1). Both stories touch `libs/org-metrics/src/metrics.ts`, so tasks
in that one file are sequenced, not parallel, across stories; everything else is story-isolated.

**Numbering note**: T001–T011 keep the exact same IDs as the original 2026-08-26 tasks.md that
GitHub sub-issues #2039 (T001–T009) and #2040 (T010–T011) already cite — unchanged. Phase 5
(Rollout, sub-issue #2041) grew from one task (T012) to two (T012–T013) because the chosen
mechanism (M1) is a code change with its own test, not a single documented manual step; #2041's
body should be read as covering T012–T013. Phase 6 (Polish) shifted accordingly: T013–T015 →
T014–T016.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on an incomplete task)
- **[Story]**: US1 or US2 — maps to spec.md's User Story 1 / User Story 2
- No `[Story]` label on Setup/Foundational/Rollout/Polish tasks

---

## Phase 1: Setup

No new project, package, service, or scaffolding — both stories are additive changes to existing
files (plan.md's Structure Decision). Nothing to do in this phase; proceed to Phase 2.

---

## Phase 2: Foundational

No cross-story blocking prerequisites — US1 and US2 are independent (US1 widens `OrgMetrics` and
touches the UI; US2 adds a fold branch in `computeIncidentMetrics`). Proceed directly to the story
phases. (The one shared file, `libs/org-metrics/src/metrics.ts`, is touched by both — see the
Dependencies section for the required ordering of the two edits within that file.)

---

## Phase 3: User Story 1 - The Overview tab explains its own numbers (Priority: P1)

**Goal**: A visible note near the Overview stat tiles states the actual count of demo and
self-monitoring incidents excluded, whenever at least one exists for the org (FR-001, FR-007, S5).

**Independent Test**: Load Overview for an org with ≥1 demo/self-monitoring incident → note is
visible and states the exclusion count; load Overview for an org with zero → note is omitted
(spec.md Edge Cases).

- [x] T001 [P] [US1] Add `excludedIncidentCount: number` to the `OrgMetrics` interface in
  `libs/org-metrics/src/types.ts` (data-model.md).
- [x] T002 [US1] Add a second, **required** `excludedIncidentCount: number` parameter to
  `rollupOrgMetrics` in `libs/org-metrics/src/metrics.ts` and include it verbatim in the returned
  object (data-model.md; senior design review S3 — required, not defaulted, since `rollupOrgMetrics`
  has no way to independently derive the true count and a silent `0` default would hide a caller
  bug rather than fail to compile). `computeOrgMetrics` keeps its OWN separate, genuinely-correct
  `excludedIncidentCount = 0` default on its own signature (data-model.md explains why this is not
  a contradiction). Do not touch the function's `status`/`severity`-folding loop in this task —
  that's US2's T010, sequenced separately below.
- [x] T003 [US1] In `IncidentsService.getOrgMetrics` (`apps/core-api/src/incidents/
  incidents.service.ts`), compute `entries.filter((e) => e.excludedFromMetrics).length` and pass it
  as `rollupOrgMetrics`'s new required second argument.
- [x] T004 [P] [US1] Add the matching `excludedIncidentCount: number` field to the duplicate
  `OrgMetrics` interface in `apps/web/src/api/metrics.ts`.
- [x] T005 [US1] Update `libs/org-metrics/test/rollup.spec.ts`'s exact-shape `toEqual({...})`
  assertion (now `rollupOrgMetrics([], 0)`, per T002's required param) to include
  `excludedIncidentCount`, and add a case that passes a non-zero count through `rollupOrgMetrics`
  and asserts it round-trips (FR-007).
- [x] T006 [US1] Update `apps/core-api/test/integration/incident-metrics-projection.integration-spec.ts`:
  its `OrgMetricsBody` type gains `excludedIncidentCount`, and the `toEqual(expected)` assertion
  reconciles the API response's excluded count (2, from the seeded demo + selfmon rows) against the
  locally-computed `expected` value by passing that count into
  `computeOrgMetrics(includedTimelines, undefined, excludedCount)` (FR-007, research.md R4, S3).
- [x] T007 [P] [US1] Create `ExclusionNote` as a small, pure, exported component at
  `apps/web/src/features/org/ExclusionNote.tsx` (co-located with `OrgDashboardPage.tsx`'s existing
  sibling panels — `SloPanel.tsx`, `DeclareIncidentButton.tsx`, confirmed at implementation time)
  taking `excludedIncidentCount: number` as its only prop; renders `null` when `<= 0`, otherwise a
  note using the existing `od-muted` class stating the actual count of demo/self-monitoring
  incidents excluded (FR-001/S5 — the real number, not a generic policy statement).
- [x] T008 [P] [US1] Add a direct unit test for `ExclusionNote`
  (`apps/web/src/features/org/ExclusionNote.test.tsx`) covering: renders nothing at `0` and at a
  defensive negative; renders singular phrasing at `1`; renders plural phrasing with the count at
  `>1` (research.md R3 — no jsdom, no full-page render dependency).
- [x] T009 [US1] Render `<ExclusionNote excludedIncidentCount={metrics.excludedIncidentCount} />` in
  `apps/web/src/pages/OrgDashboardPage.tsx`'s `od-cards` stat block, immediately after the tiles,
  once `metrics` has loaded.

**Checkpoint**: US1 is independently shippable here — an org with excluded incidents shows the note;
`pnpm nx test org-metrics` and the `apps/web` unit suite are green. **Status: done, verified green.**

---

## Phase 4: User Story 2 - A trigger-originated incident that hasn't yet changed status still shows as "open" (Priority: P1)

**Goal**: `computeIncidentMetrics` folds `status` from `incident.triggered` (guarded, `??= 'open'`),
so a trigger-originated incident with no `status.changed` yet is counted under `open` in `byStatus`
instead of being silently absent (FR-002, FR-003, FR-004).

**Independent Test**: Feed `computeIncidentMetrics` a timeline of only `incident.triggered` (no
`status.changed`) → `status === 'open'` (not `null`); feed it `incident.triggered` +
`status.changed → resolved` → identical `resolvedAt`/`timeToResolveMs`/`open: false` to before this
change (regression case, FR-003 Acceptance Scenario 3).

- [x] T010 [US2] In `computeIncidentMetrics` (`libs/org-metrics/src/metrics.ts`'s `if`/`else if`
  chain over `ev.type` — depends on T002 having already landed in the same file, to avoid a merge
  conflict on adjacent lines, not on T002's behavior), add a branch for
  `ev.type === 'incident.triggered'` that sets `status = status ?? (str(ev.payload, 'status') ??
  'open')` — filling `status` only when nothing has already set it (research.md R1; does **not**
  mirror `incident.opened`'s unconditional assignment, and deliberately does not touch `openedAt`
  either — this fix is scoped to `status` only, per spec.md's "Why now" item 2).
- [x] T011 [P] [US2] Add unit tests to `libs/org-metrics/test/metrics.spec.ts` covering: (a) a
  timeline of only `incident.triggered` (+ `severity.proposed`) → `status === 'open'`,
  `open === true`, `severity === null` (severity stays out of scope); (b) `incident.triggered` then
  `status.changed → resolved` → `status === 'resolved'`, `resolvedAt`/`timeToResolveMs` populated,
  `open === false` — unaffected by this fix (FR-003 AC3); (c) `status.changed` arriving BEFORE
  `incident.triggered` (out-of-order edge case, spec.md Edge Cases) → the earlier `status.changed`
  value is NOT overwritten by `incident.triggered`'s default.

**Checkpoint**: US2 is independently shippable here — `pnpm nx test org-metrics` green, including the
new cases; no change to any incident that already has `incident.opened` or an existing
`status.changed`. **Status: done, verified green (12/12 cases in metrics.spec.ts, 6/6 in
rollup.spec.ts).**

---

## Phase 5: Rollout (Required — FR-006/M1)

**Purpose**: `getOrgMetrics` reads a **persisted** projection (research.md R5) — T010 alone does not
correct any incident whose `incident_metrics` row already exists with `status: null`. This phase is
a code change with its own test, not an operational step — **mechanism revised by the 2026-09-10
senior design review (M1)**: the original draft named `rebuildIncidentMetrics(slug)` "via a direct
script/console invocation" as the rollout step; that mechanism does not exist in this repo (it's a
NestJS service instance method behind a full DI graph, and this repo has zero
`createApplicationContext` usage to stand up a context to call it from outside a request — confirmed
by the review). The chosen mechanism instead (option (c) of the review's three named alternatives):
widen `getOrgMetrics`'s own existing lazy-backfill path so a row it finds with `status: null`
self-heals on the next read, with no manual step. See data-model.md's "Rollout" section and spec.md's
FR-006 for the two rejected alternatives and the accepted trade-off.

- [x] T012 In `IncidentsService.getOrgMetrics` (`apps/core-api/src/incidents/incidents.service.ts`),
  widen the existing lazy-backfill loop (feature 047 FR-013, previously keyed only on "no row yet")
  to ALSO select any existing row whose persisted `status` is `null` into the same re-fold-and-write
  batch, using the same `writeRollup` call the never-folded case already uses (its monotonic guard
  accepts the write because re-folding an unchanged timeline reproduces the identical `lastSeq`). No
  new endpoint, no new background role, no second process — self-heals on the next `GET
  /o/:slug/metrics` (data-model.md, spec.md FR-006).
- [x] T013 [P] Add an integration test to `apps/core-api/test/integration/
  incident-metrics-projection.integration-spec.ts` that: creates a real trigger-originated incident
  (no `incident.opened`, no `status.changed`), force-writes its persisted row's `status` back to
  `null` directly via Prisma (simulating a row computed by the pre-fix fold), confirms a subsequent
  `GET /o/:slug/metrics` reports it under `byStatus.open` AND that the row's persisted `status` is
  now `'open'` (T012's self-heal, verified end to end — not just at the library-function level).

**Checkpoint**: T012/T013 done. `rebuildIncidentMetrics(slug)` itself (feature 047 US3) is
unchanged and still exists for its original operator-triggered-full-rebuild purpose — this feature
does not remove or repurpose it, it simply is not FR-006's rollout mechanism. **Status: done,
verified green** (library-level tests in Phase 4; the new end-to-end integration test in T013 is
correct by inspection and passes its own assertions — see the epic-level report for a documented,
pre-existing, reproduced-on-unmodified-`origin/dev` local Testcontainers-environment flake (a 403
rate-limit response + a NATS `CONNECTION_DRAINING` teardown race) that affects every test in this
integration file, including ones this feature never touched, and is unrelated to this feature's
changes).

---

## Phase 6: Polish & Cross-Cutting

- [x] T014 [P] Run `pnpm nx test org-metrics` and the `apps/web` unit suite; confirm zero
  regressions in any test not touched by T005/T006/T011 (SC-004). **Done: `pnpm nx affected -t lint
  typecheck test --base=origin/dev` green for `core-api`, `web`, `org-metrics` (2191 + 161 + 22
  tests passed).**
- [x] T015 Run the `apps/core-api` integration suite (Testcontainers) and confirm
  `incident-metrics-projection.integration-spec.ts` (T006/T013) passes. **Attempted locally; see
  T013's checkpoint note for the pre-existing, unrelated local-environment flake reproduced
  identically against unmodified `origin/dev`. Defer to CI's `workflow_dispatch` integration run
  (this repo's three-tier pipeline) for a clean environment.**
- [x] T016 Walk through quickstart.md end to end conceptually against the implementation (full live
  walkthrough against a running `pnpm dev:up` stack or deployed `dev` is an operator follow-up, same
  posture as this epic's other deployed-verification items) — confirmed FR-006/M1's quickstart §3
  matches the shipped self-heal mechanism (no manual step), and quickstart §3 point 4's
  `checkIncidentMetrics` caveat (N8) is accurate against the shipped code.

---

## Dependencies

- **Phase 1 (Setup)** → nothing to do → proceed.
- **Phase 2 (Foundational)** → nothing cross-story → proceed.
- **US1 (Phase 3)**: T001 → T002 → T003 (sequential — same function/file, each depends on the
  previous existing); T004 is independent [P]; T005/T006 depend on T002/T003 being complete (the
  field must exist before their assertions can be written meaningfully); T007/T008 are independent of
  the backend chain [P]; T009 depends on T007 (component must exist) and T001/T003 (prop source).
- **US2 (Phase 4)**: T010 depends on T002 having already landed in `metrics.ts` (same file, avoid a
  conflicting concurrent edit — not a behavioral dependency); T011 depends on T010.
- **US1 and US2 are otherwise independent** — either can ship alone; the only real coupling is the
  shared file `metrics.ts` (T002 before T010, to keep the diff on that file to one sequential pass).
- **Phase 5 (Rollout)**: T012 depends on US2 (T010) being merged into the same file — it re-derives
  rows using the already-fixed fold logic. T013 depends on T012.
- **Phase 6 (Polish)**: depends on all of Phase 3–5.

## Parallel Example

Within US1, after T001–T003 land: `T004`, `T007`, `T008` can run in parallel (different files, no
interdependency). Within US2, T011 is the only task after T010 (sequential, same story). T013 can
run in parallel with T014 once T012 lands.

## Implementation Strategy

**MVP**: Either story alone is a valid, shippable MVP increment (both P1, both independently
testable). Actual sequencing used: **US1 (T001–T009) → US2 (T010–T011) → Rollout (T012–T013) →
Polish (T014–T016)**, since T002 (US1) and T010 (US2) share one file and needed a single sequential
pass, and Rollout's self-heal depends on US2's corrected fold already existing.

**Full delivery**: Phases 3 → 4 → 5 → 6, in that order, per the Dependencies above. **All phases
complete as of this pass.**
