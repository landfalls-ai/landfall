# Tasks: Org Dashboard Metrics — Explain the Filter, Stop Undercounting Trigger-Originated Incidents

**Input**: Design documents from `/specs/20260826-org-metrics-clarity/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md

**Tests**: Included — the spec's Acceptance Scenarios are directly testable and FR-003/FR-007/SC-004
explicitly require existing test coverage to be updated, not just extended.

**Organization**: Two independently-shippable P1 stories (see plan.md's Constitution Check — neither
depends on the other's code). Both touch `libs/org-metrics/src/metrics.ts`, so tasks in that one file
are sequenced, not parallel, across stories; everything else is story-isolated.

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

**Goal**: A visible note near the Overview stat tiles states that demo and self-monitoring incidents
are excluded, whenever at least one exists for the org (FR-001, FR-007).

**Independent Test**: Load Overview for an org with ≥1 demo/self-monitoring incident → note is
visible and states the exclusion; load Overview for an org with zero → note is omitted or phrased as
a standing policy (spec.md Edge Cases).

- [ ] T001 [P] [US1] Add `excludedIncidentCount: number` to the `OrgMetrics` interface in
  `libs/org-metrics/src/types.ts` (data-model.md).
- [ ] T002 [US1] Add a second, optional `excludedIncidentCount = 0` parameter to `rollupOrgMetrics`
  in `libs/org-metrics/src/metrics.ts` and include it verbatim in the returned object (data-model.md;
  do not touch the function's `status`/`severity`-folding loop in this task — that's US2's T009,
  sequenced separately below).
- [ ] T003 [US1] In `IncidentsService.getOrgMetrics` (`apps/core-api/src/incidents/
  incidents.service.ts`, around lines 776-777), compute `entries.filter((e) =>
  e.excludedFromMetrics).length` and pass it as `rollupOrgMetrics`'s new second argument.
- [ ] T004 [P] [US1] Add the matching `excludedIncidentCount: number` field to the duplicate
  `OrgMetrics` interface in `apps/web/src/api/metrics.ts`.
- [ ] T005 [US1] Update `libs/org-metrics/test/rollup.spec.ts`'s exact-shape `toEqual({...})`
  assertion(s) (around lines 22-32) to include `excludedIncidentCount`, and add a case that passes a
  non-zero count through `rollupOrgMetrics` and asserts it round-trips (FR-007).
- [ ] T006 [US1] Update `apps/core-api/test/integration/incident-metrics-projection.integration-spec.ts`:
  its `OrgMetricsBody` type (~lines 12-20) gains `excludedIncidentCount`, and the `toEqual(expected)`
  assertion at line ~143 must reconcile the API response's excluded count (2, from the seeded demo +
  selfmon rows at lines ~104-110) against the locally-computed `expected` value — either by passing
  the same count into the local `computeOrgMetrics`/`rollupOrgMetrics` call, or by asserting the new
  field separately from the rest via a destructured comparison (FR-007, research.md R4).
- [ ] T007 [P] [US1] Create `ExclusionNote` as a small, pure, exported component (file location per
  plan.md's Project Structure — e.g. `apps/web/src/features/org-dashboard/ExclusionNote.tsx` or
  co-located with `OrgDashboardPage.tsx`, confirmed at implementation time) taking
  `excludedIncidentCount: number` as its only prop; renders `null` when `0`, otherwise a note using
  the existing `od-muted` class (`OrgDashboardPage.tsx` lines 144/306/331/467/518) stating that demo
  and self-monitoring incidents are excluded from the displayed totals (FR-001).
- [ ] T008 [P] [US1] Add a direct unit test for `ExclusionNote` (e.g. `ExclusionNote.test.tsx`,
  same directory) covering: renders nothing at `0`; renders the exclusion text at `1`; renders at
  `>1` (research.md R3 — no jsdom, no full-page render dependency).
- [ ] T009 [US1] Render `<ExclusionNote excludedIncidentCount={metrics.excludedIncidentCount} />` in
  `apps/web/src/pages/OrgDashboardPage.tsx`'s `od-cards` stat block (near lines 433-443), after
  `metrics` has loaded.

**Checkpoint**: US1 is independently shippable here — an org with excluded incidents shows the note;
`pnpm nx test org-metrics` and the `apps/web` unit suite are green.

---

## Phase 4: User Story 2 - A trigger-originated incident that hasn't yet changed status still shows as "open" (Priority: P1)

**Goal**: `computeIncidentMetrics` folds `status` from `incident.triggered` (guarded, `??= 'open'`),
so a trigger-originated incident with no `status.changed` yet is counted under `open` in `byStatus`
instead of being silently absent (FR-002, FR-003, FR-004).

**Independent Test**: Feed `computeIncidentMetrics` a timeline of only `incident.triggered` (no
`status.changed`) → `status === 'open'` (not `null`); feed it `incident.triggered` +
`status.changed → resolved` → identical `resolvedAt`/`timeToResolveMs`/`open: false` to before this
change (regression case, FR-003 Acceptance Scenario 3).

- [ ] T010 [US2] In `computeIncidentMetrics` (`libs/org-metrics/src/metrics.ts`'s `if`/`else if`
  chain over `ev.type`, ~lines 54-72 — depends on T002 having already landed in the same file, to
  avoid a merge conflict on adjacent lines, not on T002's behavior), add a branch for
  `ev.type === 'incident.triggered'` that sets `status = status ?? (str(ev.payload, 'status') ??
  'open')` — filling `status` only when nothing has already set it (research.md R1; do **not**
  mirror `incident.opened`'s unconditional assignment two lines above).
- [ ] T011 [P] [US2] Add unit tests to `libs/org-metrics/test/metrics.spec.ts` covering: (a) a
  timeline of only `incident.triggered` → `status === 'open'`, `open === true`; (b)
  `incident.triggered` then `status.changed → resolved` → `status === 'resolved'`,
  `resolvedAt`/`timeToResolveMs` populated, `open === false` — identical shape to an equivalent
  `incident.opened`-based timeline; (c) `incident.triggered` arriving after a `status.changed` that
  already set `status` (out-of-order edge case, spec.md Edge Cases) → the later `status.changed`
  value is NOT overwritten by `incident.triggered`'s default.

**Checkpoint**: US2 is independently shippable here — `pnpm nx test org-metrics` green, including the
new cases; no change to any incident that already has `incident.opened` or an existing
`status.changed`.

---

## Phase 5: Rollout (Required — FR-006)

**Purpose**: `getOrgMetrics` reads a **persisted** projection (research.md R5) — T010 alone does not
correct any incident whose `incident_metrics` row already exists with `status: null`. This phase is
an operational step, not a code change, and MUST happen as part of shipping US2, not be silently
skipped.

- [ ] T012 Document (already done in quickstart.md §3) and, at deploy time, execute one invocation of
  the existing `IncidentsService.rebuildIncidentMetrics(slug)` (no `incidentId` — rebuilds every
  incident in the tenant) per affected tenant, run manually against the target environment
  (post-deploy, not on any request path) — the same reused method feature 047 already ships, no new
  endpoint. On `dev`, run it for org `landfall` to verify against the exact data issue #1444 was
  filed against.

---

## Phase 6: Polish & Cross-Cutting

- [ ] T013 [P] Run `pnpm nx test org-metrics` and the `apps/web` unit suite; confirm zero regressions
  in any test not touched by T005/T006/T011 (SC-004).
- [ ] T014 Run the `apps/core-api` integration suite (Testcontainers —
  `pnpm nx run-many -t test:integration`, or CI's `workflow_dispatch`) and confirm
  `incident-metrics-projection.integration-spec.ts` (T006) passes.
- [ ] T015 Walk through quickstart.md end to end on a local `pnpm dev:up` stack (all four sections),
  including the required rollout step (T012) against a local/dev incident set.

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
  shared file `metrics.ts` (T002 before T010, to keep the diff on that file to one sequential pass)
  and the shared test file boundary (none — `rollup.spec.ts` is US1-only, `metrics.spec.ts` is
  US2-only).
- **Phase 5 (Rollout)**: T012 depends on US2 (T010) being deployed — it re-derives rows using the
  already-fixed fold logic.
- **Phase 6 (Polish)**: depends on all of Phase 3–5.

## Parallel Example

Within US1, after T001–T003 land: `T004`, `T007`, `T008` can run in parallel (different files, no
interdependency). Within US2, T011 is the only task after T010 (sequential, same story).
`T013` can run in parallel with reviewing T012's rollout output, but not before T010/T014 land.

## Implementation Strategy

**MVP**: Either story alone is a valid, shippable MVP increment (both P1, both independently
testable). If sequencing one first: **US2 before US1** is the natural order, since US1's disclosure
note is purely explanatory (reduces confusion about existing behavior) while US2 fixes a real data
gap that Phase 5's rollout step then needs to act on — shipping US2 + Phase 5 first gets the
underlying data correct before US1 makes the *remaining*, by-design exclusion legible.

**Full delivery**: Phases 3 → 4 → 5 → 6, in that order, per the Dependencies above.
