# Implementation Plan: On-call room surface — now / next / handoff warning

**Branch**: `059-oncall-room-surface` | **Date**: 2026-08-08 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/059-oncall-room-surface/spec.md`

## Summary

Add a room-visible "current on-call / next on-call / handoff warning" surface
for open incidents, plus the same facts folded into the manager brief. The
whole feature is an event-sourced extension of the existing feature-028
`libs/oncall` + `OnCallService` on-call surface: a new `oncall.schedule.resolved`
event (mirroring the existing `oncall.resolved` roster event) records a
schedule-shift resolution obtained through story #212's `readSchedules()`
adapter method; a new `oncall.handoff.occurred` event, appended by a
stateless, idempotent sweep (mirroring sibling story #210's escalation-timer
sweep design), records a shift boundary crossed while the incident was open.
Both events are pure additions — no existing `oncall.*` event, endpoint, or
consumer changes shape. The room surface is one new widget-plan entry
(`w-oncall`, following `libs/dashboard-engine`'s existing
`error-budget-widget.ts` pattern) rendered through a new, small `OnCallBody`
component in the existing generic widget host (`apps/web/src/widgets/`) —
consistent with how `w-error-budget`/`w-status` already plug into that host.
The manager brief gets two new optional `BriefInput` fields threaded through
`recordedFact()`, additively, alongside the existing `ownership`/
`UNKNOWN_ONCALL` handling.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (pnpm + Nx monorepo)
**Primary Dependencies**: No new npm dependency. Reuses `@landfall/oncall`
(feature 028), `@landfall/integrations`'s `PagerDutyIntegrationAdapter`
(extended by sibling story #212 with `readSchedules()` — treated here as an
available library interface, not re-specified), `@landfall/dashboard-engine`'s
widget-plan pattern, `@landfall/mcp-gateway`'s brief allow-list, and the
existing `apps/core-api` incident timeline append path.
**Storage**: One new nullable `Organization.onCallHandoffWarningMinutes Int?`
column (migration, mirrors the existing per-org settings columns —
`guestJoinEnabled`, `edgeAutoAttachEnabled` — rather than a new table);
`null` means "use the platform default" (spec FR-010/Assumptions). No admin
UI to set it ships in this feature (a named follow-up — see Assumptions);
the column exists so the setting is genuinely per-org and future-settable
without a further migration. Everything else rides two new event-sourced
timeline event types (`oncall.schedule.resolved`, `oncall.handoff.occurred`)
appended through the existing OCC-retry append path
(`IncidentsService.appendSystemEvent`), exactly like `oncall.resolved`
today.
**Testing**: Jest unit tests for the pure folds/composers (`libs/oncall`,
`libs/dashboard-engine`, `libs/mcp-gateway`) with recorded/injected fixtures
(mirrors `libs/oncall/test/roster.spec.ts`'s existing style); a Testcontainers
integration spec (`apps/core-api/test/integration/`) covering the sweep's
idempotent single-append-per-boundary guarantee under a simulated
multi-replica race, and the room-facing endpoint's honest
resolved/no-coverage/unavailable outcomes.
**Target Platform**: `apps/core-api` (NestJS) for the service/endpoint/sweep;
`apps/web` (React/Vite) for the room widget.
**Project Type**: Web application (NestJS backend + React frontend) within
the existing monorepo — extends existing apps, no new deployable service.
**Performance Goals**: N/A beyond the existing on-call surface's — a schedule
read is triggered on-demand (room view / explicit resolve, mirroring
`POST .../oncall/resolve`) plus one lightweight periodic sweep tick; no new
latency-sensitive hot path.
**Constraints**: Fails closed / honest-never-fabricated on every outcome
(spec FR-002, mirrors `libs/oncall`'s existing `resolved`/`no-oncall`/
`lookup-failed` discipline); handoff detection MUST be stateless and
idempotent across replicas (Principle III, spec FR-004); zero behavior
change to any existing `oncall.*` event, endpoint, or the existing manager
brief output when this feature's new inputs are absent (spec Assumptions,
mirrors sibling specs' additive-only posture).
**Scale/Scope**: Two new event types + their pure fold/builder functions
(`libs/oncall`), one new `OnCallService` method + one sweep provider
(`apps/core-api/src/oncall/`), one new widget-plan composer
(`libs/dashboard-engine`) + one new body component (`apps/web/src/widgets/`),
two new optional fields threaded through `libs/mcp-gateway/src/brief.ts`.
No other file in the monorepo is expected to change.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build — Core-Only**: PASS. No new infrastructure, no
  new dependency. Reuses the already-adopted `@pagerduty/pdjs`-backed adapter
  (via story #212), the existing event-sourcing primitives, and the existing
  generic widget host. The only new code is Landfall-core mapping/composition
  logic — exactly Principle I's expected shape for this kind of feature.
- **II. Security & Multi-Tenant Isolation**: PASS. No new credential type —
  reuses the existing per-tenant, fail-closed PagerDuty credential path
  (feature 041) via story #212's adapter methods. The room endpoint and sweep
  are incident-scoped and tenant-isolated exactly like every existing
  `OnCallController`/`OnCallService` method (`@RequirePermission('member', ...)`
  guard reused unchanged).
- **III. Scale & Statelessness**: PASS. Handoff detection is a stateless,
  timeline-derived sweep (spec Assumptions) — no in-memory per-incident
  timer, so any replica can run the sweep tick and produce the same
  outcome; the room endpoint is a stateless read-through projection, same
  shape as `OnCallService.getRoster`.
- **IV. Event-Sourced Truth & Immutable Audit**: PASS. Both new facts
  (a schedule resolution, a handoff) are immutable, append-only timeline
  events with provenance (query/schedule reference), following the exact
  precedent of `oncall.resolved`/`resolvedEvent()`. No current-state table is
  introduced; the room widget and the brief are both projections of the
  timeline, never an independently mutated record.
- **V. Human-in-the-Loop**: PASS (N/A-clean). This feature is entirely
  read/observe — it resolves and displays information, appends a factual
  timeline record of a handoff that already happened in PagerDuty, and never
  sends, writes, or mutates anything in an external system. There is no
  state-changing action to gate.
- **VI. Monorepo & NestJS Discipline**: PASS. All changes live inside
  existing monorepo libs/apps (`libs/oncall`, `libs/dashboard-engine`,
  `libs/mcp-gateway`, `apps/core-api`, `apps/web`); no new deployable
  service, no new NestJS module beyond extending the existing `OnCallModule`.
- **VII. Spec-Driven, Test-Backed**: PASS. specify → plan (this document) →
  tasks → analyze → implement. Every new pure function gets fixture-driven
  unit tests; the sweep's idempotency and the endpoint's honest-outcome
  discipline get integration coverage, mirroring the existing `libs/oncall`
  + `apps/core-api/test/integration/oncall*` conventions.

**Result: PASS — no violations, Complexity Tracking not required.**

## Project Structure

### Documentation (this feature)

```text
specs/059-oncall-room-surface/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/
│   ├── oncall-schedule-events.md    # New oncall.* event payload contracts
│   └── oncall-room-api.md           # New/extended REST + brief-input contracts
├── checklists/
│   └── requirements.md  # Spec quality checklist (all pass)
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created here)
```

### Source Code (repository root)

```text
libs/oncall/
├── src/
│   ├── types.ts          # EXTEND — ScheduleResolution/ScheduleShift/HandoffRecord
│   │                      #   (mirrors #212's data-model.md shapes; OnCallResponder
│   │                      #   reused unchanged) + new outcome union for schedule reads
│   ├── events.ts          # EXTEND — ONCALL_EVENT_TYPES.scheduleResolved +
│   │                      #   .handoffOccurred, scheduleResolvedEvent(),
│   │                      #   handoffOccurredEvent() builders (mirrors resolvedEvent())
│   ├── schedule.ts         # NEW — pure fold: timeline → current ScheduleResolution
│   │                      #   (mirrors roster.ts's toResolution()/rosterHistory())
│   └── handoff.ts          # NEW — pure, clockless "is a warned boundary due /
│                            #   crossed?" decision function consumed by the sweep;
│                            #   no I/O, injected `now` (mirrors escalation.ts's style)
└── test/
    ├── schedule.spec.ts     # NEW — fixture-driven fold tests
    └── handoff.spec.ts      # NEW — boundary/idempotency decision tests

