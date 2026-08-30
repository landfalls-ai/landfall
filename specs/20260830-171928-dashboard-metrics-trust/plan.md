# Implementation Plan: Org Dashboard Metrics Trust Gap

**Branch**: `20260830-171928-dashboard-metrics-trust` | **Date**: 2026-08-30 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260830-171928-dashboard-metrics-trust/spec.md`

## Summary

Two independent, additive fixes for issue #1444's org-dashboard trust gap: (1) teach
`computeIncidentMetrics` (`libs/org-metrics/src/metrics.ts`) to default `status` to `'open'` on an
`incident.triggered` event — mirroring the identical repair `incident-events.ts`'s read-model fold
already has — WITHOUT also folding `severity.proposed` into `severity`, which the read-model fold
deliberately does not do (Principle V: a proposal is not a decision); and (2) add a short,
always-visible, independently-tested note to the Overview tab explaining that demo/self-monitoring
incidents are excluded from its counts. Senior design review (research.md) corrected the issue's
own suggested fix — which conflated "port the `incident.triggered` handling" as one thing when it
is really two, only one of which should be ported — and found a second, separate,
already-intentional behavior (`archived` not counting as resolved) that a naive fix could mistake
for a second bug and "fix" again by accident.

## Technical Context

**Language/Version**: TypeScript, same as the rest of `libs/org-metrics` and `apps/web` (unchanged).
**Primary Dependencies**: None new. `libs/org-metrics/src/metrics.ts` already imports its own types
from `./types`; `apps/web/src/pages/OrgDashboardPage.tsx` already imports from `../ds` and
`../features/org/*` for its other extracted presentational pieces.
**Storage**: N/A for Story 1 (pure fold, no schema change) and Story 2 (presentational only). The
persisted `incident_metrics` projection's SHAPE is unchanged; only some rows' `status` VALUE will
differ once refreshed (append-triggered, or the existing `rebuildIncidentMetrics` repair path —
FR-007, no new plumbing).
**Testing**: Jest. Story 1: `libs/org-metrics/test/metrics.spec.ts` (existing file, new cases) —
this lib's `jest.config.ts` `testMatch` is `test/**/*.spec.ts`, already the right location, unlike
the Coralogix feature's plugin gap. Story 2: a new `apps/web/src/features/org/*.test.tsx` using
`react-dom/server`'s `renderToStaticMarkup`, the same node-only pattern this app's jest config
already documents and other small presentational components already use (e.g.
`apps/web/src/ds/SourceBadge.test.tsx`).
**Target Platform**: Unchanged — `core-api`'s org-metrics read path (`GET /o/:slug/metrics`) and
`apps/web`'s Overview tab.
**Project Type**: Library fold change (`libs/org-metrics`, consumed by `apps/core-api`) + a small
new presentational component in an existing frontend app (`apps/web`). No new project/service.
**Performance Goals**: N/A — Story 1 is one additional branch in an existing per-incident fold
(already O(events)); Story 2 is static presentational markup.
**Constraints**: MUST NOT fold `severity.proposed` into `severity` (FR-002); MUST NOT change
`DEFAULT_RESOLVED_STATUSES` or the `open`/`resolvedIncidents` classification (FR-003); MUST NOT
change `isExcludedFromMetrics` (FR-006); MUST NOT add a new HTTP route/CLI for
`rebuildIncidentMetrics` (FR-007).
**Scale/Scope**: One function in one library file + its tests (Story 1); one new small component +
its test + one import/render line in `OrgDashboardPage.tsx` (Story 2). No migration, no new service.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design — no change.*

| Principle | Status | Notes |
|---|---|---|
| I. Buy/Adopt Over Build | **PASS** | No infra plumbing built — a fold-completeness fix reusing an existing, already-shipped precedent (`incident-events.ts`'s own T006a repair) and a presentational UI note using this page's existing component-extraction pattern. |
| II. Security & Multi-Tenant Isolation | **PASS** | No change to auth, tenancy, or the request path — `getOrgMetrics` already scopes by `tenantId` (unchanged); Story 2 is a static, non-data-dependent UI note. |
| III. Built for Scale & Statelessness | **N/A** | Pure fold + static markup; no new runtime state. |
| IV. Event-Sourced Truth & Auditability | **PASS** | Reinforces, rather than weakens, event-sourcing discipline: FR-002 exists specifically to keep the metrics fold from inventing a second, divergent notion of "severity" that disagrees with the timeline's own read-model projection. |
| V. Human-in-the-Loop | **PASS** | FR-002 is this principle applied directly — a proposed severity is never silently promoted to a decision, in the metrics fold any more than in the read-model fold it mirrors. |
| VI. Monorepo & NestJS Discipline | **PASS** | Same libs/apps, no new app/service; the new web component follows this page's own existing extraction convention. |
| VII. Spec-Driven, Test-Backed Delivery | **PASS** | FR-001/002 have unit tests with an explicit negative case (SC-002); FR-004/005 have a component test; SC-003 requires live verification against a real `dev` org, not an assumed fix. |
| Integration requirements gate (docs/discovery/triggering/architecture-page, constitution v1.2.0) | **N/A** | Not an integration feature — no new externally-facing telemetry source, cloud account type, or provider is added or changed; this is an internal metrics-fold correctness fix and a UI text addition. |

No Complexity Tracking entries needed — no violation to justify.

**Senior design review (constitution v1.3.0)**: run via `Agent` (model `opus`, read-only) against
the live `dev` tree before `/speckit.tasks`, given the significant gap between what issue #1444
diagnosed/suggested and what the live source actually supports. Full record in `research.md`. Not a
rubber stamp: the review confirmed claims 1-5 of this plan's draft cleanly, but also found real
problems in the draft itself, all corrected in `spec.md`/this file before `/speckit.tasks`: the
issue's own suggested fix was only half-right (Scoping Note point 2); an adjacent, already-
intentional behavior (Scoping Note point 3, `archived` not counting as resolved) that a less
careful implementation could have mistaken for a second bug; Story 1's beneficiary list wrongly
included self-monitoring incidents, which are fully metrics-excluded regardless of status (spec.md
Story 1's senior-review note); the new UI note does not (and is not required to) cover the
separate, still-visible `archived`-counts-as-open oddity (spec.md's Edge Cases); and this plan's
own FR-005 precedent citation named two `features/org/` siblings that actually import the API
client — the opposite of the property needed — corrected to `ds/SourceBadge`/
`features/shared/Attribution` (spec.md's Edge Cases, this file's Testing section already had the
right citation).

## Project Structure

### Documentation (this feature)

```text
specs/20260830-171928-dashboard-metrics-trust/
├── spec.md                # Feature spec — two user stories, Scoping Note correcting the issue's own diagnosis
├── plan.md                # This file
├── research.md            # Phase 0 output — the senior-review record
└── tasks.md               # Phase 2 output (/speckit-tasks)
```

No `data-model.md`: no new/changed data model (spec.md's Key Entities is N/A). No `quickstart.md`:
the live-verification steps are few enough to live directly in `tasks.md`'s Phase 2, matching how
`specs/20260830-170207-real-account-agent-gaps` (this same routine's prior feature) scoped an
equally narrow change.

### Source Code (repository root)

```text
libs/org-metrics/src/
└── metrics.ts                      # EDITED — computeIncidentMetrics gains an `incident.triggered`
                                     #   case (FR-001), explicitly NOT folding severity.proposed (FR-002)

libs/org-metrics/test/
└── metrics.spec.ts                 # EDITED — new cases for FR-001 (positive) and FR-002 (negative)

apps/web/src/features/org/
├── MetricsExclusionNote.tsx        # NEW — small presentational note component (FR-004/005)
└── MetricsExclusionNote.test.tsx   # NEW — renderToStaticMarkup test, this app's existing pattern

apps/web/src/pages/
└── OrgDashboardPage.tsx            # EDITED — imports and renders MetricsExclusionNote near the
                                     #   Overview tab's stat block (one import line + one render line)
```

**Structure Decision**: Two small, independent, single-file-plus-test changes across an existing
library (`libs/org-metrics`) and an existing app (`apps/web`) — no new project, service, or
directory beyond the one new component file. Matches this page's own established pattern of
extracting pieces out of the page body into `features/org/` (`DeclareIncidentButton.tsx`,
`SloPanel.tsx` — though, unlike this new component, both of those import the API client; the
no-data-fetching/test-seam precedent this feature actually needs is `ds/SourceBadge.tsx` /
`features/shared/Attribution.tsx`, per spec.md's Edge Cases) rather than growing the page file's
inline JSX further.

## Complexity Tracking

Not applicable — Constitution Check has no violations to justify.
