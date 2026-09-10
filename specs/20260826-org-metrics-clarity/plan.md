# Implementation Plan: Org Dashboard Metrics — Explain the Filter, Stop Undercounting Trigger-Originated Incidents

**Branch**: `20260910-org-metrics-clarity` (spec directory kept at its original `20260826-org-metrics-clarity` name — see spec.md's header note) | **Date**: 2026-09-10 (replanned; spec originally authored 2026-08-26) | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260826-org-metrics-clarity/spec.md`. Epic:
[#2038](https://github.com/landfalls-ai/landfall/issues/2038), sub-issues #2039/#2040/#2041,
origin issue [#1444](https://github.com/landfalls-ai/landfall/issues/1444).

## Summary

Two independent, additive fixes to the org Overview dashboard, plus one required rollout step: (1)
a visible disclosure note next to the existing MTTR/MTTA/Open/Resolved/Total stat tiles
(`apps/web/src/pages/OrgDashboardPage.tsx`, as a small extracted component) stating that demo and
self-monitoring incidents are excluded from the totals, driven by a new `excludedIncidentCount`
field on `OrgMetrics` (#2039); (2) a new branch in `computeIncidentMetrics`
(`libs/org-metrics/src/metrics.ts`) that folds `status ??= 'open'` from `incident.triggered` —
mirroring the guard `apps/core-api/src/incidents/incident-events.ts`'s sibling `applyEvent` fold
already uses for the same gap (feature 040) — so a trigger-originated incident that hasn't yet
received a `status.changed` shows as `open` in `byStatus` instead of being silently absent (#2040);
(3) because `getOrgMetrics` reads a **persisted** projection table, not a live fold, the code fix
alone does not correct data that already exists — the rollout mechanism (#2041, senior design
review M1) is to widen `getOrgMetrics`'s own existing lazy-backfill path (`incidents.service.ts`,
feature 047 FR-013) so a row it finds with a persisted `status: null` is treated the same as a
never-folded row: re-derived and rewritten in place, on the next Overview read, via the same
`writeRollup` write mode already used there. No manual step, no second process, no new endpoint —
see FR-006/data-model.md for the mechanism and the alternatives it was chosen over. No new
services, event types, endpoints, or database migrations; the `OrgMetrics` response shape gains
one additive field (see data-model.md).

**Replanning note**: this exact spec was cut 2026-08-26 and already carries a completed senior
design review. Three autopilot spec-only PRs at the same issue (#2095/#2100/#2109) exist in this
epic's history, but they are **not** three failed attempts at a hard problem — confirmed via `gh pr
view` timestamps, all three were opened within a 4-minute window (17:32:04–17:36:23 UTC,
2026-08-30) and bulk-closed within 4 seconds of each other (18:26:40–18:26:44 UTC) with no review
comments in between: parallel duplicate spec generations against the same issue, closed on sight
once the duplication was noticed, not three separate hard-won-then-abandoned engineering passes.
The one substantive thing to carry forward from any of them is #2109's own FR-008 data-repair
requirement — essentially the same finding this plan's FR-006/M1 makes independently — which is
worth noting only so it isn't lost a second time, not as evidence this problem is difficult. This
plan re-verifies every claim against current `origin/dev` (~30 merged features since) rather than
trusting the 2026-08-26 research — see spec.md's Clarifications (Session 2026-09-10) and
research.md for what was re-confirmed vs. what had drifted. One sub-finding: the "archived counts
as open" half of "Why now" item 3 was already fixed independently by feature `20260904-090804` —
recorded, does not change this feature's scope.

## Technical Context

**Language/Version**: TypeScript (NestJS backend / React frontend), matching the rest of the
monorepo. No new language/runtime.
**Primary Dependencies**: None new. `libs/org-metrics` (pure functions, already a dependency of
`apps/core-api`'s metrics endpoint via `IncidentsService`); `apps/web`'s existing
`OrgDashboardPage.tsx` + its own `od-*` CSS classes (no design-system component library import
found in that file beyond plain elements — confirmed by reading the file directly).
**Storage**: N/A for the code fix — both fixes read the existing event-sourced timeline / existing
`incident_metrics` projection table; no schema change. The FR-006 rollout step re-derives existing
`incident_metrics` rows in place via the existing `rebuildIncidentMetrics(slug)` method — no new
table, column, or migration.
**Testing**: Jest. `libs/org-metrics/test/metrics.spec.ts` (confirmed live, 019b suite, 9 cases
before this feature, including an already-passing `20260904-090804` archived-not-open case) gains
3 `incident.triggered` cases (12 total); `libs/org-metrics/test/rollup.spec.ts` (confirmed live, 3
cases, one `toEqual({...7 keys...})` exact-shape assertion) and `apps/core-api/test/integration/
incident-metrics-projection.integration-spec.ts` (confirmed live, 303 lines before this feature,
one `expect(projected).toEqual(expected)` exact-shape assertion) both need updating for the new
`OrgMetrics` field, confirmed still unpatched by any of the three closed duplicate PRs, and the
latter also gains a new case exercising FR-006/M1's self-heal path directly. The
disclosure note ships as a small extracted, exported component with its own direct unit test — no
jsdom-dependent full-page render (`apps/web/jest.config.ts` confirmed live: `testEnvironment:
'node'`, no jsdom).
**Target Platform**: Existing web app (`apps/web`) + `core-api`'s org-metrics read path — no new
platform surface.
**Project Type**: Web application (existing monorepo structure: `apps/web` frontend +
`libs/org-metrics` shared library consumed by `apps/core-api`).
**Performance Goals**: N/A — no new query path; the fold change adds one more `if`/`else if`
branch (confirmed: `computeIncidentMetrics` is a plain `for` loop with an `if`/`else if` chain over
`ev.type`, not a `switch` or reducer) evaluated per event during an already-existing per-incident
timeline fold. FR-006/M1's self-heal path reuses the SAME batching constant
(`METRICS_BACKFILL_BATCH_SIZE`) `getOrgMetrics`'s existing lazy-backfill loop already uses — this
constant only slices the `toRefold`/`missing` array into chunks in memory between `await` points;
it does **not** chunk the surrounding database transaction. The entire per-request loop (both the
never-folded and the M1 stale-null-status cases) still runs inside the ONE `withTenant` transaction
`getOrgMetrics` opens (`incidents.service.ts`), same as before this feature — worth calling out
explicitly now that the fix runs on every metrics read (bounded by how many rows are actually
stale) rather than as a single manual rebuild invocation.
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

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No infrastructure component built or proposed. Both fixes are entirely within Landfall's own differentiated core (`libs/org-metrics`, the incident dashboard). Nothing here is infra-shaped. |
| II. Security & tenant isolation | PASS | No change to authz, guards, or data-access scoping. `computeIncidentMetrics` already operates on a single tenant's own timeline data passed in by `IncidentsService.getOrgMetrics`, which already resolves `tenantId` via `resolveTenantId(slug)` and runs inside `withTenant(this.prisma, tenantId, ...)` (confirmed, `incidents.service.ts`'s `getOrgMetrics`) — this feature adds one filtered count computed from data already fetched inside that same tenant-scoped transaction; it does not add a new route, table, or read path. |
| III. Stateless & N-up safe | PASS | `computeIncidentMetrics`/`rollupOrgMetrics` remain pure functions, no new in-process state. The UI note is derived from data already fetched for the existing stat tiles (no new request). FR-006/M1's self-heal path runs inside `getOrgMetrics`'s existing `withTenant` transaction on a normal request path (no new background role, no second process) — safe under N-up because it is the same monotonic-guarded `writeRollup` write mode two concurrent readers already race safely today for the never-folded case. |
| IV. Event-sourced truth & provenance | PASS (strengthens) | The fix makes the projection (`computeIncidentMetrics`) agree with the event log for `incident.triggered`-originated incidents instead of silently dropping information the log already contains. No new event types; read-only folds over the existing timeline, confirmed against `libs/org-metrics/src/metrics.ts`'s own header comment ("read-only folds... no new store, no mutation"). |
| V. Suggest only, one approval | N/A | Neither fix touches a remediation, approval, or comms-send surface — this is a read/display metrics fix. FR-006/M1's self-heal is a **read-model re-derivation** from the already-authoritative event log (confirmed: it re-folds the same timeline and rewrites the `incident_metrics` row via `writeRollup`, never mutating `incidents`/timeline tables), not a state-changing action in the approval-gate sense — it runs automatically on read specifically because it is a pure re-derivation of a fact the event log already settled, not a decision. |
| VI. Monorepo & NestJS | PASS | Stays within the existing `libs/org-metrics` (pure TS library) + `apps/web` (React) + `apps/core-api` (NestJS) structure; no new service, no framework substitute, no distribution-exception claim needed. |
| VII. Spec-driven, test-backed | PASS | This plan follows specify → clarify → plan; FR-003/SC-004 require existing `computeIncidentMetrics`/`rollupOrgMetrics` test coverage to be updated (not just left passing), and Phase 1 adds targeted new unit tests for the `incident.triggered` case per the spec's Acceptance Scenarios. |

**Integration Definition of Done**: N/A for all five items — this feature adds no new
externally-facing integration (telemetry source, cloud account, comms/paging, auth, source
control). It changes how already-connected trigger sources (PagerDuty/Opsgenie/Datadog/
CloudWatch/Coralogix — all already-shipped `TriggerSource` values, confirmed against
`libs/contracts/src/trigger-events.ts`'s `TriggerSourceSchema`) are counted, and adds a UI
disclosure — neither is a new connector, provider, or trigger route.

**Post-design re-check (after Phase 1)**: unchanged. No new NEEDS CLARIFICATION surfaced during
Phase 1 design; data-model.md's field addition and quickstart.md's verification steps did not
require revisiting any Constitution Check row above.

**Mandatory senior design review** (constitution v1.3.0): run 2026-09-10 against this replanned
spec+plan (Opus, adversarial, ran the actual test suite). Verdict: "the mechanism analysis in this
plan is unusually accurate"; one MUST-FIX (M1 — FR-006 named a rollout mechanism,
`rebuildIncidentMetrics` "via a direct script/console invocation," that doesn't exist in this repo
as a runnable path) and five SHOULD-FIX (stale line-number citations; `rollupOrgMetrics`'s new
param should be required, not defaulted; a Performance Goals inaccuracy about
`METRICS_BACKFILL_BATCH_SIZE` transaction chunking; FR-001 should show the actual count, not a
generic policy statement; sub-issue task-number references need to stay in sync with whatever
`/speckit.tasks` actually generates). All six resolved in this pass — M1 via FR-006's rewritten
mechanism section above (option (c): widen the existing lazy-backfill path, chosen over a
standalone script/second-process and over an `OnModuleInit` sweep, both rejected for cost/scope
reasons recorded there); the five SHOULD-FIXes are reflected in the corresponding sections of this
file, spec.md, and data-model.md. `/speckit.tasks` and `/speckit.implement` proceed from here.

## Project Structure

### Documentation (this feature)

```text
specs/20260826-org-metrics-clarity/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── checklists/
│   └── requirements.md   # Carried over from the 2026-08-26 spec, still accurate
└── tasks.md              # Phase 2 output (/speckit.tasks — generated after this review-fix pass)
```

No `contracts/` directory: `GET /o/:slug/metrics` has no OpenAPI/DTO-decorated contract today
(confirmed — `apps/core-api/src/metrics/metrics.controller.ts`'s `MetricsController.metrics()`
returns the plain `OrgMetrics` interface with no `@ApiProperty`-decorated response class, and
`apps/core-api/src/openapi.ts` has no reference to it), so there is nothing published to keep in
sync; the response shape does gain one additive field (`excludedIncidentCount` — see
data-model.md), tracked here and in FR-007 instead.

### Source Code (repository root)

```text
libs/org-metrics/
├── src/
│   ├── metrics.ts    # computeIncidentMetrics — add incident.triggered status ??= 'open' branch
│   │                 # (FR-002/003/004); rollupOrgMetrics — add excludedIncidentCount param (FR-007)
│   ├── exclusion.ts   # isExcludedFromMetrics — read only, unchanged (FR-005)
│   └── types.ts       # OrgMetrics — add excludedIncidentCount: number (FR-007)
└── test/
    ├── metrics.spec.ts   # existing suite (confirmed, 019b) — extend with incident.triggered cases
    └── rollup.spec.ts    # existing suite (confirmed, 047) — its exact-shape toEqual() MUST be
                           # updated for the new field, not left to fail (FR-007)

apps/core-api/src/incidents/
└── incidents.service.ts  # getOrgMetrics (confirmed live at the method of that name) — pass
                           # entries.filter(e => e.excludedFromMetrics).length into
                           # rollupOrgMetrics (FR-007); AND widen the existing lazy-backfill loop
                           # to also re-fold any row with a persisted status: null (FR-006/M1)

apps/core-api/test/integration/
└── incident-metrics-projection.integration-spec.ts  # existing exact-shape toEqual() MUST be
                                                       # updated for the new field (FR-007)

apps/web/src/
├── pages/OrgDashboardPage.tsx          # od-cards stat block (confirmed live, ~lines 471-484) —
│                                        # render the extracted note (FR-001)
├── api/metrics.ts                       # OrgMetrics — add excludedIncidentCount: number (FR-007)
└── features/org/                        # Co-located with OrgDashboardPage.tsx's existing sibling
                                          # panels (SloPanel.tsx, DeclareIncidentButton.tsx, …) —
                                          # confirmed at implementation time; no new directory
    ├── ExclusionNote.tsx                # small, pure, exported component
    └── ExclusionNote.test.tsx           # NEW — direct unit test, no full-page render dependency
```

**Structure Decision**: Existing monorepo layout, two existing libraries/apps
(`libs/org-metrics`, `apps/web`), plus `apps/core-api`'s existing `IncidentsService` — no new
project, package, or service. Both fixes are localized additions to files that already own this
exact responsibility (the metrics fold; the stat-tile render; the lazy-backfill read path); the one
new file (`ExclusionNote.tsx`) exists only because `OrgDashboardPage.tsx`'s own render is not
independently unit-testable (see research.md R3).

## Complexity Tracking

*No violations — table omitted.*
