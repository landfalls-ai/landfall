# Implementation Plan: Manual Declare Appends `incident.opened`

**Branch**: `20260831-062001-declare-incident-opened-event` | **Date**: 2026-08-31 (revised post design review) | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260831-062001-declare-incident-opened-event/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

`IncidentsService.create()` is shared by FIVE callers: `IncidentsController.create()` (the
dashboard's "+ Declare incident" endpoint), `TriggersService.ingest`, `SelfmonService`,
`DemoSeedService` (two call sites), and `IncidentsService.seedDemoIncidents()` itself. Only the
first produces an incident with zero timeline events and no subsequent append — the other four
each append their own event(s) immediately after, at a hardcoded `expectedSeq` starting at 0,
which is why they don't have (and must not gain) this bug's symptom.

The fix: add an explicit opt-in signal to `create()` (e.g. `opts.appendOpenedEvent`) that ONLY
`IncidentsController.create()` sets. When set, `create()` appends a real `incident.opened` event
(seq 0, empty payload) via the SAME mechanism every other timeline write already uses
(`appendEventInTx`/`appendEventInTxImpl` — existence check, insert, full refold, denormalized-
column update, metrics-rollup write, outbox enqueue), inside the same transaction as the incident
and `IncidentMetrics` row creation, then re-reads the incident row before returning (the
in-memory row captured before the append is stale otherwise). `severity` is deliberately left
`null` — an untriaged incident genuinely has none yet, and the payload carries no fabricated
value.

This design was substantially revised from its first draft after the mandatory senior design
review (constitution v1.3.0) found two must-fix defects: (1) the original `source === 'manual'`
gate would have silently broken `seedDemoIncidents()`, a fifth caller the first draft never
identified, which also defaults to `source: 'manual'`; (2) the original bare-insert mechanism
cannot satisfy this feature's own FR-004/SC-003, since `status`/the metrics rollup are populated
only by the existing refold-and-roll-up path. See `spec.md`'s Revision Note and `research.md`
R1/R5/R6 for the full trail. A real, non-trivial consequence of fixing this correctly: ~13
existing integration test files that create an incident via `POST /o/:slug/incidents` and then
append their own next event at a hardcoded `expectedSeq: 0` need that seq (and any exact
seq/type-array/count assertion) bumped by one — enumerated in `research.md` R2b and carried
through as explicit tasks, not discovered mid-implementation.

No API contract changes; no new entities; no schema migration.

## Technical Context

**Language/Version**: TypeScript (NestJS 10, Node 20) — matches the rest of `apps/core-api`.
**Primary Dependencies**: `@prisma/client` (existing `Prisma.TransactionClient`, `DbClient` type
already used by `create()`/`appendEventInTx`); no new dependency.
**Storage**: PostgreSQL — no schema change. Writes one additional row to the existing
`timeline_events` table, and updates the existing `incidents`/`incident_metrics` rows, all inside
the transaction `create()` already opens — via the existing `appendEventInTx` path, not a new
write pattern.
**Testing**: Jest integration tests (Testcontainers) — `apps/core-api/test/integration/
incidents.integration-spec.ts` (new manual-declare assertions) plus ~13 existing integration spec
files needing a one-seq adjustment (research.md R2b), and a new regression test for
`seedDemoIncidents()` specifically (no existing coverage of that method found).
**Target Platform**: `apps/core-api` (NestJS server), consumed by `apps/web`'s
`DeclareIncidentButton`/`OrgDashboardPage` and `libs/org-metrics`.
**Project Type**: Existing monorepo web-service feature (backend-only change; no frontend edit —
`DeclareIncidentButton.tsx` itself needs no code change, since the fix lives inside the
`create()`/controller path it already calls transitively via `POST /o/:slug/incidents`).
**Performance Goals**: N/A — reuses an existing append/refold code path already exercised on every
other timeline write; no new query shape, one extra invocation at incident-creation time only.
**Constraints**: MUST NOT change `POST /o/:slug/incidents`'s request/response contract (FR-006).
MUST NOT change behavior for `TriggersService.ingest`, `SelfmonService`, `DemoSeedService` (either
call site), or `seedDemoIncidents()` — enforced structurally by the opt-in signal (FR-001/FR-002),
not by a `source` check.
**Scale/Scope**: One service method (`IncidentsService.create()`, ~15-20 new lines) plus its
caller (`IncidentsController.create()`, one new argument) — but a real ~14-file test-suite diff
surface (13 existing integration specs needing a seq bump, 1 new regression test file/case for
`seedDemoIncidents()`). Not a "single service method" change in total diff size, even though the
production-code change is small.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: N/A — no new infrastructure component; reuses the existing
  timeline-append mechanism verbatim (more thoroughly than the first draft, which would have
  bypassed part of it). PASS.
- **II. Security & Multi-Tenant Isolation**: No change to authz/tenancy — the append happens
  inside the same tenant-scoped transaction `create()` already uses; no new external input is
  trusted. PASS.
- **III. Built for Scale & Statelessness**: No new state; the service remains stateless. PASS.
- **IV. Event-Sourced Truth & Immutable Auditability**: This feature is a direct **repair** of a
  Principle IV violation already in production (incidents whose real "opened" moment produces no
  event, so their state is not actually reconstructable/replayable from the log). The revised
  mechanism (reusing the full append pipeline, including the outbox enqueue — research.md R6)
  brings `incident.opened` into full parity with every other timeline event's provenance
  guarantees, which the first draft's bare-insert approach would NOT have done. PASS, more fully
  than the first draft.
- **V. Human-in-the-Loop**: N/A — no state-changing *agent* action; this is a system-appended
  lifecycle marker on an action a human already explicitly took (clicking "Declare incident").
  PASS.
- **VI. Monorepo & Framework Discipline**: Change stays inside the existing NestJS service method,
  calling the same `appendEventInTx` every other append already calls — MORE aligned with
  framework/codebase discipline than the first draft's bare Prisma call would have been. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: This plan followed spec → mandatory senior design
  review → (revised) plan → tasks → implement, exactly as the constitution requires; the review
  caught two must-fix defects before any code was written. FR-008/FR-009 require both new tests
  and updates to existing ones, explicitly enumerated rather than left implicit. No published
  contract (OpenAPI/event schema) changes. PASS.
- **New-integration Definition-of-Done**: N/A — internal bugfix to an existing endpoint's
  implementation, not a new or materially-changed externally-facing integration.

**Result**: PASS, no deviations. No Complexity Tracking entries required. (Re-checked post-Phase-1
design below — unchanged from the pre-Phase-0 check above; the revision changed the mechanism, not
the constitutional analysis.)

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
│       ├── incidents.service.ts        # create(): new opts.appendOpenedEvent param; createIncident()
│       │                                # closure calls appendEventInTx + re-reads the row when set
│       └── incidents.controller.ts     # create(): passes { appendOpenedEvent: true }
├── test/
│   └── integration/
│       ├── incidents.integration-spec.ts          # new manual-declare assertions (FR-009a) +
│       │                                           # seq-bump for its own existing append (R2b)
│       ├── resilience.integration-spec.ts          # seq-bump (R2b)
│       ├── incidents-list.integration-spec.ts      # seq-bump (R2b)
│       ├── realtime-split.integration-spec.ts      # seq-bump (R2b)
│       ├── realtime.integration-spec.ts            # seq-bump (R2b)
│       ├── lifecycle-emails.integration-spec.ts    # seq-bump (R2b)
│       ├── incident-number.integration-spec.ts     # seq-bump (R2b) + re-verify `number` still
│       │                                           # resolves to the real incident.opened, not
│       │                                           # the new synthetic one
│       ├── incident-pagination.integration-spec.ts # seq-bump (R2b)
│       ├── mcp-connector.integration-spec.ts       # seq-bump (R2b)
│       ├── metrics.integration-spec.ts             # seq-bump (R2b) + new SC-003 assertion
│       ├── incident-metrics-rebuild.integration-spec.ts     # seq-bump (R2b)
│       └── incident-metrics-projection.integration-spec.ts  # seq-bump (R2b)
└── src/incidents/ (new test)
    └── seed-demo-incidents.spec.ts or equivalent    # NEW regression test (FR-009b) — no existing
                                                       # coverage of seedDemoIncidents() found
```

**Structure Decision**: Single-service production change (`IncidentsService.create()` +
`IncidentsController.create()`), but a real, multi-file test-suite change — both are called out
explicitly rather than the plan understating scope as "one method." The fix lands once, at the
actual root cause the controller endpoint reaches, gated by an explicit signal rather than
inferred from `source`, so the other four `create()` callers need zero code change (verified by
new regression coverage, not just argued).

## Complexity Tracking

*No violations — table omitted per template instructions ("Fill ONLY if Constitution Check has
violations").*
