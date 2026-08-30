---
description: "Task list for org dashboard metrics — trigger-incident status fold + exclusion/archived explainer"
---

# Tasks: Org Dashboard Metrics — Trigger-Incident Status Fold + Exclusion/Archived Explainer

**Input**: Design documents from `specs/20260830-172037-org-metrics-trigger-gap/`
**Prerequisites**: plan.md, spec.md, research.md (all present; no data-model.md/contracts/ — no new
entities or API surface, per plan.md's Project Structure)

**Tests**: Included — spec.md requires them (SC-003, SC-004).

**Organization**: Grouped by user story. US1 (P1, UI note) has no dependency on US2 (P2, fold +
backfill) and vice versa — either can ship alone as a complete increment.

## Phase 1: Setup

- [ ] T001 Confirm `apps/web/project.json`'s `test` target and `libs/org-metrics/project.json`'s
  `test` target both run under this repo's standard `pnpm nx test <project>` — no new tooling
  needed (both already exist; this is a sanity check, not new setup).

---

## Phase 2: User Story 1 - Overview tab explains its totals (Priority: P1) 🎯 MVP

**Goal**: An admin reading the Overview tab's stat tiles can tell, without leaving the page, that
demo/self-monitoring incidents are excluded and that `archived` incidents count toward "Total" but
not "Resolved."

**Independent Test**: Load Overview for an org with a demo incident and an archived incident;
confirm the note is visible and states both facts (spec.md US1 Acceptance Scenarios 1-2).

### Implementation for User Story 1

- [ ] T002 [US1] In `apps/web/src/pages/OrgDashboardPage.tsx`, add a short, static explanatory
  note element immediately after the `od-cards` div containing the `Breakdown` blocks
  (`OrgDashboardPage.tsx:444-447`), stating: demo and self-monitoring incidents are excluded from
  these totals, and `archived` incidents count toward "Total" but not "Resolved" (still shown as
  "Open" here). Style it as a small muted caption consistent with this page's existing typographic
  conventions (match an existing small/secondary text style already used elsewhere on this page or
  its stylesheet — do not invent a new text style token). No new prop, no new query.
- [ ] T003 [P] [US1] Give the new note a stable `data-testid` (e.g.
  `overview-metrics-note`) so it can be targeted by a narrow test without mounting the rest of the
  page's data-fetching/router scaffolding (research.md Should-Fix B: `OrgDashboardPage` has no
  existing test and pulls in `useQuery`/`useInfiniteQuery`/router/`GuidedDemoPrompt`/`SloPanel` —
  do not make this task the page's first full render test).
- [ ] T004 [P] [US1] Add a narrow test asserting the note's presence and copy — either a small
  targeted render test for just the note's containing block if it can be isolated cheaply, or (if
  isolating it is not cheap given the page's scaffolding) a manual verification recorded in the PR
  description with a screenshot, per SC-001. Do not force a full-page component test into existence
  for this one static string (research.md Should-Fix B).

**Checkpoint**: User Story 1 ships independently — no dependency on User Story 2.

---

## Phase 3: User Story 2 - Trigger-incident status fold + backfill (Priority: P2)

**Goal**: A trigger-originated incident that never receives a `status.changed` folds to
`status: "open"` (not `null`) and appears in `byStatus`, for both newly-created and (via backfill)
pre-existing incidents.

**Independent Test**: Seed a timeline with only `incident.triggered` (no `status.changed`); confirm
`computeIncidentMetrics` returns `status: "open"`; run the backfill script against a tenant with
such an incident and confirm its persisted row updates (spec.md US2 Independent Test).

### Tests for User Story 2 (write first; must fail before implementation)

- [ ] T005 [P] [US2] In `libs/org-metrics/test/metrics.spec.ts`, add a test: a timeline with only
  `['incident.triggered', T(...), {}]` (no `incident.opened`, no `status.changed`) folds to
  `status: 'open'`, `open: true`, `resolvedAt: null`, `severity: null` — asserting FR-003 and, by
  its unchanged `open`/`resolvedAt`/`severity` assertions in the same test, FR-007/FR-005.
- [ ] T006 [P] [US2] In the same file, add a regression test: a timeline with `incident.opened`
  (status set) followed by `incident.triggered` still shows the `incident.opened` status
  unchanged — asserting FR-006 (earlier event wins; the trigger branch only fills an unset value).
- [ ] T007 [P] [US2] In the same file, add a regression test: a timeline with `incident.triggered`
  followed by `status.changed` to a resolved-like status folds exactly as it does today (status
  from `status.changed`, `open: false`, counted resolved) — a byte-identical-behavior assertion
  (FR-008) proving this feature changes nothing for a case that already worked.
- [ ] T008 [P] [US2] In the same file, add a test: a timeline with `incident.triggered` +
  `severity.proposed` (payload carrying a `severity` field, if `severity.proposed`'s payload shape
  includes one — check `triggers.service.ts`'s actual emission shape first) does NOT populate
  `IncidentMetrics.severity` — asserting FR-005 explicitly for this feature's own new branch (not
  just relying on the fact that `severity.proposed` was already an unhandled event type before this
  change).
- [ ] T009 [US2] Extend `apps/core-api/test/integration/incident-metrics-projection.integration-spec.ts`
  with a case seeding an `incident.triggered`-only timeline directly via Prisma (the technique its
  own FR-013 case at `:237-295` already demonstrates) and asserting `GET /o/:slug/metrics`'s
  `byStatus` includes it under `open` after either a new event append or an explicit
  `rebuildIncidentMetrics` call.

### Implementation for User Story 2

- [ ] T010 [US2] In `libs/org-metrics/src/metrics.ts`'s `computeIncidentMetrics` loop
  (`metrics.ts:54-72`), add an `else if (ev.type === 'incident.triggered')` branch after the
  existing `severity.changed` branch, setting `status = status ?? 'open'` against the loop-local
  `status` accumulator declared at `metrics.ts:50`. Do NOT introduce a `state` object or reducer
  shape — this is a loop-local mutation, matching the function's existing style. Makes T005-T008
  pass.
- [ ] T011 [US2] Add a code comment at the new branch (mirroring `incident-events.ts:227-246`'s own
  comment style) explaining: (a) why the default is needed (the trigger gateway never appends
  `incident.opened`), (b) that it mirrors `incident-events.ts::applyEvent`'s `incident.triggered`
  case behaviorally but not structurally (that function is a reducer; this one is a loop), and (c)
  why `severity.proposed` is deliberately not folded here either (Principle V precedent, per
  `incident-events.ts:242-246`).
- [ ] T012 [US2] Create a one-shot backfill script (`libs/org-metrics/scripts/backfill-incident
  -metrics.ts` or `apps/core-api/scripts/`, matching whichever this repo's Nx tooling makes runnable
  most simply — check an existing `libs/*/scripts` entry's `project.json` target wiring first and
  follow the same pattern) that: for every tenant (`organization` row), calls
  `IncidentsService.rebuildIncidentMetrics(slug)` and logs the returned rebuilt-count. No new HTTP
  route, no new schema (FR-004, research.md R7).
- [ ] T013 [P] [US2] Extend `apps/core-api/test/integration/incident-metrics-rebuild.integration
  -spec.ts` (or add a small new integration spec alongside it) to exercise the backfill script's
  core logic end-to-end: seed an `incident.triggered`-only incident with a stale/pre-fix-shaped
  persisted row (or simply seed it before the code change would apply, then run the script),
  confirm the post-script row shows `status: 'open'` in a subsequent `GET /o/:slug/metrics` call.
  Confirms SC-004.

**Checkpoint**: User Story 2 ships independently of User Story 1.

---

## Phase 4: Polish & Cross-Cutting

- [ ] T014 [P] Run `pnpm nx test org-metrics` and confirm 100% pass — pre-existing assertions in
  `metrics.spec.ts`/`rollup.spec.ts`/`exclusion.spec.ts` byte-identical, plus T005-T008 passing.
- [ ] T015 [P] Run the two extended/new integration specs (T009, T013) — record in the PR
  description that `integration` does not gate this PR (only runs on `dev` push /
  `workflow_dispatch` per this repo's three-tier pipeline), so this is a manual/pre-merge run, not
  a CI-enforced gate for this PR.
- [ ] T016 File the `DeclareIncidentButton` event-less-incident finding (research.md R8) as a new,
  plain GitHub issue (no `validated:accepted` label — leave that to `feature-validation`), and
  cross-link it from this feature's closing PR description.
- [ ] T017 PR description MUST state plainly (per spec.md's Scoping note) that this feature does
  NOT change `openIncidents`/`resolvedIncidents`/`bySeverity` classification semantics, and does
  NOT decide whether `archived` should get its own bucket — that remains an explicit, deferred
  operator decision, referenced from User Story 1's note.

---

## Dependencies & Execution Order

- **Setup (Phase 1)**: No dependencies.
- **User Story 1 (Phase 2)** and **User Story 2 (Phase 3)**: Both depend only on Setup; fully
  independent of each other (different files: `apps/web` vs `libs/org-metrics`/`apps/core-api`) —
  can be implemented in either order or in parallel.
- **Polish (Phase 4)**: Depends on whichever of Phase 2/3 is being closed out; T016/T017 apply
  regardless of which story(ies) this PR includes.

### Within User Story 2

- T005-T008 (tests) before T010 (implementation) — must fail first, then pass.
- T010 before T011 (comment describes the already-written code).
- T012 (backfill script) can proceed in parallel with T005-T011 — it depends only on
  `rebuildIncidentMetrics` already existing (it does, unchanged by this feature).
- T013 depends on T012.
- T009 depends on T010 (needs the real fold behavior to assert against).

## Parallel Example

```bash
# User Story 1 and User Story 2 can be staffed in parallel — different files:
Task: "US1: apps/web/src/pages/OrgDashboardPage.tsx note (T002-T004)"
Task: "US2: libs/org-metrics/src/metrics.ts fold + backfill script (T005-T013)"
```

## Implementation Strategy

### MVP First

User Story 1 alone (T002-T004) is a complete, independently-shippable increment that directly
answers the issue's core complaint with zero behavior-change risk. User Story 2 (T005-T013) can
follow as a second, smaller PR, or land in the same PR if convenient — they touch disjoint files
and neither depends on the other landing first.
