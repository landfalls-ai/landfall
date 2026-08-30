# Implementation Plan: Org Dashboard Metrics — Explain the Filter, Stop Undercounting Triggered Incidents

**Branch**: `20260830-171643-org-dashboard-metrics-undercount` | **Date**: 2026-08-30 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260830-171643-org-dashboard-metrics-undercount/spec.md`

## Summary

Three parts for GitHub issue #1444, corrected in scope and mechanism by a senior design review
(research.md) after this plan's first draft overclaimed or missed each of them:

1. `computeIncidentMetrics` (`libs/org-metrics/src/metrics.ts`) gains an `incident.triggered` fold
   case defaulting `status` to `'open'` when unset — the same default
   `apps/core-api/src/incidents/incident-events.ts`'s `applyEvent` already applies for this event
   type. This affects `byStatus` only; `open`/`openIncidents`/`resolvedIncidents` already derive
   from `resolvedAt` and are unaffected (spec.md FR-003). `severity` is deliberately NOT
   synthesized (FR-002) — `incident-events.ts` itself never promotes `severity.proposed` ("a
   proposal is not a decision", Principle V).
2. The org Home/Overview tab (`OrgDashboardPage.tsx`) gains explanatory text — rendered
   **unconditionally** within the Overview tab, not gated behind the metrics query resolving —
   stating that guided-demo and self-monitoring incidents are excluded from the totals shown. It
   must be unconditional both because FR-005 requires it and because this app's own test setup (no
   jsdom, single synchronous `renderToStaticMarkup` pass — research.md) cannot otherwise exercise
   it.
3. **New in this revision**: because `getOrgMetrics` reads a *persisted* `incident_metrics`
   projection row that only re-folds on a *new* event append, part 1 alone changes nothing an admin
   can see on an already-running org until the existing (feature 047) manual repair path —
   `IncidentsService.rebuildIncidentMetrics(slug)` or a targeted `DELETE FROM incident_metrics` — is
   run (spec.md FR-008). This is reuse of an already-shipped repair mechanism, not new plumbing.

## Technical Context

**Language/Version**: TypeScript, same as the rest of `libs/org-metrics` and `apps/web` (unchanged).
**Primary Dependencies**: None new. `libs/org-metrics/src/metrics.ts` already exports
`computeIncidentMetrics`/`rollupOrgMetrics`/`computeOrgMetrics`; `OrgDashboardPage.tsx` already
imports and renders `Stat`/`Breakdown`; `IncidentsService` already exposes
`rebuildIncidentMetrics`/`checkIncidentMetrics` (feature 047). No new package, no new API surface.
**Storage**: No schema change, but this feature's fold output is not read fresh on every request —
`getOrgMetrics` reads it back from the persisted `incident_metrics` table
(`incident-metrics.store.ts`), refolded only when a new event appends to that incident. That is why
FR-008 (a one-time repair run, not a code change) is part of this feature's Definition of Done, not
an operational afterthought.
**Testing**: Jest for `libs/org-metrics` — new cases in `libs/org-metrics/test/metrics.spec.ts`
(confirmed: the existing file, `test/**/*.spec.ts` is this lib's only `testMatch`). For
`OrgDashboardPage.tsx`: this repo's `apps/web` Jest project runs `src/**/*.test.tsx` under
`testEnvironment: 'node'` with **no jsdom** — components are exercised via
`react-dom/server`'s `renderToStaticMarkup` for a single synchronous pass, mocking `../api`
wholesale (it uses `import.meta`), per `apps/web/src/admin/BeaconSettings.test.tsx` and
`apps/web/src/features/grandbo/GrandboPage.test.tsx`. New file:
`apps/web/src/pages/OrgDashboardPage.test.tsx` (confirmed: none exists today). This is also *why*
part 2's text must render unconditionally — a query-gated block never appears in a synchronous,
never-resolving-promise render.
**Target Platform**: Unchanged — the org Home/Overview tab (`apps/web`) and the org metrics
endpoint (`core-api`) both already ship this data path; no new platform.
**Project Type**: Library + web app change inside the existing NestJS-monorepo structure
(`libs/org-metrics`, `apps/web`) — no new service, no new app. Part 3 is an operational step against
`core-api`'s existing service method, not a new endpoint.
**Performance Goals**: N/A — one additive `if` branch in a pure fold, static JSX text, and a
one-time backfill/rebuild already designed for this exact purpose (feature 047).
**Constraints**: MUST NOT change `resolvedStatuses`/status-classification defaults (FR-006) — the
`'archived'`-vs-`resolvedAt`-only symptom from the issue's live repro is a separate, explicitly
out-of-scope classification question (spec.md Scoping Note item 3), not something this feature
fixes. MUST NOT synthesize `severity` from `incident.triggered` (FR-002). MUST NOT add a new
metrics event type, endpoint, or response field (FR-006).
**Scale/Scope**: Two files touched for behavior (`metrics.ts`, `OrgDashboardPage.tsx`) plus their
tests, plus one operational repair step against existing tenant data (FR-008) — no migration, no
config change, no other plugin/page touched.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design — see Post-Review note below.*

| Principle | Status | Notes |
|---|---|---|
| I. Buy/Adopt Over Build | **PASS** | No infra plumbing built or considered — an additive case in an existing pure fold, reusing the exact status-default precedent (`incident-events.ts`), the existing `title="..."` tooltip pattern (`IncidentRow`'s badges), and the existing feature-047 repair mechanism for FR-008 rather than building a new reconciliation path. |
| II. Security & Multi-Tenant Isolation | **PASS** | No change to auth, credentials, tenancy, or cross-org data access — `computeIncidentMetrics` already only ever receives one org's own timelines; `rebuildIncidentMetrics(slug)` is already tenant-scoped; the UI text is static copy with no per-org data dependency. |
| III. Built for Scale & Statelessness | **N/A** | Pure in-memory fold + static JSX text; the FR-008 repair is a one-time, already-designed-for-this operational step, not new runtime state. |
| IV. Event-Sourced Truth & Auditability | **PASS** | This *is* an event-sourced-truth fix — it corrects a fold that was disagreeing with the timeline's own event-sourced record. No new event type, no mutation of the timeline itself; FR-008 only re-derives a read-model row from timelines that were already correct. |
| V. Human-in-the-Loop | **PASS** | Directly upholds this principle rather than touching it: FR-002's explicit non-goal (never promote `severity.proposed` to `severity`) is this principle's own rule, restated so the fix doesn't accidentally violate it while fixing something adjacent. |
| VI. Monorepo & NestJS Discipline | **PASS** | Same libs/apps, no new project. |
| VII. Spec-Driven, Test-Backed Delivery | **PASS** | spec.md's SC-002/SC-003 require unit-test-verified fold behavior for both the fix and its explicit non-goal; SC-001 requires a render-test-verified explanatory string; SC-005 requires the FR-008 repair to be verified against real data, not assumed. |
| Integration requirements gate (docs/discovery/triggering/architecture-page, constitution v1.2.0) | **N/A** | Not an integration feature — no new/changed externally-facing telemetry source, cloud account type, comms provider, or auth provider. |

No Complexity Tracking entries needed — no violation to justify.

**Senior design review (constitution v1.3.0)**: run via `Agent`/`opus`, read-only, against this
plan's and spec.md's first-draft claims, checking them against live source rather than internal
consistency alone. The review's actual result was **not** a clean pass — it confirmed the two core
mechanism claims (the severity non-promotion precedent, and that `computeIncidentMetrics` is the
single fold both consumers share) but found one must-fix gap this plan's first draft missed
entirely (FR-008: fixing the fold alone doesn't change what any org actually sees, because the
projection is read from a persisted row, not re-folded per read) and several smaller overclaims/
wrong identifiers (an incorrect `open`-flag causality claim, a mis-attributed "archived incidents"
symptom, a wrong component name, an untestable-as-written FR-004). Every finding has been folded
into spec.md and this plan already, before `/speckit-tasks` — see research.md for the full record,
including which findings changed scope (FR-008 is new) versus which only corrected wording.

## Project Structure

### Documentation (this feature)

```text
specs/20260830-171643-org-dashboard-metrics-undercount/
├── spec.md               # Feature spec (Scoping Note records what the review corrected and why)
├── plan.md                # This file
├── research.md            # Phase 0 output — the senior-review record, in full
└── tasks.md                # Phase 2 output (/speckit-tasks — not yet created)
```

No `data-model.md`: spec.md's Key Entities section points at existing types/tables that gain no new
shape. No `quickstart.md`: both code changes and the FR-008 repair step are small enough that their
manual-verification steps live directly in `tasks.md`.

### Source Code (repository root)

```text
libs/org-metrics/src/
└── metrics.ts                    # EDITED — computeIncidentMetrics() gains an `incident.triggered`
                                   #   case defaulting status to 'open' when unset (FR-001); no
                                   #   change to severity handling (FR-002)

