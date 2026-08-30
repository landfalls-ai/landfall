# Implementation Plan: Org Dashboard Metrics — Trigger-Incident Status Fold + Exclusion Explainer

**Branch**: `20260830-172037-org-metrics-trigger-gap` | **Date**: 2026-08-30 | **Spec**: `spec.md`
**Input**: Feature specification from `specs/20260830-172037-org-metrics-trigger-gap/spec.md`

## Summary

Revised after senior design review (`research.md` R5) found the first draft misdiagnosed its own
headline symptom — see spec.md's Scoping note. Two independently-shippable, source-verified fixes
for GitHub issue #1444, now correctly scoped. **US1 (P1)**: add a short static explanatory note to
the Overview tab (`apps/web/src/pages/OrgDashboardPage.tsx`) stating that (a) demo/self-monitoring
incidents are excluded from the stat tiles, and (b) `archived` incidents count toward "Total" but
not "Resolved" — a deliberate, already-documented policy (`incidentEnd.ts:5-9`), not a bug this
feature changes. **US2 (P2)**: add an `incident.triggered` branch to `computeIncidentMetrics`'s
existing fold loop (`libs/org-metrics/src/metrics.ts`) that defaults the loop-local `status`
accumulator to `"open"` when unset — mirroring the *behavior* of
`incident-events.ts::applyEvent`'s `incident.triggered` case (feature 040, T006a), expressed in
`metrics.ts`'s own for-loop/local-variable idiom (it is not a reducer — see research.md Must-Fix
4). This does not move any incident between open/resolved (that split is derived solely from
`resolvedAt`, untouched here); its only effect is populating `byStatus` for a trigger-created
incident that never received any `status.changed`. Includes a one-shot backfill script (FR-004)
since the persisted `incident_metrics` projection is not otherwise refreshed by a fold code change
alone. Severity stays untouched (`severity.proposed` is never promoted — FR-005).

## Technical Context

**Language/Version**: TypeScript (Node.js, NestJS backend / React frontend — this repo's standard
stack, no new language).
**Primary Dependencies**: None added. `libs/org-metrics` (pure fold library, already a dependency
of `apps/core-api`); `apps/web`'s existing React/Vite toolchain.
**Storage**: No schema change, no new persisted field — `incident_metrics` (feature 047's
projection table) stores the *output* of the fold as plain columns, which already accepts any
string `computeIncidentMetrics` produces today. However (corrected per research.md Must-Fix 3): the
fold *code* change alone does not refresh any already-persisted row — only a new timeline-event
append or a missing row triggers a re-fold. FR-004's one-shot backfill script is required for the
fix to be observable on existing data, not merely on incidents created after deploy.
**Testing**: Jest (`libs/org-metrics/test/metrics.spec.ts`, `apps/core-api` unit/integration
suites, `apps/web` component tests) — this repo's existing per-project test runners via Nx.
**Target Platform**: Existing `core-api` service + `web` SPA — no new deployable, no new route.
**Project Type**: Web application (monorepo: NestJS backend + React frontend, per this repo's
existing Option 2 structure).
**Performance Goals**: N/A — a pure fold over already-in-memory events (US1) and static JSX text
(US2); no new query, no new network round-trip (FR-006).
**Constraints**: FR-002/FR-003/FR-007 — additive-only fold change; zero behavior change for any
timeline/org this feature doesn't target.
**Scale/Scope**: One new `else if` branch (~3 lines) appended to `computeIncidentMetrics`'s existing
`for...of` loop (NOT a `switch` — the function has no switch statement; corrected per research.md
Must-Fix 4); one new short JSX element in one existing page component; one small standalone backfill
script. No new entities, no new API surface.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design — no changes below.*

- **Principle IV (event-sourced truth)**: PASS. This feature reads the existing timeline more
  completely — it adds a fold case for an event type (`incident.triggered`) that already exists on
  the stream — it does not add a new event type, mutate the stream, or introduce a second source of
  truth. `incident_metrics` remains a derived projection, refreshed the same way it always was.
- **Principle V (human-in-the-loop)**: PASS, and actively preserved by FR-005: this feature
  deliberately does NOT promote `severity.proposed` to `severity` in the metrics fold, matching the
  precedent and rationale already established in `incident-events.ts`'s `incident.triggered` case.
  No agent proposal becomes a decision without a human/agent explicit `severity.changed`. (Note:
  Principle V's own text is about approval gates before state-changing actions; invoking it here
  follows the code's own established extension of that spirit to read-model projections, per
  `incident-events.ts:242-246`'s comment — not a literal restatement of the principle's text.)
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
apps/web/
└── src/pages/
    └── OrgDashboardPage.tsx   # US1: add the static explanatory note near the stat tiles

libs/org-metrics/
├── src/
│   └── metrics.ts        # US2: add `incident.triggered` fold branch
└── test/
    └── metrics.spec.ts   # US2: new test cases

apps/core-api/
├── test/integration/
│   ├── incident-metrics-projection.integration-spec.ts  # US2: extend with an incident.triggered
│   │                                                     # -only, no-status.changed timeline case
│   └── metrics.integration-spec.ts                      # US2: endpoint-level assertion
└── scripts/ (or libs/org-metrics/scripts/, matching repo convention)
    └── backfill-incident-metrics.ts   # US2 FR-004: one-shot script wrapping the existing
                                        # IncidentsService.rebuildIncidentMetrics(slug) per tenant
```

Note (should-fix A from research.md): the `integration` CI job runs only on push to `dev` or
`workflow_dispatch` (per this repo's three-tier pipeline), so integration assertions do not gate
this PR — `libs/org-metrics/test/metrics.spec.ts`'s unit tests are the only gating coverage for
US2; the integration tests are still worth adding for the backfill script and end-to-end confidence.

**Structure Decision**: Web application layout already in place (`apps/core-api` backend,
`apps/web` frontend, shared logic in `libs/`). Both fixes land inside existing files in their
existing locations — no new directory, no new project.

## Complexity Tracking

*No Constitution Check violations — table intentionally omitted.*
