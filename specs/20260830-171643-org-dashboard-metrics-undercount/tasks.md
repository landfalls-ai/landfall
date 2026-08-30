# Tasks: Org Dashboard Metrics — Explain the Filter, Stop Undercounting Triggered Incidents

**Input**: Design documents from `/specs/20260830-171643-org-dashboard-metrics-undercount/`
**Prerequisites**: plan.md, spec.md, research.md

**Tests**: Requested explicitly by spec.md (FR-007, SC-001–SC-004 all name unit/render tests as the verification
mechanism) — included below, written before their corresponding implementation task.

**Organization**: Two independent P1 user stories (either can ship alone) plus one shared operational phase
(FR-008/SC-005) that only makes sense once both are merged. No Setup/Foundational phase — both stories touch
already-scaffolded libs/apps, nothing new to initialize.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on another unchecked task)
- **[Story]**: US1 (explanatory UI text) / US2 (fold fix) / REPAIR (FR-008, depends on US2)

---

## Phase 1: User Story 1 - Understand why Home and Incidents disagree (Priority: P1)

**Goal**: The Overview tab states, in plain language and unconditionally, that guided-demo and self-monitoring
incidents are excluded from the totals shown (FR-004/FR-005).

**Independent Test**: Render `OrgDashboardPage` synchronously (loading state) and confirm the explanatory text is
present — no metrics data, no backend change, needed.

### Tests for User Story 1

- [ ] T001 [P] [US1] In `apps/web/src/pages/OrgDashboardPage.test.tsx` (new file): add a `window.location` stub
  (via `Object.defineProperty(window, 'location', ...)` or equivalent) before the render call —
  `readTabFromUrl()` runs during the component's `useState` lazy initializer (`OrgDashboardPage.tsx:88-91,358`)
  and throws without one on this app's jsdom-less Jest setup (`apps/web/jest.config.ts`, `research.md` R1#4).
- [ ] T002 [US1] In the same file: `jest.mock('../api', ...)` covering every export `OrgDashboardPage`'s Overview
  branch and its children (`GuidedDemoPrompt`, `SloPanel`) call at render time — model on
  `apps/web/src/admin/BeaconSettings.test.tsx`'s wholesale-mock pattern, with the metrics query's promise
  constructed to never resolve (locks the synchronous loading state, matching every existing precedent in this
  app).