libs/org-metrics/test/
└── metrics.spec.ts               # EDITED (confirmed existing file, this lib's real testMatch) —
                                   #   new cases for FR-001/FR-002/SC-002/SC-003

apps/web/src/pages/
├── OrgDashboardPage.tsx          # EDITED — Overview tab gains explanatory text (FR-004/FR-005),
                                   #   rendered unconditionally (before the isLoading branch),
                                   #   reusing the existing title="..." tooltip pattern already
                                   #   used by IncidentRow's badges on this same page
└── OrgDashboardPage.test.tsx     # NEW (confirmed: no test file exists for this page today) —
                                   #   renderToStaticMarkup + mocked ../api, asserting the FR-004
                                   #   text is present on the synchronous first render; needs a
                                   #   window.location stub (readTabFromUrl runs during render —
                                   #   see tasks.md)
```

**Operational step (no source file — FR-008)**: run `IncidentsService.rebuildIncidentMetrics(slug)`
(or the equivalent targeted `DELETE FROM incident_metrics`) for the `landfall` org on `dev` after
this change deploys, and record the before/after `byStatus` in the implementing PR.

**Structure Decision**: Single-project changes inside two already-existing locations
(`libs/org-metrics`, `apps/web`), plus one operational step against an already-existing service
method (`core-api`'s `IncidentsService`, feature 047) — no new project, app, package, endpoint, or
directory.

## Complexity Tracking

Not applicable — Constitution Check has no violations to justify.
