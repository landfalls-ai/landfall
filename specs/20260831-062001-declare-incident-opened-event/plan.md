# Implementation Plan: Manual Declare Appends `incident.opened`

**Branch**: `20260831-062001-declare-incident-opened-event` | **Date**: 2026-08-31 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260831-062001-declare-incident-opened-event/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

`IncidentsService.create()` currently creates an incident (row + `IncidentMetrics` row) with an
empty timeline for every caller. The `source: 'manual'` caller — the `DeclareIncidentButton`
dashboard action, the product's primary incident-creation path — never appends any event
afterward, so its incidents' `status` stays `null` forever in every fold (`incident-events.ts`'s
`applyEvent`, `libs/org-metrics`' per-incident fold). The fix: append a real `incident.opened`
event (seq 0), with an empty payload, in the same transaction as the incident/metrics rows, gated
on `source === 'manual'` — the existing `applyEvent` fold already defaults `status` to `"open"`
for any `incident.opened` event whose payload has no `status` key, so no new default logic is
needed. `severity` is deliberately left `null` — an untriaged incident genuinely has none yet, and
the payload carries no fabricated value (see spec's FR-005).

The other two callers are both excluded, each for a distinct, load-bearing reason confirmed
against live source (`research.md` R2/R3):
- `source: 'trigger'` (`TriggersService.ingest`) already appends its own `incident.triggered` as
  seq 0 immediately after `create()` returns; existing tests/SQL depend on that being the first
  event, and it is not affected by this bug (feature 040's additive-repair fold already defaults
  its `status` from `incident.triggered` alone).
- `source: 'demo'` (`DemoSeedService`) hardcodes `expectedSeq: 0` for its very next append
  (`demo.marked`), asserted verbatim by its own existing test — inserting `incident.opened` first
  would collide with that seq and break demo seeding outright. A real, separate follow-on fix, not
  bundled into this one (spec Assumptions).

No API contract changes; no new entities; no schema migration.

## Technical Context

**Language/Version**: TypeScript (NestJS 10, Node 20) — matches the rest of `apps/core-api`.
**Primary Dependencies**: `@prisma/client` (existing `Prisma.TransactionClient` already used by
`create()`); no new dependency.
**Storage**: PostgreSQL — no schema change. Writes one additional row to the existing
`timeline_events` table inside the transaction `create()` already opens.
**Testing**: Jest unit tests (`incidents.service.spec.ts` if present, else add one) +
`test:integration` (Testcontainers) for the org-metrics rollup assertion (SC-003).
**Target Platform**: `apps/core-api` (NestJS server), consumed by `apps/web`'s
`DeclareIncidentButton`/`OrgDashboardPage` and `libs/org-metrics`.
**Project Type**: Existing monorepo web-service feature (backend-only change; no frontend edit —
`DeclareIncidentButton.tsx` itself needs no code change, since the fix lives inside the
`create()` method it already calls transitively via `POST /o/:slug/incidents`).
**Performance Goals**: N/A — one additional row insert inside an already-open transaction; no
measurable latency impact expected (same order as the existing `IncidentMetrics` insert already in
that transaction).
**Constraints**: MUST NOT change `POST /o/:slug/incidents`'s request/response contract (FR-006).
MUST NOT change seq ordering for `source: 'trigger'` or `source: 'demo'` (FR-003).
**Scale/Scope**: Single service method (`IncidentsService.create()`); no new module, no new
endpoint, no new table.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: N/A — no new infrastructure component; reuses the existing
  timeline-append mechanism verbatim. PASS.
- **II. Security & Multi-Tenant Isolation**: No change to authz/tenancy — the append happens
  inside the same tenant-scoped transaction (`withTenant`/the caller's `tx`) `create()` already
  uses; no new external input is trusted. PASS.
- **III. Built for Scale & Statelessness**: No new state; the service remains stateless. PASS.
- **IV. Event-Sourced Truth & Immutable Auditability**: This feature is a direct **repair** of a
  Principle IV violation already in production (incidents whose real "opened" moment produces no
  event, so their state is not actually reconstructable/replayable from the log — the log is
  silently incomplete for the majority of incidents). Fixing it strengthens, not weakens,
  Principle IV compliance. PASS.
- **V. Human-in-the-Loop**: N/A — no state-changing *agent* action; this is a system-appended
  lifecycle marker on an action a human already explicitly took (clicking "Declare incident").
  PASS.
- **VI. Monorepo & Framework Discipline**: Change stays inside the existing NestJS service method,
  using the same `Prisma.TransactionClient` and `tx.timelineEvent.create()` pattern already used
  elsewhere in this file (e.g. `appendEventInTxImpl`). PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: This plan follows spec → plan → tasks → implement;
  FR-008 requires new automated tests; no published contract (OpenAPI/event schema) changes, since
  `incident.opened` is an already-published, already-modeled event type — only where it gets
  appended changes. PASS.
- **New-integration Definition-of-Done** (docs/dynamic-discovery/incident-triggering/architecture
  page, per CLAUDE.md "Engineering foundations"): N/A — this is not a new or materially-changed
  externally-facing integration; it is an internal bugfix to an existing endpoint's implementation.

**Result**: PASS, no deviations. No Complexity Tracking entries required.

## Project Structure

### Documentation (this feature)

```text
specs/20260831-062001-declare-incident-opened-event/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command) — none; no contract change
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
apps/core-api/
├── src/
│   └── incidents/
│       └── incidents.service.ts        # create(): add the incident.opened append (source === 'manual')
├── test/
│   └── integration/
│       └── incidents.integration-spec.ts  # new assertions (FR-008): manual gets status:'open';
│                                           # trigger/demo regression cases unaffected
libs/
└── org-metrics/
    └── test/
        └── rollup.spec.ts              # new test case (SC-003)
```

**Structure Decision**: Single-service change inside the existing `apps/core-api` monorepo app —
no new project, module, or directory. `IncidentsService.create()` is the one call site the
manual-declare path funnels through, so the fix lands at the actual root cause rather than at the
UI call site (`DeclareIncidentButton.tsx` needs no change). The trigger and demo paths are left
untouched by construction (see Summary) rather than by branching logic added elsewhere.

## Complexity Tracking

*No violations — table omitted per template instructions ("Fill ONLY if Constitution Check has
violations").*
