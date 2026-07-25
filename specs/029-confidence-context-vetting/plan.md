# Implementation Plan: Confidence & Context Vetting (Wrong-Context Flagging + Quarantine + Path Confidence)

**Branch**: `029-confidence-context-vetting` | **Date**: 2026-07-26 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/029-confidence-context-vetting/spec.md`

## Summary

Any participant (human, guest, or agent) can **flag** a specific context item (a chat message or a finding, referenced by its immutable timeline event) as wrong/misleading; humans and agents then **vote** concur/dissent; when the down-vote tally crosses a corroborated, configurable threshold (or a human overrides) the item is **quarantined**. Quarantine is enforced as a **projection filter at two ingestion boundaries**: (1) the main war-room feed (the web client re-projects and hides quarantined items) and (2) — the safety-critical one — the **agent context-window assembly** in `diagnosis.service.ts` (`ports.room.updates`) and `chat-reaction.service.ts` (`react()`), so no agent turn that begins after quarantine can ingest or cite the item. A parallel **confidence vote on candidate paths/hypotheses** surfaces the room's favored direction. Quarantine is **reversible** (human appeal/restore) and **hide-not-delete** (the underlying event is never mutated). At close, a **wrong-context summary** is folded into the postmortem alongside the existing ledger sections.

All decision logic lives in a new pure lib **`libs/vetting`** (types + event helpers + `projectVetting()` tally/quarantine projection + confidence-path projection + wrong-context-summary builder), mirroring `libs/dual-track`/`libs/scribe`. Core-api wires it into the existing `DiagnosisModule` (the exclusion filter + a new `VettingModule`/controller for flag/vote/appeal/override HTTP), and `libs/scribe` gains an optional summary section. No new tables — only new event *types* on the existing timeline. A vote **only changes visibility/ingestion**, never the item's trust level: context stays untrusted data (injection-safe) regardless of votes.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (pnpm + Nx monorepo)
**Primary Dependencies**: NestJS 11 (core-api `DiagnosisModule`, new `VettingModule`, `ScribeModule`); `@landfall/events` (outbox → NATS + `DomainEvent` envelope); `@landfall/persistence` (`withTenant` RLS + timeline store); `@landfall/edge-consolidation` (`ActorRef`, `sanitizeDisplayName`/`initialsOf`); `@landfall/scribe` (postmortem projection); React 18 web feed renderer
**Storage**: PostgreSQL event store (append-only incident timeline) + read-model projections; **no new tables — new event types only** (core `projectState` ignores unknown types, so vetting events fold in a dedicated projection)
**Testing**: Jest unit gate tests for pure `libs/vetting` (TDD, mirrors `libs/dual-track`/`libs/scribe`); core-api Testcontainers integration (mirrors `chat-reaction.integration-spec.ts`) — including the flag→vote→quarantine→**agent-context-exclusion**→end-summary path
**Target Platform**: Linux containers (K8s), multi-instance behind the Redis Socket.IO adapter for realtime fan-out
**Project Type**: Web application — NestJS backend services + React SPA in one monorepo
**Performance Goals**: Quarantined item leaves the feed within 5s for all viewers (SC-002); restore re-admits within 5s (SC-007); favored-path view updates within 5s (SC-008)
**Constraints**: Quarantined context reaches 0% of agent context windows (SC-001, the core safety property); voting never turns context into an agent instruction (SC-004, injection-safe); no lone actor can quarantine (SC-005); 100% attributed + event-sourced (SC-006); reversible (SC-007); tenant-isolated + incident-scoped
**Scale/Scope**: Per-incident, low event volume; reuses the existing outbox→NATS→Socket.IO multi-instance fan-out and RLS tenancy unchanged

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build — Core-Only**: PASS. No new infrastructure. Reuses the event bus/outbox, RLS tenancy, realtime fan-out, identity/attribution, diagnosis-agent context assembly, and the postmortem projection. The only new code is Landfall-core logic (the vote tally + quarantine decision + summary projection). Nothing infra-shaped is introduced, so no OSS evaluation is required (noted in research.md).
- **II. Security & Multi-Tenant Isolation**: PASS — **and central to this feature**. The **quarantine filter is a trust-boundary/injection-safety mechanism**: it removes voted-wrong context from the two agent-context-assembly boundaries (`diagnosis.service.ts` `ports.room.updates`, `chat-reaction.service.ts` `react()`) and from the room feed, so wrong context cannot be *injected* into an agent's reasoning. Crucially, filtering changes only **which** items enter — items that do enter remain untrusted data (a vote never elevates content to an instruction; FR-007/SC-004), preserving the existing 026 injection-safety posture. All vetting reads/writes stay incident-scoped and tenant-isolated via the existing `withTenant` RLS; flag/vote endpoints are authorization-checked and default-deny; rate limits + one-vote-per-voter + distinct-voter corroboration stop a lone actor (human or agent) from suppressing valid context (SC-005).
- **III. Scale & Statelessness**: PASS. All vetting state is a **pure projection of the event timeline**; any instance can serve any viewer/turn. Quarantine propagation rides the existing outbox→NATS→Socket.IO `incident.event` fan-out; no in-memory authority.
- **IV. Event-Sourced Truth & Immutable Audit**: PASS — **and central**. Every flag, vote, quarantine, restore, and override is an **appended immutable event** (`context.flagged` / `context.voted` / `context.quarantined` / `context.restored` / `context.override` / `path.confidence.voted`); quarantine is **hide-not-delete** (the referenced event is never mutated; full replay/audit intact, FR-018). Every vetting event carries **attribution + provenance** (participant `{displayName,initials,kind}`, referenced `sourceSeq`) — no unsourced assertions; the tally/state is derived, never independently mutated.
- **V. Human-in-the-Loop**: PASS. Quarantine is derived from the room's votes but a **human can always override** in either direction (FR-009) and can **appeal/restore** any quarantined item (FR-008); the path-confidence tally is one input, never a binding automated decision (FR-012). Agents propose/vote; they never unilaterally suppress human context (corroboration minimum, FR-013).
- **VI. Monorepo & NestJS Discipline**: PASS. New pure logic in a monorepo lib (`libs/vetting`); wiring via a new NestJS `VettingModule` (controller + service using existing Guards/tenant context/`@nestjs/throttler` rate limiting) and a minimal extension of `DiagnosisModule` + `libs/scribe`. No bespoke framework primitives.
- **VII. Spec-Driven, Test-Backed**: PASS. specify→plan→tasks→analyze→implement; pure lib gets unit gate tests (tally threshold, corroboration, one-vote-per-voter, quarantine/restore transitions, summary completeness), and a Testcontainers integration test proves the full flag→vote→quarantine→**agent-context-exclusion**→end-summary path (the SC-001 gate).

**Result: PASS — no violations, Complexity Tracking not required.**

## Project Structure

### Documentation (this feature)

```text
specs/029-confidence-context-vetting/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/           # Phase 1 output (vote/flag/appeal HTTP + agent-context-filter + event + summary contracts)
└── tasks.md             # Phase 2 output (/speckit-tasks)
```

### Source Code (repository root)

```text
libs/vetting/                          # NEW — pure, framework-free (mirrors libs/dual-track / libs/scribe)
├── src/
│   ├── types.ts                       # VettingState, Flag, Vote, ConfidenceTally, QuarantineDecision, PathConfidence, ProvenanceRef (reuse shape)
│   ├── events.ts                      # VETTING_EVENT_TYPES + payload builders/guards (context.flagged/voted/quarantined/restored/override, path.confidence.voted)
│   ├── vetting.ts                     # projectVetting(events, policy) → per-item state + tally + quarantined-seq set (pure, total)
│   ├── policy.ts                      # quarantine decision: threshold + distinct-voter corroboration + self-retraction + human override
│   ├── confidence.ts                  # projectPathConfidence(events) → attributed per-path tally + favored direction
│   ├── summary.ts                     # buildWrongContextSummary(vetting) → end-of-incident section entries
│   └── index.ts                       # barrel
├── test/                              # Jest unit gate tests (TDD)
├── package.json / project.json / jest.config.ts / tsconfig*.json

