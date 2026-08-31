# Implementation Plan: Declare-incident path always opens a real timeline

**Branch**: `20260831-062021-declare-incident-opened-event` | **Date**: 2026-08-31 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260831-062021-declare-incident-opened-event/spec.md`

## Summary

`IncidentsService.create()` — the shared incident-creation primitive — creates the `Incident` +
`IncidentMetrics` rows and returns, appending no timeline event. Every OTHER caller of `create()`
immediately appends its own follow-up event(s) (`triggers.service.ts` appends `incident.triggered`
+ `severity.proposed`; `demo-seed.service.ts`'s guided-demo path appends `demo.marked`;
`seedDemoIncidents`'s bulk path appends a full scripted event list). The one caller that does
**not** — `IncidentsController.create()`, invoked directly by `DeclareIncidentButton` (and any
other API client of `POST /o/:slug/incidents`) — is the manual "+ Declare incident" primary action,
and it leaves the new incident's timeline genuinely empty (`lastSeq: -1`, zero rows). Every fold
that derives status/severity from the timeline (`libs/org-metrics/src/metrics.ts`'s
`computeIncidentMetrics`, and `apps/core-api/src/incidents/incident-events.ts`'s `applyEvent`) has
nothing to iterate over, so both stay at their `null` initial values forever unless some later
event happens to set one.

The fix: `IncidentsService.create()` gains a narrow, default-`true` opt-out
(`opts.appendOpeningEvent`) and, when not opted out, appends a real `incident.opened` event
(status `"open"`, no severity, attributed to the declaring member) inside the SAME transaction
that creates the `Incident`/`IncidentMetrics` rows. A default-on flag rather than a change keyed
off `source` alone, because `source: 'manual'` is shared by two existing callers —
`IncidentsController.create()` (the gap) and the older bulk `seedDemoIncidents()` (which already
appends its own scripted timeline starting at seq 0, and would collide with an unconditional
auto-append — see research.md R3). The three callers that already supply their own opening
event(s) (`TriggersService.ingest()`, `DemoSeedService.seedDemoIncident()`, and
`seedDemoIncidents()`) each pass `{ appendOpeningEvent: false }` explicitly; every other caller,
present or future — including `IncidentsController.create()`, which needs no code change at all —
gets the fix for free. This is additive only: every fold already knows how to interpret
`incident.opened`; nothing downstream changes.

## Technical Context

**Language/Version**: TypeScript (NestJS backend, React frontend) — existing stack, no change.
**Primary Dependencies**: None new. Reuses `IncidentsService.appendEvent`/`appendInternal` (the
same optimistic-concurrency, seq-0 append path every other creation caller already uses) and the
existing `incident.opened` event type (already defined in `INCIDENT_EVENT_TYPES` and already
folded by both `incident-events.ts` and `libs/org-metrics/src/metrics.ts`).
**Storage**: PostgreSQL — no schema change. Writes one additional `TimelineEvent` row (seq 0) per
manually-declared incident; no new table/column.
**Testing**: Existing Jest unit/integration suites (`apps/core-api/test/integration/*`,
`libs/org-metrics/test/*`, `apps/core-api/src/incidents/*.spec.ts`).
**Target Platform**: Existing NestJS `core-api` service; no new deployable.
**Project Type**: Web application (existing `apps/core-api` + `apps/web`, monorepo).
**Performance Goals**: N/A — one additional single-row insert inside a creation call that already
does two inserts (`Incident`, `IncidentMetrics`) in the same transaction; no measurable latency
impact expected.
**Constraints**: MUST NOT change any other incident-creation caller's behavior (FR-004). MUST NOT
retroactively touch any existing incident's timeline (FR-005). MUST NOT fabricate a severity or
title (Assumptions).
**Scale/Scope**: Single code path (`IncidentsController.create()` → `IncidentsService.create()`),
plus its test coverage. No data migration, no new endpoint, no new UI.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — N/A. No infrastructure plumbing proposed; reuses the existing
  timeline-append primitive verbatim.
- **II. Security & Multi-Tenant Isolation** — No change. The append runs inside the same
  tenant-scoped transaction (`withTenant`) the incident row itself is created in; the actor
  recorded is the same authenticated member already attributed as the incident's creator. No new
  authorization surface.
- **III. Built for Scale & Statelessness** — No change. One additional row write inside an
  existing transaction; no new state held anywhere.
- **IV. Event-Sourced Truth & Immutable Auditability** — **Directly serves this principle.** This
  feature closes a gap where the timeline — supposed to be the sole source of truth — was silently
  empty for the product's primary incident-creation path, forcing every reader to fall back on
  non-event state (or nothing at all). PASS, and a positive case for the principle rather than a
  risk to it.
- **V. Human-in-the-Loop for State-Changing Actions** — N/A. This is not an automated/agent action;
  it records, as a system-authored event, a decision a human already just made by clicking
  "+ Declare incident." No new automation gains write access it didn't already have — the
  `IncidentsController.create()` handler already creates the incident row itself.
- **VI. Monorepo & Framework Discipline** — No change. Same NestJS service, same module
  (`IncidentsModule`), same append primitive.
- **VII. Spec-Driven, Test-Backed Delivery** — This plan; tests are written for both the new
  behavior (US1/US2) and the explicit non-regression requirements (FR-004/FR-005/FR-006, SC-003/
  SC-004) before implementation, per `tasks.md`.

**Result: PASS. No deviations, no Complexity Tracking entries needed.**

## Project Structure

### Documentation (this feature)

```text
specs/20260831-062021-declare-incident-opened-event/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── tasks.md             # Phase 2 output (/speckit-tasks)
└── checklists/
    └── requirements.md
```

No `data-model.md` or `contracts/`: no new entity, no new/changed API contract (the existing
`POST /o/:slug/incidents` request/response shape is unchanged — only what happens inside the
handler changes) and no new event *type* (`incident.opened` already exists in
`INCIDENT_EVENT_TYPES` and its Zod schema in `@landfall/contracts`).

### Source Code (repository root)

Existing monorepo layout — no new projects, packages, or apps.

```text
apps/core-api/src/incidents/
├── incidents.service.ts        # IncidentsService.create() — append the opening event here
├── incidents.service.spec.ts   # Unit coverage for the new append + non-regression cases
└── incidents.controller.ts     # Unchanged (still calls this.incidents.create(slug, actor))

apps/core-api/test/integration/
└── incidents.integration-spec.ts   # (or nearest existing incident-creation integration spec)
                                     # Integration coverage: end-to-end lastSeq/status assertions

libs/org-metrics/test/
└── metrics.spec.ts             # Non-regression: existing fold behavior for other event shapes
                                 # unchanged (no code change expected in this library — see research.md)
```

**Structure Decision**: Change confined to `apps/core-api/src/incidents/incidents.service.ts`
(the shared `create()` primitive) plus its three existing internal callers that must opt out
(`apps/core-api/src/triggers/triggers.service.ts`, `apps/core-api/src/demo/demo-seed.service.ts`,
and `IncidentsService.seedDemoIncidents()` in the same file — research.md R3), verified by unit
tests (the service method, both the new-append and each opt-out path), an integration test (the
real HTTP → DB → timeline round trip through `IncidentsController.create()`), and a
non-regression pass over `libs/org-metrics/test/` and the existing `incident-events.spec.ts`
suite to prove every other creation path's behavior is byte-identical. No frontend change:
`DeclareIncidentButton.tsx` and `IncidentsController.create()` already just call
`createIncident(slug)` / `this.incidents.create(slug, actor)` and need no changes — the fix
lives entirely inside the shared primitive they already call, via its new default.

## Complexity Tracking

*No Constitution Check violations — table intentionally omitted.*
