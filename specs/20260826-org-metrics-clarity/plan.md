# Implementation Plan: Org Dashboard Metrics — Explain the Filter, Stop Undercounting Trigger-Originated Incidents

**Branch**: `20260826-org-metrics-clarity` | **Date**: 2026-08-26 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260826-org-metrics-clarity/spec.md`

## Summary

Two independent, additive fixes to the org Overview dashboard: (1) a visible disclosure note next
to the existing MTTR/MTTA/Open/Resolved/Total stat tiles (`apps/web/src/pages/OrgDashboardPage.tsx`)
stating that demo and self-monitoring incidents are excluded from the totals, whenever the org has
at least one such incident; (2) a one-case addition to `computeIncidentMetrics`
(`libs/org-metrics/src/metrics.ts`) that folds `status` from `incident.triggered` the same way it
already folds `status` from `incident.opened` — mirroring a fix `apps/core-api/src/incidents/
incident-events.ts`'s sibling state-projection fold already made for the same gap (feature 040).
No new services, event types, endpoints, or migrations; both changes are pure reads/rendering over
existing data.

## Technical Context

**Language/Version**: TypeScript (NestJS backend / React frontend), matching the rest of the
monorepo.
**Primary Dependencies**: None new. `libs/org-metrics` (pure functions, already a dependency of
`apps/core-api`'s metrics endpoint); `apps/web`'s existing `OrgDashboardPage.tsx` + design-system
(`ds`) components.
**Storage**: N/A — both fixes are reads over the existing event-sourced timeline; no schema change.
**Testing**: Jest (`libs/org-metrics`'s existing unit suite for `computeIncidentMetrics`; `apps/web`
component-level tests, matching how `OrgDashboardPage.tsx`'s existing renders are tested).
**Target Platform**: Existing web app (`apps/web`) + `core-api`'s org-metrics read path — no new
platform surface.
**Project Type**: Web application (existing monorepo structure: `apps/web` frontend +
`libs/org-metrics` shared library consumed by `apps/core-api`).
**Performance Goals**: N/A — no new query path; the fold change adds one `switch` case evaluated
per event during an already-existing per-incident timeline fold.
**Constraints**: FR-003 (byte-identical output for any incident that already has `incident.opened`)
is the binding constraint — the fix must be additive-only for the `incident.triggered`-only case.
**Scale/Scope**: Two files touched at the core of the fix
(`libs/org-metrics/src/metrics.ts`, `apps/web/src/pages/OrgDashboardPage.tsx`), plus their existing
test files.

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
- **V. Human-in-the-Loop**: N/A — no state-changing action is introduced; both changes are read/
  display only. PASS.
- **VI. Monorepo & Framework Discipline**: Stays within the existing `libs/org-metrics` +
  `apps/web` structure; no new service, no bespoke framework substitute. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: This plan follows specify → plan → tasks; FR-003/SC-004
  require existing `computeIncidentMetrics` test coverage to stay green, and Phase 1 adds targeted
  new unit tests for the `incident.triggered` case per the spec's Acceptance Scenarios. PASS.
- **Integration Documentation gate** (v1.2.0 constitution amendment): N/A — this feature adds no new
  externally-facing integration (telemetry source, cloud account type, comms provider, etc.); it
  fixes how already-connected trigger sources are counted. No docs/discovery/triggering/architecture
  FRs apply.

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

No `contracts/` directory: this feature adds no new API endpoint, event type, or external
interface — `GET /o/:slug/metrics`'s existing response shape (`OrgMetrics`/`IncidentMetrics`) is
unchanged; only the *values* it returns for `status`/`openIncidents`/`resolvedIncidents`/`byStatus`
change for trigger-originated incidents, and the UI gains a client-only disclosure note.

### Source Code (repository root)

```text
libs/org-metrics/
├── src/
│   ├── metrics.ts         # computeIncidentMetrics — add incident.triggered status fold (FR-002/003/004)
│   ├── exclusion.ts        # isExcludedFromMetrics — read only, unchanged (FR-005)
│   └── types.ts            # IncidentMetrics/OrgMetrics — unchanged shape
└── test/
    └── metrics.spec.ts      # existing suite (confirmed) — extend with incident.triggered cases

apps/web/src/pages/
├── OrgDashboardPage.tsx      # od-cards stat block — add disclosure note (FR-001)
└── OrgDashboardPage.test.tsx  # NEW — no page-level test exists today; follows the
                                # apps/web/src/features/grandbo/GrandboPage.test.tsx precedent
                                # for a full-page render test (confirmed in research.md)
```

**Structure Decision**: Existing monorepo layout, two existing libraries/apps
(`libs/org-metrics`, `apps/web`) — no new project, package, or directory. Both changes are localized
additions to files that already own this exact responsibility (the metrics fold; the stat-tile
render), per the "reuse over build" instruction in this feature's planning input.

## Complexity Tracking

*No violations — table omitted.*
