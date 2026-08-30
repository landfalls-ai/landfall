# Implementation Plan: Org Dashboard Metrics — Trigger-Incident Status Fold + Exclusion Explainer

**Branch**: `20260830-172037-org-metrics-trigger-gap` | **Date**: 2026-08-30 | **Spec**: `spec.md`
**Input**: Feature specification from `specs/20260830-172037-org-metrics-trigger-gap/spec.md`

## Summary

Two independently-shippable, source-verified fixes for GitHub issue #1444. **US1**: add an
`incident.triggered` case to `computeIncidentMetrics` (`libs/org-metrics/src/metrics.ts`) that
defaults `status` to `"open"` when unset — the exact fold `incident-events.ts::applyEvent` already
does for the sibling incident-state projection (feature 040, T006a) — so a trigger-created incident
that is later resolved via `status.changed` is finally counted as resolved instead of open forever,
and appears in `byStatus`. Severity stays untouched (`severity.proposed` is never promoted — see
spec.md FR-003 and Assumptions). **US2**: add a short static explanatory note to the Overview tab
(`apps/web/src/pages/OrgDashboardPage.tsx`) stating that demo/self-monitoring incidents are
excluded from the stat tiles, so admins don't read the Overview/Incidents count mismatch as broken
data.

## Technical Context

**Language/Version**: TypeScript (Node.js, NestJS backend / React frontend — this repo's standard
stack, no new language).
**Primary Dependencies**: None added. `libs/org-metrics` (pure fold library, already a dependency
of `apps/core-api`); `apps/web`'s existing React/Vite toolchain.
**Storage**: N/A — pure fold logic over already-loaded timeline events; no schema change, no new
persisted field. `incident_metrics` (feature 047's projection table) needs no migration — it stores
the *output* of the fold (`status`/`open`/etc. as plain columns), which already accepts any string
`computeIncidentMetrics` produces today.
**Testing**: Jest (`libs/org-metrics/test/metrics.spec.ts`, `apps/core-api` unit/integration
suites, `apps/web` component tests) — this repo's existing per-project test runners via Nx.
**Target Platform**: Existing `core-api` service + `web` SPA — no new deployable, no new route.
**Project Type**: Web application (monorepo: NestJS backend + React frontend, per this repo's
existing Option 2 structure).
**Performance Goals**: N/A — a pure fold over already-in-memory events (US1) and static JSX text
(US2); no new query, no new network round-trip (FR-006).
**Constraints**: FR-002/FR-003/FR-007 — additive-only fold change; zero behavior change for any
timeline/org this feature doesn't target.
**Scale/Scope**: One new `switch` case in one pure function (~6 lines); one new short JSX element
in one existing page component. No new entities, no new API surface.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design — no changes below.*

- **Principle IV (event-sourced truth)**: PASS. This feature reads the existing timeline more
  completely — it adds a fold case for an event type (`incident.triggered`) that already exists on
  the stream — it does not add a new event type, mutate the stream, or introduce a second source of
  truth. `incident_metrics` remains a derived projection, refreshed the same way it always was.
- **Principle V (human-in-the-loop)**: PASS, and actively preserved by FR-003: this feature
  deliberately does NOT promote `severity.proposed` to `severity` in the metrics fold, matching the
  precedent and rationale already established in `incident-events.ts`'s `incident.triggered` case.
  No agent proposal becomes a decision without a human/agent explicit `severity.changed`.
- **Buy/adopt over build**: N/A — this is a same-shape, in-house fold fix mirroring an existing
  in-house precedent; no infra/plumbing decision is in scope.
- **Security / multi-tenant isolation**: PASS, unaffected. `getOrgMetrics` already runs inside
  `withTenant`; this feature changes none of that — it only changes what one pure function returns
  for a given set of already-tenant-scoped events.
- **Monorepo/NestJS**: PASS — no new app/service; changes land inside an existing `libs/` package
  and an existing `apps/web` page component.
- **Test-backed delivery**: PASS — see tasks.md; new unit tests for the added fold case, a
  regression assertion that unaffected cases are byte-identical, and a component/manual check for
  the new UI note.
- **Integration Documentation gate (constitution v1.1.0/v1.2.0)**: N/A — no new integration,
  provider, or externally-facing capability is added; this is an internal correctness fix to an
  existing, already-documented feature (019b org metrics).

No violations. Complexity Tracking table omitted (nothing to justify).

## Project Structure

### Documentation (this feature)

```text
specs/20260830-172037-org-metrics-trigger-gap/
├── plan.md              # This file
├── research.md          # Phase 0 output — senior design review record
├── spec.md              # Feature spec
└── tasks.md             # Phase 2 output (/speckit-tasks)
```

### Source Code (repository root)

```text
libs/org-metrics/
├── src/
│   └── metrics.ts        # US1: add `incident.triggered` fold case
└── test/
    └── metrics.spec.ts   # US1: new test cases

apps/core-api/
└── test/
    └── integration/       # US1 (optional, if a suitable existing suite covers org metrics
                            # end-to-end): live-trigger-path regression assertion

apps/web/
└── src/pages/
    └── OrgDashboardPage.tsx   # US2: add the static explanatory note near the stat tiles
```

**Structure Decision**: Web application layout already in place (`apps/core-api` backend,
`apps/web` frontend, shared logic in `libs/`). Both fixes land inside existing files in their
existing locations — no new directory, no new project.

## Complexity Tracking

*No Constitution Check violations — table intentionally omitted.*
