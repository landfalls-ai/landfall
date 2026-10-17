# Implementation Plan: Business impact v2

**Spec**: `spec.md` · **Research**: `../20261017-business-process-impact/research-competitors.md` · **Base**: v1, `../20261017-business-process-impact/plan.md`

## Approach

Each slice is one small PR to `dev`, default-OFF behind the existing `BUSINESS_IMPACT_ENABLED`, verified by unit tests, the real-Postgres integration spec and screenshots, then merged once `verify` is green.

## Slice 1 (built): levels, impact windows, recovery clock

- **No migration and no new event type.** The level rides the existing server-only `process.impact_reported` payload as an optional `level`. Old events (no level) stay valid and render as "affected, level not stated".
- **Pure folds** in `libs/architecture-map/src/impact-reports.ts`: `projectImpactReports` now carries the level; `projectImpactWindows` derives per-process windows from event `occurredAt`; `rollUpLevel` is worst-wins.
- **Traversal** (`impact.ts`): takes optional `windows` and `asOf`; entries gain `level`, `impactWindow`, `recovery` only when the incident has any level or window, so v1 output for v1 inputs is unchanged key-for-key. `recoveryClock` is pure: the only "now" is `asOf`.
- **Determinism**: the room route passes `asOf = now`; the manager brief passes none, so an open impact there is always `running` and the brief shows absolute times only.
- **Brief** (`libs/mcp-gateway/src/brief.ts`): level words in the paragraph, a separate "Working again" sentence, `impactStartedAt`/`impactEndedAt`/`recoveryTargetAt`/`recoveryOutcome` on each section entry. No new `@landfall` import.
- **API**: `POST .../process-impact` accepts optional `level` (zod enum); same-level repeats are no-ops; the GET adds `myLevels`. Same routes, so the Edge proxy allow-list is unchanged.
- **Room panel**: level buttons (Degraded, Partial outage, Full outage), Working again, Withdraw; timing line in fixed `HH:MM UTC` (never locale) with the breach stated plainly.
- **Decision recorded**: no backdated start in this slice (research item 1 suggests one); the window starts at the first report. A backdate is a small follow-up that needs its own validation (not before the incident opened, not in the future).

## Later slices (design notes, to be confirmed when built)

- **Slice 2, SLO evidence**: binding stored as a new tenant-scoped table or a profile column; evidence rule reuses `libs/slo` burn computation; evidence kind `slo-burn`; established only when the binding is marked authoritative.
- **Slice 3, postmortem + calibration**: business section built in the scribe from the same projections; per-link outcome counters folded from resolved incidents (no new storage if derivable from timelines within a bound, otherwise a small projection table); proposals surface as review items, never deletions.
- **Slice 4, catalog checks**: forward walk from each process over technical elements carrying an RTO; tier bands as a fixed table.
- **Slice 5, status view**: one read-only aggregate route across open incidents, tenant-scoped, reusing `computeFromTimeline`.
- **Slice 6, subscriptions**: blocked on the operator's approval question.

## Constitution check

Principle II (tenant isolation): no new table in slice 1. Principle IV (event-sourced truth): the level is part of the event, windows are projections. Principle V (human in the loop): levels are human reports; nothing is sent. Principle VII (test-backed): unit + integration + screenshots per slice.
