# Implementation Plan: Edge-Agent Consolidation

**Branch**: `006-edge-agent-consolidation` | **Date**: 2026-07-23 | **Spec**: [spec.md](./spec.md)

## Summary

Multiple members each join one incident with their own edge agent and consolidate their work onto the
**single shared event-sourced timeline**, each contribution stamped with `humanActorId` +
`agentInstanceId`. The room derives **presence** (who's here + which agent), a **live "who's doing what"
activity summary**, and a **per-member sub-tab** (that member's own trail) — all as **projections over
the timeline** (no new store). An edge agent may **propose** a remediation (approval-gated, propose-only
— execution is 007). Built on 001 (timeline + realtime + authz + tenant isolation), 002 (read-only
proxied data), 004/005 (agent + live canvas).

Approach: a small plain-TS lib **`libs/edge-consolidation`** holds the actor-model types, the
contribution event builders, and the **pure projection functions** (presence / activity-summary /
member-trail) — jest-testable with no containers (the merge gate). A new core-api **`EdgeModule`**
(controller + service) exposes the server-side **edge contract** the Edge Bridge calls
(join/heartbeat/leave/contributions + presence/summary reads), appending events via the existing
`IncidentsService` (human actor = session subject) with the actor-model fields in the payload. The web
gains a presence roster + activity summary + per-member sub-tab filter. The `warroom` CLI / stdio-MCP
transport is a documented follow-up (contract-first).

## Technical Context

**Language/Version**: TypeScript (CommonJS, ES2023), Node 22. **Primary Dependencies**: NestJS 11,
existing `IncidentsService`/realtime/authz; React/Vite web; new lib is dependency-free TS.
**Storage**: none new — event-sourced on the incident timeline (Postgres, RLS). **Testing**: jest unit
for the projection lib (gate); typecheck for the module/web; integration (booted Nest) deferred like
005. **Project Type**: web app in the Nx monorepo. **Constraints**: read-only + credential-proxied +
approval-gated + tenant/incident-scoped; untrusted edge content; propose-only. **Scale/Scope**: many
members per incident; presence/summary bounded by recent activity.

## Constitution Check

- **I — Buy/adopt; CNCF-first**: No new infra. Reuses timeline, realtime fan-out, authz, audit. New lib
  is pure TS. **PASS.**
- **II — Security & tenant isolation**: Edge grant is incident+tenant scoped, read-only by default;
  agentInstanceId collisions rejected; edge content untrusted (cannot widen scope / write / execute);
  reuses existing per-tenant authz (PoliciesGuard `member`). **PASS.**
- **III — Scale/stateless**: Presence/summary are projections; realtime fan-out already multi-node.
  **PASS.**
- **IV — Event-sourced + provenance**: Join/leave/heartbeat/contribution are timeline events with actor
  + provenance; all views reconstructable from the log. **PASS.**
- **V — Human-in-the-loop**: Edge agents may only *propose* (approval-gated); no execution path here.
  **PASS.**
- **VI — Monorepo/NestJS**: New `EdgeModule` under `apps/core-api`, new `libs/edge-consolidation`, web
  in `apps/web`. **PASS.**
- **VII — Spec-driven + tests as gates**: The projection lib has a jest spec incl. a security
  (scope/collision) regression; contract documented. **PASS.**

**No violations — Complexity Tracking not required.**

## Project Structure

```text
libs/edge-consolidation/                 # NEW pure-TS lib (jest-testable projections)
├── src/{index,types,projections,events}.ts
├── test/projections.spec.ts
├── project.json · package.json · tsconfig(.lib|.spec).json · jest.config.ts

apps/core-api/src/edge/                   # NEW EdgeModule
├── edge.controller.ts                    # join/heartbeat/leave/contributions + presence/summary
├── edge.service.ts                       # append via IncidentsService (actor-model payload) + projections
└── edge.module.ts                        # imports IncidentsModule
apps/core-api/src/app.module.ts           # register EdgeModule
apps/core-api/src/incidents/incident-events.ts  # (forward-compatible: edge.* pass through default)

apps/web/src/warroom/WarRoom.tsx          # presence roster + activity summary + per-member sub-tab filter
tsconfig.base.json                        # add @landfall/edge-consolidation path
```

**Structure Decision**: Pure-TS projection lib (gate-testable) + a thin NestJS EdgeModule that reuses
the timeline/authz + web views. No new persistence or transport; the Edge Bridge calls the HTTP contract.

## Complexity Tracking

> No Constitution Check violations — section intentionally empty.
