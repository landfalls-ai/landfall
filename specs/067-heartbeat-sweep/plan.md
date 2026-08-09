# Implementation Plan: Heartbeat Sweep — Silence Opens an Incident, Recovery Appends

**Branch**: `067-heartbeat-sweep` | **Date**: 2026-08-09 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/067-heartbeat-sweep/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Story #226 turns sibling story #224's heartbeat registration/ping-recording (a last-seen
timestamp nobody watches) into a live dead-man's-switch: a `@Cron`-driven sweep
(`HeartbeatSweepService`, mirroring feature 040's `SelfMonReconcileService` pattern exactly)
detects a heartbeat silent past its interval+grace and opens an ordinary incident via the
existing `IncidentsService.create()` pipeline, marked findable-by-heartbeat with one new timeline
event (`heartbeat.silence.marked`) the same way feature 040 marks incidents findable-by-alarm
(`selfmon.marked`). A second new event, `heartbeat.silence.recovered`, is appended reactively from
the ping path the instant a silenced heartbeat resumes (not on the next sweep pass), with a
sweep-side safety net covering the case where the reactive hook is bypassed. Neither event ever
touches incident `status` — closing the incident stays a human decision (Principle V), exactly
mirroring feature 040's `selfmon.alert.recovered` restraint. One continuous silence episode
(possibly flapping through several silent/recovered cycles) maps to exactly one incident, found
by querying the marker event rather than by a new "episode" table — zero new Prisma model. A
coverage read (`GET /o/:slug/heartbeats/coverage`) reports sweep health honestly, defaulting to
"stale/unknown" rather than implying health, mirroring feature 040's `GET
.../self-monitoring/coverage`. This feature depends on sibling story #224
(`specs/066-tenant-heartbeats/`, not yet merged) for the `heartbeats` table and ping controller;
planning proceeds against #224's already-drafted design, and every task touching that surface is
marked `[BLOCKED: #224]` in tasks.md (research.md R4).

## Technical Context

**Language/Version**: TypeScript (NestJS), matching `apps/core-api`.
**Primary Dependencies**: `@nestjs/schedule` (already a direct dependency of `apps/core-api`, used
identically by feature 040's `SelfMonReconcileService` via `@Cron`) — no new package
(research.md R5).
**Storage**: PostgreSQL — zero new tables/migrations for this feature's own scope (research.md
R1/R7); reads the `heartbeats` table sibling story #224 introduces (migration `0030_heartbeats` or
next-free, on its own not-yet-merged branch) without changing its shape. If implementation later
finds a genuine need for a supporting index/column, the next free migration number is resolved at
that time (currently `0029` is the highest on `dev`; `0030` is claimed by #224's branch).
**Testing**: Jest unit tests for the sweep decision logic (data-model.md's decision table) as a
pure function, independent of NestJS/Postgres; a Testcontainers integration spec
(`heartbeat-sweep.integration-spec.ts`) proving the full lifecycle in contracts/heartbeat-sweep.md's
"Shared invariant" list — dedup, reactive recovery, re-silence-after-close, cross-tenant isolation,
and the coverage endpoint's honesty under a simulated stale sweep.
**Target Platform**: Linux server (core-api container).
**Project Type**: Web service (NestJS monorepo) — backend-only; no web/UI change in this story (no
acceptance criterion asks for a coverage dashboard panel — the read endpoint alone satisfies User
Story 3).
**Performance Goals**: N/A beyond the existing Cron-sweep characteristics feature 040 already
established — one pass over all registered heartbeats every 5 minutes (research.md R6), each
heartbeat evaluated with a single indexed lookup.
**Constraints**: MUST NOT open a second incident for an already-open silence episode (FR-003);
MUST NOT change incident status from the sweep or recovery path (FR-004/Principle V); a failed
sweep pass MUST NOT be recorded as successful (FR-010); recovery MUST be visible without waiting
for the next sweep pass (SC-003).
**Scale/Scope**: One new small library (`libs/heartbeat-sweep`, event types + pure decision
function), one new NestJS module/service in `apps/core-api`, two new timeline event types, one new
read endpoint, zero new Prisma models, zero new npm dependencies.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: Reuses the already-adopted `@nestjs/schedule` for the sweep; no new
  scheduling, locking, or workflow library introduced. PASS.
- **II. Security & Multi-Tenant Isolation First**: The sweep's cross-tenant read is a system-actor
  operation with no session context (mirrors feature 040's reconcile sweep and feature 051's
  expiry sweep, both already-accepted precedents for a system-level cross-tenant scan); every
  incident it opens and every event it appends is scoped to that heartbeat's own tenant, and the
  new coverage endpoint is session+policy-guarded per-tenant like every other org-scoped read.
  PASS.
- **III. Built for Scale & Statelessness**: The sweep is a stateless Cron pass safe under multiple
  replicas with an explicitly documented, bounded residual race (research.md R6) — same accepted
  posture as feature 040's `SelfMonService.locks` comment and `slo-evaluator.service.ts`. PASS.
- **IV. Event-Sourced Truth & Auditability**: Two new timeline event types
  (`heartbeat.silence.marked`, `heartbeat.silence.recovered`) represent genuinely new facts with
  no existing home (research.md R2) — normal, expected use of event-sourcing per this principle,
  not a deviation. The incident opened is an ordinary incident on the ordinary event log; no
  parallel state store. PASS.
- **V. Human-in-the-Loop**: The sweep and recovery hook are read+append-only with respect to
  incident status — they never call anything that changes `status` (FR-004). Closing a silence
  incident is exclusively a human action through the existing incident-closure surface, unchanged
  by this feature. PASS.
- **VI. Monorepo & Framework Discipline**: Ordinary NestJS service/controller inside
  `apps/core-api`, plus one new small shared lib under `libs/`, matching `libs/self-monitoring`'s
  existing shape. No new deployable service. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: FR-001–FR-011 and SC-001–SC-005 are each directly
  testable; a Testcontainers suite is planned covering the full episode lifecycle including the
  cross-tenant and stale-coverage cases specifically, not just the happy path. PASS.

No violations requiring a Complexity Tracking entry.

## Project Structure

### Documentation (this feature)

```text
specs/067-heartbeat-sweep/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md         # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
│   └── heartbeat-sweep.md
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/heartbeat-sweep/                              # NEW small shared lib (mirrors libs/self-monitoring)
├── src/
│   ├── events.ts                                  # HEARTBEAT_SWEEP_EVENT_TYPES, payload types
│   ├── decision.ts                                 # pure sweep decision function (data-model.md's table)
│   └── index.ts

apps/core-api/src/heartbeat-sweep/                  # NEW module
├── heartbeat-sweep.module.ts
├── heartbeat-sweep.service.ts                      # sweep() [@Cron] + onPing() + episode lookup
├── heartbeat-sweep.controller.ts                    # GET /o/:slug/heartbeats/coverage

apps/core-api/src/heartbeats/                       # sibling story #224's module (not yet merged)
└── heartbeats.service.ts                           # MODIFY (blocked on #224): recordPing() calls
                                                      # HeartbeatSweepService.onPing() as its last step

apps/core-api/test/integration/
└── heartbeat-sweep.integration-spec.ts              # NEW
```

**Structure Decision**: Single project (NestJS monorepo). A new small `libs/heartbeat-sweep`
(pure logic + event vocabulary, testable without infrastructure, mirroring `libs/self-monitoring`)
plus a new `apps/core-api/src/heartbeat-sweep/` module. The one cross-module edit
(`heartbeats.service.ts`) is confined to sibling story #224's own file and is explicitly
`[BLOCKED: #224]` until that branch merges. No new deployable app, no new npm dependency, no new
Prisma model.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

None.
