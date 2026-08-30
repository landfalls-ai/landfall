# Implementation Plan: Org Dashboard Metrics — Explain the Filter, Stop Undercounting Trigger-Originated Incidents

**Branch**: `20260826-org-metrics-clarity` | **Date**: 2026-08-26 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260826-org-metrics-clarity/spec.md`

## Summary

Two independent, additive fixes to the org Overview dashboard, plus one required rollout step: (1) a
visible disclosure note next to the existing MTTR/MTTA/Open/Resolved/Total stat tiles
(`apps/web/src/pages/OrgDashboardPage.tsx`, as a small extracted component) stating that demo and
self-monitoring incidents are excluded from the totals, driven by a new `excludedIncidentCount`
field on `OrgMetrics`; (2) a new branch in `computeIncidentMetrics`
(`libs/org-metrics/src/metrics.ts`) that folds `status ??= 'open'` from `incident.triggered` —
mirroring the guard `apps/core-api/src/incidents/incident-events.ts`'s sibling `applyEvent` fold
already uses for the same gap (feature 040) — so a trigger-originated incident that hasn't yet
received a `status.changed` shows as `open` in `byStatus` instead of being silently absent; (3)
because `getOrgMetrics` reads a **persisted** projection table, not a live fold, the rollout MUST
also re-derive already-existing rows via the existing `rebuildIncidentMetrics(slug)` method
(FR-006) — the code fix alone does not correct data that already exists. No new services, event
types, endpoints, or database migrations; the `OrgMetrics` response shape gains one additive field
(see data-model.md).

## Technical Context

**Language/Version**: TypeScript (NestJS backend / React frontend), matching the rest of the
monorepo.
**Primary Dependencies**: None new. `libs/org-metrics` (pure functions, already a dependency of
`apps/core-api`'s metrics endpoint); `apps/web`'s existing `OrgDashboardPage.tsx` + design-system
(`ds`) components.
**Storage**: N/A — both fixes are reads over the existing event-sourced timeline; no schema change.
**Testing**: Jest. `libs/org-metrics/test/metrics.spec.ts` for the fold fix;
`libs/org-metrics/test/rollup.spec.ts` and `apps/core-api/test/integration/
incident-metrics-projection.integration-spec.ts` both need updating for the new `OrgMetrics` field
(both assert an exact shape today — see research.md B1/B2); the disclosure note ships as a small
extracted, exported component with its own direct unit test (no jsdom-dependent full-page render —
`apps/web/jest.config.ts` runs without jsdom and `OrgDashboardPage.tsx` itself is not directly
testable end-to-end the way a smaller presentational component is).
**Target Platform**: Existing web app (`apps/web`) + `core-api`'s org-metrics read path — no new
platform surface.
**Project Type**: Web application (existing monorepo structure: `apps/web` frontend +
`libs/org-metrics` shared library consumed by `apps/core-api`).
**Performance Goals**: N/A — no new query path; the fold change adds one `if` branch (the function
uses an `if`/`else if` chain, not a `switch`) evaluated per event during an already-existing
per-incident timeline fold. The one-time rebuild (FR-006) reuses `rebuildIncidentMetrics`'s existing
batching (`METRICS_BACKFILL_BATCH_SIZE`), run manually, never on a request path.
**Constraints**: FR-003 (byte-identical output for any incident that already has `incident.opened`,
or that already received a `status.changed` before this fix) is the binding constraint on the fold
change — additive-only for the untouched-`status` case.
**Scale/Scope**: Five production files touched (`libs/org-metrics/src/metrics.ts`,
`libs/org-metrics/src/types.ts`, `apps/web/src/api/metrics.ts`,
`apps/core-api/src/incidents/incidents.service.ts`, `apps/web/src/pages/OrgDashboardPage.tsx` +
one new extracted component file), plus two existing test files that need updating for the shape
change (not just extending) and one new test file for the extracted component.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: N/A — no infrastructure component is being built; this is a bug fix
  and a UI disclosure addition entirely within Landfall's own differentiated core (the incident
  dashboard). PASS.
- **II. Security & Multi-Tenant Isolation**: No change to authz, tenant scoping, or data access
  paths — `computeIncidentMetrics` already operates on a single tenant's own timeline data passed in
  by its caller; this feature does not touch how that data is fetched or scoped. PASS.
- **III. Scale & Statelessness**: No new state, no new service. `computeIncidentMetrics` remains a
  pure function; the UI note is derived from data already fetched for the existing stat tiles (no
  new request). PASS.
- **IV. Event-Sourced Truth & Auditability**: Strengthens this principle — the fix makes the
  projection (`computeIncidentMetrics`) agree with the event log for `incident.triggered`-originated
  incidents instead of silently dropping information the log already contains. No new event types;
  reads only. PASS.
- **V. Human-in-the-Loop**: N/A for the code fix itself (read/display only, no incident state is
  mutated). FR-006's one-time rebuild is a **read-model re-derivation** from the already-authoritative
  event log (not a mutation of tenant/incident state, and not itself state-changing in the
  approval-gate sense), but is still run manually by a person as a deliberate post-deploy step
  (reusing the existing `rebuildIncidentMetrics(slug)` method) rather than auto-triggered — consistent
  with this principle's spirit even though it isn't the kind of action the gate is aimed at. PASS.
- **VI. Monorepo & Framework Discipline**: Stays within the existing `libs/org-metrics` +
  `apps/web` structure; no new service, no bespoke framework substitute. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: This plan follows specify → plan → tasks; FR-003/SC-004
  require existing `computeIncidentMetrics`/`rollupOrgMetrics` test coverage to be updated (not just
  left passing) for the new field, and Phase 1 adds targeted new unit tests for the
  `incident.triggered` case per the spec's Acceptance Scenarios. PASS.
- **Integration Documentation gate** (constitution v1.5.0, five-item Development Workflow & Quality
  Gates "Integration requirements" list): N/A — this feature adds no new externally-facing
  integration (telemetry source, cloud account type, comms provider, etc.); it fixes how
  already-connected trigger sources are counted. No docs/discovery/triggering/architecture/
  local-runnability FRs apply.

No violations. Complexity Tracking is not needed.

## Project Structure

### Documentation (this feature)

```text
specs/20260826-org-metrics-clarity/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
└── tasks.md              # Phase 2 output (/speckit-tasks — not created by this command)
```

No `contracts/` directory: `GET /o/:slug/metrics` has no OpenAPI/DTO-decorated contract today
(confirmed — the controller returns the plain `OrgMetrics` interface with no `@ApiProperty`-decorated
class, and it's absent from `apps/core-api/src/openapi.ts`), so there is nothing published to keep in
sync; the response shape does gain one additive field (`excludedIncidentCount` — see data-model.md),
tracked here and in FR-007 instead.

### Source Code (repository root)

```text
libs/org-metrics/
├── src/
│   ├── metrics.ts    # computeIncidentMetrics — add incident.triggered status ??= 'open' branch
│   │                 # (FR-002/003/004); rollupOrgMetrics — add excludedIncidentCount param (FR-007)
│   ├── exclusion.ts   # isExcludedFromMetrics — read only, unchanged (FR-005)
│   └── types.ts       # OrgMetrics — add excludedIncidentCount: number (FR-007)
└── test/
    ├── metrics.spec.ts   # existing suite (confirmed) — extend with incident.triggered cases
    └── rollup.spec.ts    # existing suite (confirmed) — its exact-shape toEqual() MUST be updated
                           # for the new field, not left to fail (FR-007)

