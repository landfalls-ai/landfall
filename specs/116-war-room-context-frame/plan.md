# Implementation Plan: War-Room Context Frame

**Branch**: `116-war-room-context-frame` | **Date**: 2026-08-15 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/116-war-room-context-frame/spec.md`

## Summary

The edge/agent live-investigation loop pollutes the incident's durable timeline with presence
noise (a real 3-edge-agent incident produced 2,034 timeline events, 2,006 of them heartbeats),
hands a newly-joined investigator a bare event-type count instead of a usable brief, and ranks
"what changed since I last looked" by recency instead of relevance — so a directed human question
can be silently buried under routine widget-build plumbing. This plan: (1) moves participant
presence out of the durable timeline into an ephemeral, TTL'd store published on the existing
realtime channel, mirroring feature 048's `voice.partial` precedent exactly; (2) adds a pure
`libs/context-frame` projection, mirroring `libs/edge-consolidation`'s shape, that folds the
timeline (reusing feature 029/034's `admittedOnly`/`excludeQuarantined`/`classifyClaims` and
feature 027's remediation projection verbatim) plus the new presence store into one
freshness-stamped `ContextFrame`; (3) classifies "what changed" into addressed-to-you /
substantive-from-others / routine-counted-only, replacing today's "newest 5, rest counted" rule;
(4) exposes all of this through exactly one new internal `ContextStore`-shaped port with exactly
one implementation (today's Postgres timeline + the chosen presence store) — deliberate,
narrow groundwork for a separately-scoped follow-up feature (117) that formalizes this seam into
a swappable driver contract, without this feature building that abstraction itself.

## Technical Context

**Language/Version**: TypeScript (NestJS on Node.js) for `apps/core-api` and all `libs/*`; ESM
JavaScript (Node ≥22) for the edge bridge in `external/landfall-cli` (public submodule, separate
repo — CLI-side changes are a follow-up PR there, not part of this monorepo feature; see
CLAUDE.md's cross-repo discipline).
**Primary Dependencies**: `@nestjs/*` (existing), `socket.io` (existing realtime gateway), the
persistence layer in `libs/persistence` (Prisma over PostgreSQL), `ioredis` (existing core-api
dependency — research.md D1 confirms zero new dependency is needed).
**Storage**: PostgreSQL (existing event-sourced `incident_events`/timeline — unchanged schema,
still the sole source of durable truth per Principle IV) for durable knowledge; Redis (already
wired into core-api, see `apps/core-api/src/slo/slo-burn-rate.cache.ts` for the existing pattern
this feature copies — research.md D1-D3) for presence only, TTL'd, never backed up or replayed.
**Testing**: Jest (`pnpm nx test <project>`) for unit tests on `libs/context-frame` and
`apps/core-api`; Testcontainers-backed integration specs (`pnpm nx run-many -t test:integration`,
manual `workflow_dispatch` in CI) for the new read endpoint and the presence-store/realtime
interaction, mirroring the existing `edge.integration-spec.ts`-shaped tests.
**Target Platform**: Linux server (existing AWS/Fly deployment targets; no new deployment target).
**Project Type**: Web application (existing NestJS backend `apps/core-api` + React frontend
`apps/web`, monorepo) — this feature adds one new pure library (`libs/context-frame`), extends
one existing backend module (`apps/core-api/src/edge`), and adds one new read-only surface;
`apps/web` changes, if any, are presence-display-only (feeding an existing live-presence UI that
already reads projected presence, not a new page).
**Performance Goals**: Join/brief response assembled from one bounded read (no full-timeline scan
per SC-002); presence write/read path removed from the durable-append hot path entirely; the
remaining `EdgeService.append()`/`grant()` durable-write path no longer reads the full timeline to
allocate `seq` or verify a join grant (research.md D5 — an indexed aggregate + a targeted lookup,
not a new lock).
**Constraints**: Zero regression to feature 029/034's quarantine/admission read path (SC-005);
zero new durable timeline event type (presence becomes ephemeral, not a new kind of durable
event); exactly one storage implementation behind the new port (FR-011); no change to who decides
what (identity, tenancy, vetting, approval — FR-012/FR-013 unchanged).
**Scale/Scope**: Incident-scoped (per-incident timeline + per-incident presence), tenant-isolated
throughout (existing `withTenant`/RLS discipline). Representative real-world volume already
measured: ~2,000 timeline events on a 3-concurrent-edge-agent incident before this fix, expected
to drop by roughly the ~98% heartbeat proportion after it (SC-001).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Status |
|---|---|---|
| I. Buy/Adopt Over Build | Resolved in research.md D1: Redis (`ioredis`) is already an adopted core-api dependency with three existing ephemeral-store precedents (`SloBurnRateCache`, `sign-in-state.store.ts`, the Socket.IO Redis adapter). Zero new dependency. | PASS |
| II. Security & Multi-Tenant Isolation First | No new authorization surface — the new read endpoint sits behind the existing session/edge-token guards that already protect `GET :id/events`; FR-012 explicitly forbids weakening quarantine/admission; presence store keys MUST be tenant+incident-scoped exactly like every other tenant-scoped store in this codebase. | PASS (verify tenant-scoping of the presence key shape in data-model.md) |
| III. Built for Scale & Statelessness From Day One | Presence moves OUT of a single-writer durable log into a store designed for high-frequency, TTL'd, multi-replica-safe writes — this is a scale IMPROVEMENT over today's design, not a new statefulness risk, provided the chosen store is itself already multi-instance-safe (Redis, not in-process memory) per FR-001's "system" scope (not "this instance"). | PASS, contingent on research.md's store choice being multi-replica-safe |
| IV. Event-Sourced Truth & Immutable Auditability | The durable timeline stays the sole source of truth for durable knowledge; presence is explicitly NOT truth (ephemeral, TTL'd) and was never meant to be — this brings the implementation in line with the principle rather than away from it (today's design incorrectly treats a liveness ping as an immutable audited fact). Zero change to append immutability, ordering, or provenance for anything that remains durable. | PASS — this feature is a correction toward the principle |
| V. Human-in-the-Loop for State-Changing Actions | No new state-changing/automation surface; this feature only changes what is read and how it's ranked. FR-013 makes this explicit. | PASS |
| VI. Monorepo & Framework Discipline (NestJS) | New library follows the existing `libs/edge-consolidation` Nx/NestJS-adjacent pure-library pattern exactly (confirmed in research.md); new endpoint is an ordinary NestJS controller method on an existing or sibling module, using existing Guards/Pipes — no new framework, no bespoke plumbing. | PASS |
| VII. Spec-Driven, Test-Backed Delivery | spec.md's 6 success criteria are all measurable; this plan's research.md/data-model.md/quickstart.md are produced before implementation; the existing feature 029/034 regression suite (SC-005) is the eval gate for "did this silently regress vetting." | PASS |
| Integration documentation (Workflow & Quality Gates) | N/A — this feature adds no new externally-facing integration (telemetry source, cloud account, comms provider, auth provider); it changes an existing internal MCP tool's response content only. | N/A |

No Constitution violation. Every gate is PASS after research.md's Phase 0 findings (below); no
Complexity Tracking entry is needed.

*Post-Phase-1 re-check*: data-model.md and contracts/edge-context-api.md introduce no new
database table, no new durable event type, no new auth surface, and exactly one new library
(`libs/context-frame`) and one new port class (`RoomStatePort`) — the design matches this table
with nothing new to re-gate.

## Cross-repo note (not a Constitution gate, recorded for visibility)

This feature is the monorepo half of a two-repo change (research.md D12). `external/landfall-cli`
is not touched here; a follow-up PR in `landfalls-ai/landfall-cli` consumes the endpoints this
feature ships. This inherits, and does not add to, the existing recorded Principle VI deviation
for the CLI's separate-repo existence (spec 050).

## Project Structure

### Documentation (this feature)

```text
specs/116-war-room-context-frame/
├── plan.md                        # This file
├── research.md                    # Phase 0 output — 12 decisions (D1-D12)
├── data-model.md                  # Phase 1 output — ContextFrame, FrameDelta, RoomStatePort
├── contracts/
│   └── edge-context-api.md        # Phase 1 output — the two new GET routes + presence.updated
├── quickstart.md                  # Phase 1 output — manual + automated verification
├── checklists/
│   └── requirements.md            # From /speckit-specify — already passing
└── tasks.md                       # Phase 2 output (/speckit-tasks — not this command)
```

### Source Code (repository root)

```text
libs/context-frame/                        # NEW — pure library, copies libs/edge-consolidation's shape
├── project.json  package.json  tsconfig*.json  jest.config.ts
├── src/
│   ├── index.ts                            # barrel: export *
│   ├── types.ts                            # ContextFrame, FrameDelta, DeltaItem, etc. (data-model.md)
│   ├── brief.ts                            # assembleFrame(): projectState + excludeQuarantined +
│   │                                        #   admittedOnly + classifyClaims + projectTracks (D7)
│   └── delta.ts                            # classifyDelta(): addressed/substantive/routine (D8)
└── test/
    ├── brief.spec.ts
    └── delta.spec.ts

apps/core-api/src/edge/
├── room-state.port.ts                      # NEW — RoomStatePort interface + RoomStateService impl
├── room-state.port.spec.ts                 # NEW — unit tests (presence fail-as-miss, etc.)
├── room-state-exclusivity.structural.spec.ts  # NEW — the FR-011 "exactly one implementation" gate
├── edge.controller.ts                      # MODIFIED — two new @Get() routes (context/frame, context/delta, context/search)
├── edge.service.ts                         # MODIFIED — append()/grant() read-cost fix (research.md D5)
└── edge.module.ts                          # MODIFIED — provide RoomStatePort

apps/core-api/src/realtime/
└── realtime.publisher.ts                   # MODIFIED — new publishPresenceUpdated() (D4)

apps/core-api/src/vetting/
└── context-filter.ts                       # UNCHANGED (D11 structural gate asserts this)

apps/web/src/features/warroom/hooks/
├── useLiveRoom.ts                          # MODIFIED — socket.on('presence.updated', ...) (D4)
└── usePresence.ts                          # UNCHANGED (stays as the degraded-fallback poll)

apps/core-api/test/integration/
└── edge-context-frame.integration-spec.ts  # NEW — the endpoint contract, presence live-update,
                                             #   and SC-005 regression proof (existing suites unmodified)

tsconfig.base.json                          # MODIFIED — one new path-alias line for @landfall/context-frame

external/landfall-cli/                      # NOT MODIFIED in this feature — see research.md D12;
                                             #   consumed by a follow-up PR in landfalls-ai/landfall-cli
```

**Structure Decision**: Web application (existing NestJS backend `apps/core-api` + React frontend
`apps/web`, Nx monorepo). One new pure library (`libs/context-frame`), one new class
(`RoomStatePort`) in the existing `apps/core-api/src/edge` module, two small existing-file edits
(`realtime.publisher.ts`, `useLiveRoom.ts`) each adding one function/handler mirroring an existing
one verbatim, and one new integration spec. No new app, no new module, no new deployment target.

## Complexity Tracking

No Constitution Check violations to justify — see the Constitution Check table above (all PASS).