apps/core-api/src/oncall/
├── oncall.service.ts      # EXTEND — resolveSchedule() (mirrors resolveOnCall()),
│                          #   getScheduleResolution() (mirrors getRoster()),
│                          #   sweepHandoffs() (OCC-append, called by the sweep provider);
│                          #   also appends `agent.widget.executed`/`.requested` for
│                          #   `w-oncall` via OnCallService's OWN existing `appendOcc()`
│                          #   helper — mirrors DiagnosisService's identical STATUS_WIDGET_ID
│                          #   pattern, but wired locally (no cross-module call into
│                          #   DiagnosisService; the two modules stay independent)
├── oncall.controller.ts    # EXTEND — GET .../oncall/schedule,
│                          #   POST .../oncall/schedule/resolve
├── oncall-handoff-sweep.provider.ts  # NEW — periodic tick (NestJS interval provider,
│                          #   mirrors sibling #210's sweep shape) calling
│                          #   sweepHandoffs() per open incident with a linked schedule
└── oncall.module.ts        # EXTEND — register the sweep provider

libs/persistence/prisma/
├── schema.prisma           # EXTEND — Organization.onCallHandoffWarningMinutes Int?
└── migrations/NNNN_oncall_handoff_warning_window/  # NEW — the above column only

libs/dashboard-engine/src/widget-plan/
├── oncall-widget.ts        # NEW — planOnCallWidget(): pure composer, ScheduleResolution
│                          #   (+ optional HandoffWarning) → one `w-oncall` widget-plan
│                          #   entry (mirrors error-budget-widget.ts's shape/header style)
└── (index.ts EXTEND — export the new composer)