apps/core-api/src/vetting/             # NEW NestJS module (flag/vote/appeal/override + read projections)
├── vetting.controller.ts             #   POST flag/vote/appeal/override; GET vetting state + path confidence
├── vetting.service.ts                #   append vetting events (appendEvent/appendSystemEvent), rate-limit, apply projectVetting
└── vetting.module.ts

apps/core-api/src/diagnosis/           # EXTEND — the SAFETY ENFORCEMENT POINT
├── diagnosis.service.ts               #   ports.room.updates: exclude quarantined seqs from the agent context window
└── chat-reaction.service.ts          #   react(): exclude quarantined findings/messages from the assembled context

libs/scribe/src/                       # EXTEND — end-of-incident summary section
├── types.ts                           #   add WrongContextSection + optional field on PostmortemDraft (mirror `voice?`)
└── postmortem.ts                      #   fold vetting events → buildWrongContextSection(...) (mirror buildVoiceSection)

apps/web/src/…                         # EXTEND — flag/vote UI on feed items; quarantined "under review" area (hidden from main feed);
                                        #   path-confidence panel; reuses the `incident.event` realtime channel + re-projection

apps/core-api/test/integration/        # NEW — vetting.integration-spec.ts (Testcontainers): flag→vote→quarantine→
                                        #   agent-context-exclusion→restore→end-summary
tsconfig.base.json                     # EXTEND — register "@landfall/vetting" path alias (alphabetical)
```

**Structure Decision**: Web-application layout. The vote-tally / quarantine-decision / confidence / summary logic is pure and goes in a new framework-free lib `libs/vetting` (unit-testable in isolation, exactly like `libs/dual-track` / `libs/scribe` / `libs/edge-consolidation`). The **agent-context-exclusion enforcement point** is the existing context-assembly code in the `DiagnosisModule` (`diagnosis.service.ts` `ports.room.updates` + `chat-reaction.service.ts` `react()`) — feature 029 adds a filter there rather than a new ingestion path, so the SC-001 safety property is enforced exactly where context enters an agent. Flag/vote/appeal/override are a thin new NestJS `VettingModule`; the end summary extends `libs/scribe`. No new deployable service and no new tables — honoring reuse (Principle I), event-sourcing (Principle IV), and NestJS discipline (Principle VI).

## Complexity Tracking

> No Constitution Check violations — section intentionally empty.
