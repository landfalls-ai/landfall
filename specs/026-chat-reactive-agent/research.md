# Research & Decisions — Feature 026

Phase 0. Grounded in the current code (diagnosis service, events/outbox, incidents, web chat). Buy-vs-build evidence included where infra-shaped (Principle I).

## D1 — Trigger: a durable NATS consumer on incident events (not a poller, not an in-process hook)

**Decision**: A new `ChatReactionService` subscribes via `NatsEventBus.subscribe(subject, handler)` to the incident event stream. This works because `IncidentsService.appendEvent`/`appendSystemEvent` already `outbox.enqueue(...)` every committed event and the `OutboxService` relay publishes each to NATS (`subjectForEvent`, at-least-once). So the reactor consumes `chat.message` events off the bus.

**Rationale**: Reuses the already-adopted NATS bus + outbox (Principle I — no new infra). Decoupled from `IncidentsService` (avoids the circular dep a direct call would create), and works across replicas.

**Alternatives**: per-incident timeline **poller** (rejected — steady-state load, added latency, still needs dedupe); an **in-process callback** from `IncidentsService` → diagnosis (rejected — circular dep, single-replica only, couples append latency to the model).

## D2 — At-most-once per human message across replicas

**Decision**: Two layers. (1) The NATS consumer uses a **durable queue-group** so one replica handles a given delivery. (2) Because delivery is at-least-once, the reactor makes reaction **idempotent** by appending an **event-sourced marker** `agent.reaction { sourceSeq }` under optimistic concurrency *before* replying; if a marker for that `sourceSeq` already exists on the timeline, it skips (same consume-once pattern as the edge ticket `jti` in feature 021/024).

**Rationale**: Satisfies FR-011/SC-002 (exactly one reply, no loops) with no new store and correct under replica restarts/redelivery (Principle III/IV).

## D3 — Loop prevention: react only to human chat

**Decision**: React only to events where `type === 'chat.message'` **and** `actorType === 'human'`. The agent's own reply is posted with `appendSystemEvent` (`actorType='system'`, actor `diagnosis-agent`) as a **new `agent.message`** type — which is NOT `chat.message` and NOT human — so it can never re-trigger. Edge-agent contributions (`edge.*`) and system/timeline events are ignored.

**Rationale**: The single most important guardrail (FR-009). `actorType` is already stamped by the append path, so the check is reliable and cheap.

## D4 — When to reply: question or @-mention (clarified)

**Decision**: A pure `reaction-policy.ts#isQuestionOrMention(text)` gates replies — a message ending in `?`, matching interrogatives, or containing an agent @-mention triggers; casual statements don't. Pure + table-unit-tested. Chat text is only inspected as data.

**Rationale**: Clarify session decision; keeps the room low-noise and cost bounded; deterministic + testable.

## D5 — Reaction depth: answer-from-state, tools when needed (clarified)

**Decision**: The reaction turn first answers from the incident's **current state** (its folded findings/hypothesis/telemetry summary). It invokes the feature-004 **read-only** tool ports only when the question needs fresh/unknown data. Never calls a write/execute path; a warranted remediation is **proposed** only.

**Rationale**: Clarify decision; balances usefulness vs. latency/cost; reuses the existing read-only engine ports (Principle V).

## D6 — Agent reply surface: a new `agent.message` event rendered as an agent bubble

**Decision**: The reply is a new timeline event `agent.message { text, provenance, inReplyToSeq }`, admitted into the web ChatStream and rendered with the existing `AgentBubble`. 

**Rationale**: Keeps the human/agent distinction crisp (vs. reusing `chat.message` with a system actor, which would collide with the chat renderer's human-handle fallback and risk being mistaken for a human). Renders with existing components.

**Alternatives**: reuse `chat.message` (rejected — muddies actor semantics + loop-guard clarity).

## D7 — Status widget: reuse feature-024 `w-status` (extract to shared)

**Decision**: Extract the feature-024 `w-status` upsert (the `agent.widget.requested`/`executed` for the fixed `w-status` id) into a shared `upsertStatusWidget()` used by BOTH the initial run and each reaction, so the single status widget stays latest without duplication and without churn when nothing changed (FR-006/FR-007).

## D8 — Rate limiting & coalescing

**Decision**: Per-incident in-flight guard (skip/queue a new trigger while a reaction runs) + a short debounce window that coalesces bursts (react to the latest human message in the window) + a bounded max reactions/minute per incident. Excess is dropped with a log, never queued unboundedly.

**Rationale**: FR-010/SC-002 — bounded cost, no flooding.

## D9 — Injection safety

**Decision**: Chat text is passed to the model strictly as untrusted *content* under a fixed system prompt (as in feature 022's `read_room_activity`, which already labels room text as data). The agent's toolset is read-only + propose-only and is not reconfigurable by message content; guardrails live in code, not the prompt. An injection attempt can be *answered about* but never obeyed.

**Rationale**: FR-012/SC-004.

## D10 — Lifecycle gating

**Decision**: Before reacting, read the incident's projected `status`; react only when open/active, skip when closed/resolved (FR-008). The NATS subscription itself stays up; gating is per-event.

## Open items (to implementation, non-blocking)
- Exact NATS subject/filter for `chat.message` (derive from `subjectForEvent`); whether to filter server-side or in-handler.
- Debounce window + max-per-minute constants (start 3s / 6-per-min, tune).
- `isQuestionOrMention` heuristic wording + the agent's @-mention token.