apps/core-api/src/incidents/
└── incidents.service.ts  # getOrgMetrics — pass entries.filter(e => e.excludedFromMetrics).length
                           # into rollupOrgMetrics (FR-007); no other change

apps/core-api/test/integration/
└── incident-metrics-projection.integration-spec.ts  # existing exact-shape toEqual() MUST be
                                                       # updated for the new field (FR-007)

apps/web/src/
├── pages/OrgDashboardPage.tsx          # od-cards stat block — render the extracted note (FR-001)
├── api/metrics.ts                       # OrgMetrics — add excludedIncidentCount: number (FR-007)
└── features/org-dashboard/              # NEW directory (or co-located with OrgDashboardPage.tsx —
    ├── ExclusionNote.tsx                # confirmed at task time) — small, pure, exported component
    └── ExclusionNote.test.tsx           # NEW — direct unit test, no full-page render dependency
```

**Structure Decision**: Existing monorepo layout, two existing libraries/apps
(`libs/org-metrics`, `apps/web`), plus `apps/core-api`'s existing `IncidentsService` — no new
project, package, or service. Both fixes are localized additions to files that already own this
exact responsibility (the metrics fold; the stat-tile render), per the "reuse over build"
instruction in this feature's planning input; the one new file (`ExclusionNote.tsx`) exists only
because `OrgDashboardPage.tsx`'s own render is not independently unit-testable (see Testing above).

## Complexity Tracking

*No violations — table omitted.*
