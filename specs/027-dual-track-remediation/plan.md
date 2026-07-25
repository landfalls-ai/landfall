# Implementation Plan: Dual-Track Remediation (Fast Stabilization + Root-Cause Mitigation)

**Branch**: `027-dual-track-remediation` | **Date**: 2026-07-25 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/027-dual-track-remediation/spec.md`

## Summary

While an incident is OPEN, the investigator agent maintains **two tagged remediation proposals** — a `fast-stabilization` track (quickest, possibly temporary/dirty action to regain stability) and a `production-mitigation` track (durable, root-cause fix) — and keeps a single live **remediation widget** (`w-remediation`) showing both. Technically this is a thin extension over existing features: each track proposal is an ordinary feature-007 proposal carrying a `track` tag + track-specific metadata, so approval/dry-run/execute machinery is **reused unchanged**; a new pure lib `libs/dual-track` projects the current proposal per track (latest-supersedes) from the event timeline and renders the widget; and the diagnosis initial-run (004) + chat-reactive refresh loop (026) are extended to emit/refresh both tracks. No new execution capability — the only registered write adapter stays the dry-run `SimulationWriteAdapter`.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (pnpm + Nx monorepo)
**Primary Dependencies**: NestJS 11 (core-api `DiagnosisModule` + `RemediationModule`), existing `libs/remediation` (state machine, guard, adapters, version hash), `libs/events`/`libs/persistence` (event-sourced timeline + outbox), `libs/dashboard-engine` (widget realization), React 18 web renderer
**Storage**: PostgreSQL event store (append-only incident timeline) + read-model projections; no new tables — new event *types* only
**Testing**: Jest unit specs (pure `libs/dual-track` — TDD, mirrors `libs/remediation` gate tests) + core-api Testcontainers integration (mirrors `chat-reaction.integration-spec.ts`)
**Target Platform**: Linux containers (Fly.io/K8s), multi-instance behind Redis-adapter realtime
**Project Type**: Web application — NestJS backend services + React SPA in one monorepo
**Performance Goals**: Fast-stabilization proposal within 60s of first qualifying finding (SC-002); widget reflects a track change within 5s for all viewers (SC-004)
**Constraints**: Propose-only (0 unapproved executions, SC-003); event-sourced + tenant-isolated; chat/telemetry treated as untrusted data; agent claims carry provenance
**Scale/Scope**: Per-incident, small event volume; reuses existing multi-instance realtime fan-out

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build — Core-Only**: PASS. No new infrastructure. Reuses `libs/remediation` (execution/approval), the event bus, dashboard engine, and diagnosis agent. Only new code is Landfall-core logic (the two-track projection + widget). No OSS evaluation needed (nothing infra-shaped introduced).
- **II. Security & Multi-Tenant Isolation**: PASS. All reads/writes stay incident-scoped and tenant-isolated via the existing persistence guards; no new external system access; proposals default to no-effect (propose-only).
- **III. Scale & Statelessness**: PASS. State lives only in the event timeline; both the projection and widget are pure functions of events, so any instance can serve any viewer. Refresh rides the existing outbox→realtime fan-out.
- **IV. Event-Sourced Truth & Immutable Audit**: PASS. Tracks are a projection; supersession is a new appended event, never a mutation. Every proposal carries author + provenance (each claim → supporting finding/hypothesis/telemetry).
- **V. Human-in-the-Loop**: PASS — this is the crux. BOTH tracks are propose-only and route through feature-007's approval gate (dry-run preview → explicit human approval bound to the proposal version → at-most-once execute). Agents never auto-execute; the only registered adapter is the dry-run `SimulationWriteAdapter`.
- **VI. Monorepo & NestJS Discipline**: PASS. New pure logic in a monorepo lib (`libs/dual-track`); wiring in the existing NestJS `DiagnosisModule`/`RemediationModule` using established patterns (no new service scaffolding).
- **VII. Spec-Driven, Test-Backed**: PASS. Following specify→plan→tasks→analyze→implement; pure lib gets unit gate tests, wiring gets a Testcontainers integration test.

**Result: PASS — no violations, Complexity Tracking not required.**

## Project Structure

### Documentation (this feature)

```text
specs/027-dual-track-remediation/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/           # Phase 1 output (event + widget + HTTP contracts)
└── tasks.md             # Phase 2 output (/speckit-tasks)
```

### Source Code (repository root)

```text
libs/dual-track/                       # NEW — pure, framework-free (mirrors libs/remediation)
├── src/
│   ├── types.ts                       # RemediationTrack, FastStabilizationProposal, ProductionMitigationProposal, provenance
│   ├── tracks.ts                      # projectTracks(events) → {fast, mitigation} current + versioned history (supersede)
│   ├── proposal-builder.ts            # build track-tagged agent.remediation.proposed inputs (maps to 007 ProposalInput)
│   ├── widget.ts                      # W_REMEDIATION_ID + buildRemediationWidget(tracks) → logView/spec lines
│   ├── events.ts                      # event type constants + payload builders/guards for track proposals
│   └── index.ts
├── test/                              # Jest unit gate tests (TDD)
└── jest.config.ts / tsconfig*.json

apps/core-api/src/diagnosis/           # EXTEND (004 initial run + 026 reactive loop)
├── diagnosis.service.ts               #   emit BOTH tracks on the initial diagnosis run + upsert w-remediation
├── chat-reaction.service.ts           #   refresh affected track on new finding/hypothesis/reaction; supersede + re-upsert
└── remediation-widget.ts             # NEW — shared w-remediation definition (mirrors status-widget.ts)

apps/core-api/src/remediation/         # EXTEND minimally
├── remediation.service.ts             #   carry `track` through propose(); list() groups by track
└── remediation.controller.ts          #   expose current tracks (GET) — approve/execute endpoints reused as-is

apps/web/src/…                         # EXTEND — remediation widget renderer/card (two visibly-distinct tracks,
                                        #   temporary badge + follow-up pointer); reuses live-canvas widget plumbing

apps/core-api/test/integration/        # NEW — dual-track.integration-spec.ts (Testcontainers)
```

**Structure Decision**: Web-application layout. The pure decision logic goes in a new framework-free lib `libs/dual-track` (unit-testable in isolation, exactly like `libs/remediation`/`libs/edge-consolidation`), while all NestJS wiring extends the existing `DiagnosisModule` and `RemediationModule` — no new deployable service, honoring reuse (Principle I) and NestJS discipline (Principle VI).

## Complexity Tracking

> No Constitution Check violations — section intentionally empty.