apps/web/src/
├── api/oncall.ts           # EXTEND — getOnCallSchedule()
└── widgets/
    ├── bodies.tsx           # EXTEND — OnCallBody (current/next names, honest
    │                        #   no-coverage/unavailable states, handoff-warning banner)
    └── WidgetCard.tsx        # EXTEND — route `type: 'oncall'` to OnCallBody (mirrors
                              #   the existing per-type routing for stat/table/etc.)

libs/mcp-gateway/src/
├── brief.ts                # EXTEND — one new optional BriefInput field
│                            #   (onCallSchedule) → recordedFact() output on
│                            #   ManagerBriefView when present; UNKNOWN_ONCALL logic
│                            #   unchanged when absent
└── types.ts                 # EXTEND — BriefInput/ManagerBriefView onCallSchedule field

apps/core-api/src/mcp-gateway/
└── incident-reader.ts       # EXTEND — the concrete BriefInput-construction call site
                              #   (confirmed: already builds `ownership` here the same
                              #   way); populate `onCallSchedule` from
                              #   OnCallService.getScheduleResolution()
```

**Structure Decision**: Web application structure already exists
(`apps/core-api` + `apps/web` + shared `libs/`) — this feature purely extends
four existing libs/apps along their established seams (event types in
`libs/oncall`, a widget-plan composer in `libs/dashboard-engine`, a body
component in `apps/web/src/widgets/`, an allow-list field in
`libs/mcp-gateway`). No new project, module, or service is introduced.

## Complexity Tracking

*No Constitution Check violations — table not required.*
