# Implementation Plan: Chat-Reactive System Agent + Always-Live Investigation Status

**Branch**: `026-chat-reactive-agent` | **Date**: 2026-07-25 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/026-chat-reactive-agent/spec.md`

## Summary

Turn the one-shot Diagnosis Agent into a **continuous chat participant**. A new server-side reactor subscribes to the incident event stream (already published to NATS by the outbox relay) and, on a **human-authored** `chat.message` that is a question or @-mentions the agent, runs a **scoped, read-only** agent turn: it answers from the incident's current state, running its read-only tools only when the question needs fresh data, posts an **`agent.message`** reply back into the chat (rendered as an agent bubble), records any new finding/hypothesis (or a propose-only remediation), and **upserts the single `w-status` widget** (from feature 024) to the latest state. It reacts only while the incident is **open** (incident `status`), at **most once per human message** across replicas (event-sourced reaction marker + durable NATS consumer), with strict loop/injection/rate guards.

## Technical Context

**Language/Version**: TypeScript 5.x / Node 22; NestJS 11 (core-api); React 18 (web); the agent engine is the existing ESM diagnosis lib (feature 004).
**Primary Dependencies**: `@landfall/events` (`NatsEventBus.subscribe` durable push consumers; `OutboxService` already relays every appended incident event to NATS), the feature-004 diagnosis engine + its **read-only** tool ports, `@landfall/persistence` (Prisma), the incident event store + `projectState` (incident `status`), feature-024 `w-status` upsert. **No new runtime dependency** — the trigger reuses the already-adopted NATS bus (Principle I).
**Storage**: PostgreSQL event store (reactions + replies are timeline events; the reaction marker is an event, no new table); Redis/Valkey unchanged (realtime fan-out).
**Testing**: Jest unit (reactor decision logic — pure, table-driven), `node --test` where ESM, Testcontainers integration (real Postgres/NATS: a human chat.message → exactly one agent reply, incl. multi-replica dedupe).
**Target Platform**: Kubernetes (multiple core-api replicas); browsers.
**Project Type**: Web app (NestJS backend + React frontend) + the ESM agent lib.
**Performance Goals**: answer-from-state reply visible in chat in < ~10s (SC-001); tool-using answers longer but bounded; reactor adds no measurable steady-state load when the room is quiet.
**Constraints**: at-most-once per human message across replicas; strict loop guard (react only to `actorType==='human'` `chat.message`); chat text is untrusted (injection-safe); propose-only; incident/tenant scoped; graceful degrade when the model is unavailable (no fabrication, no retry storm).
**Scale/Scope**: multi-tenant, multi-replica; ~1 new backend service (reactor) + small diagnosis-service refactor (extract the reaction turn + `w-status` upsert) + 1 new chat event type + 1 web renderer.

## Constitution Check

*Evaluated against `.specify/memory/constitution.md` v1.0.0. Re-check after Phase 1.*

| Principle | Assessment | Verdict |
|---|---|---|
| **I. Buy/Adopt over Build** | Trigger reuses the already-adopted **NATS** bus + existing outbox relay — no new messaging/infra; the agent reuses the feature-004 engine. | ✅ |
| **II. Security & Isolation** | Reactor is incident/tenant-scoped; chat is untrusted data (injection-safe, never alters guardrails/permissions); default-deny; read-only tools only. | ✅ |
| **III. Scale & Statelessness** | Durable NATS consumer (queue group) + **event-sourced reaction marker** give at-most-once across replicas with no per-node correctness state; reactor is stateless. | ✅ |
| **IV. Event-Sourced Truth & Auditability** | Reactions, replies (`agent.message`), and the at-most-once marker are timeline events; every agent claim carries provenance; agent is the recorded actor. | ✅ |
| **V. Human-in-the-Loop** | No new writes to external systems; remediations stay propose-only; the agent only reads + talks + proposes. | ✅ |
| **VI. Monorepo & NestJS** | New reactor is a NestJS provider in the diagnosis module using the global EventsModule; reuse guards/CQRS. | ✅ |
| **VII. Spec-Driven & Test-Backed** | This flow; contracts (event + chat) updated; unit + integration/eval coverage incl. an adversarial injection/loop test. | ✅ |

**Result**: No violations — Complexity Tracking empty.

## Project Structure

### Documentation (this feature)
```text
specs/026-chat-reactive-agent/
├── plan.md · research.md · data-model.md · quickstart.md
├── contracts/{reactor-and-events.md, chat-reply-and-status.md}
└── checklists/requirements.md
```

### Source Code (repository root)
```text
apps/core-api/src/diagnosis/
├── chat-reaction.service.ts (NEW)   # subscribes to incident events via NatsEventBus;
│                                     # gates (human chat.message · question/@mention · incident open ·
│                                     # at-most-once marker · rate limit); triggers a reaction turn
├── diagnosis.service.ts             # extract a reusable "reaction turn" + the w-status upsert (024)
│                                     # so both Start-investigation AND chat reactions share them
├── diagnosis.module.ts              # provide ChatReactionService (imports global EventsModule)
└── reaction-policy.ts (NEW)         # PURE: shouldReact(event, incidentStatus) + isQuestion/@mention

libs/events/                          # reuse NatsEventBus.subscribe + subjectForEvent (no change expected)
apps/core-api/src/incidents/          # expose incident status to the reactor (read projectState)

apps/web/src/features/warroom/
├── ChatStream.tsx                    # admit `agent.message` into the stream
└── messageRenderers.tsx              # render `agent.message` as an AgentBubble (with provenance)
libs/contracts/                        # `agent.message` event shape (+ reaction marker) if surfaced
```

**Structure Decision**: All backend work lands in the existing `diagnosis` module + the global events lib; web adds one event renderer. No new project (Principle VI). The reactor is a subscriber, decoupled from `IncidentsService` (no circular dep) via the NATS bus.

## Phasing (by spec priority)

- **Phase A (foundational)**: extract from `diagnosis.service` a reusable `runReactionTurn()` + `upsertStatusWidget()` (the 024 `w-status` logic), and a pure `reaction-policy.ts` (`shouldReact`, `isQuestionOrMention`). Unit-tested.
- **Phase B (US1, P1)**: `ChatReactionService` — subscribe to incident events (NATS), gate (human `chat.message` · question/@mention · incident open · at-most-once marker), run an **answer-from-state** turn, post `agent.message`; web renders it. Loop/injection/rate guards (FR-009..FR-013).
- **Phase C (US2, P2)**: reaction turn runs **read-only tools** when the question needs fresh data; posts findings/hypothesis (provenance) + propose-only remediation.
- **Phase D (US3, P2)**: every reaction upserts `w-status` to latest (no duplicate, no churn).
- **Phase E (US4, P2)**: gate on incident `status` — stop reacting once closed/resolved.
- **Phase F (polish)**: integration test (one reply per message incl. multi-replica dedupe + adversarial injection/loop), docs, CI.

Each phase is an independently testable slice; A blocks B–E; F last.

## Complexity Tracking

> No constitution violations — no entries.