- [ ] T003 [US1] In the same file: write the failing assertion first — `renderToStaticMarkup` of
  `<OrgDashboardPage .../>` (wrapped in whatever `QueryClientProvider`/router context the existing page needs,
  per `GrandboPage.test.tsx`'s wrapper shape) `.toContain`s the new explanatory copy from T004. Confirm this
  fails before T004 lands (no such text exists yet).

### Implementation for User Story 1

- [ ] T004 [US1] In `apps/web/src/pages/OrgDashboardPage.tsx`: add a small, always-rendered block of plain-language
  text inside the `tab === 'overview'` branch, **before** the `metricsQuery.isLoading`/`{metrics && (...)}`
  conditionals (e.g. immediately after `<GuidedDemoPrompt slug={slug} />`) — FR-004/FR-005 require this be
  reachable without the metrics query resolving. Wording: plain language ("guided-demo and Landfall
  self-monitoring incidents are excluded from these totals"), not the raw `demo.marked`/`selfmon.marked` event
  names (research.md R1#5). Either a persistent inline caption or a `title="..."` tooltip on/near the stat block
  is acceptable (FR-004) — match this page's existing `title="..."` pattern on `IncidentRow`'s `<Badge>` elements
  (`OrgDashboardPage.tsx:187,214`) if choosing the tooltip form.
- [ ] T005 [US1] Confirm T003's test now passes; confirm it still passes with `metricsQuery` mocked to actually
  resolve (i.e. the text doesn't disappear once real data loads) if that's feasible under this test setup —
  otherwise document why only the loading-state assertion is reachable (research.md R1#4's limitation).

**Checkpoint**: User Story 1 is independently shippable — no backend change, no dependency on Phase 2/3.

---

## Phase 2: User Story 2 - Triggered incidents get a real status in the breakdown (Priority: P1)

**Goal**: `computeIncidentMetrics` folds `incident.triggered` the same way `incident-events.ts` does for
`status` (default to `'open'` when unset), and explicitly does not for `severity` (FR-001/FR-002).

**Independent Test**: Unit-test `computeIncidentMetrics` directly with a synthetic timeline — no UI, no database.

### Tests for User Story 2

- [ ] T006 [P] [US2] In `libs/org-metrics/test/metrics.spec.ts`: add a case — timeline `[{type:
  'incident.triggered', occurredAt: ..., payload: {source: 'cloudwatch', ...}}]` (no `incident.opened`) — asserts
  `computeIncidentMetrics(...).status === 'open'` and `.severity === null` (SC-002/SC-003, spec.md Acceptance
  Scenarios 1 and 3). This MUST fail against the current implementation before T008 lands.
- [ ] T007 [P] [US2] In the same file: add a case — the same timeline plus a later `status.changed` (e.g. to
  `'archived'`) — asserts the later status wins over the `incident.triggered` default (spec.md Acceptance
  Scenario 2; mirrors the existing fill-when-unset-only semantics `incident-events.ts:251` already has). Also add
  a case confirming a timeline that already has `incident.opened` before any `incident.triggered` keeps its
  `incident.opened`-derived status unchanged (Edge Cases — the new case must never override an already-set
  status).

### Implementation for User Story 2

- [ ] T008 [US2] In `libs/org-metrics/src/metrics.ts`'s `computeIncidentMetrics` loop: add an
  `else if (ev.type === 'incident.triggered')` branch (or fold into the existing `if`/`else if` chain) setting
  `status = status ?? 'open'` — fill-when-unset, never overriding an already-set status, and touching nothing
  else (no `severity` assignment — FR-002). Match `incident-events.ts:251`'s exact semantics, not a
  last-writer-wins assignment like the existing `incident.opened`/`status.changed` cases.
- [ ] T009 [US2] Run the full existing `libs/org-metrics` unit suite (`metrics.spec.ts`, `rollup.spec.ts`,
  `exclusion.spec.ts`) and confirm zero change in any existing assertion (SC-004; research.md R1#6 confirmed no
  existing case constructs an `incident.triggered` timeline today, so this should be a clean pass, not a
  reconciliation).

**Checkpoint**: User Story 2 is independently shippable at the library level. Its effect is invisible on any
already-running org's dashboard until Phase 3 below runs (FR-008) — this is expected, not a bug in this phase.

---

## Phase 3: Data repair + live verification (FR-008/SC-005)

**Purpose**: Make Phase 2's fix actually visible on real, already-existing org data — landing the code change
alone changes nothing an admin can see (research.md R1#3).

**Depends on**: Phase 2 merged/deployed to the target environment (`dev`).

- [ ] T010 [REPAIR] After this feature's code change reaches `dev`, run
  `IncidentsService.rebuildIncidentMetrics('landfall')` (or the equivalent targeted
  `DELETE FROM incident_metrics WHERE tenant_id = '<landfall's tenant id>'`, letting `getOrgMetrics`'s lazy
  backfill re-fold on the next read — both documented in
  `specs/047-scale-hardening-projections/quickstart.md`'s "Repair or rebuild" section) against the `landfall`
  org's tenant.
- [ ] T011 [REPAIR] Record, in the implementing PR's description: which repair mechanism was used (rebuild vs.
  delete-and-backfill), which environment(s) it was run against, and the org `landfall`'s `byStatus` breakdown
  before and after — this is SC-005's actual verification, not inferred from the unit-level fix. If a live check
  isn't feasible in this environment for some reason, that MUST be stated explicitly as a follow-up rather than
  silently marked done (matching this repo's established convention for live-verification tasks, e.g.
  `specs/20260830-170207-real-account-agent-gaps/tasks.md`'s Phase 2).
- [ ] T012 [REPAIR] Explicitly do NOT use `checkIncidentMetrics` as this verification's evidence — research.md
  R1#3 confirmed it is `lastSeq`-based and structurally cannot detect a fold-logic-only drift; use the actual
  `byStatus` numbers from T011 instead.

---

## Dependencies & Execution Order

- **Phase 1 (US1)** and **Phase 2 (US2)** are fully independent of each other — either can be implemented,
  tested, and shipped alone, in either order, or in parallel (different files: `apps/web/...` vs.
  `libs/org-metrics/...`).
- **Phase 3 (REPAIR)** depends on Phase 2 having shipped to the target environment — it is an operational step,
  not a code dependency, and does not block or get blocked by Phase 1.
- Within each phase, tests (T001-T003, T006-T007) are written and confirmed failing before their corresponding
  implementation task (T004, T008), per this repo's test-backed-delivery principle (Constitution VII).

## Parallel Example

```
# Phase 1 and Phase 2 can be worked in parallel (no shared files):
Task: "T001-T005 (US1) in apps/web/src/pages/OrgDashboardPage.tsx + .test.tsx"
Task: "T006-T009 (US2) in libs/org-metrics/src/metrics.ts + test/metrics.spec.ts"
```
