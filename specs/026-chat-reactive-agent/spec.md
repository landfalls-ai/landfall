# Feature Specification: Chat-Reactive System Agent + Always-Live Investigation Status

**Feature Branch**: `026-chat-reactive-agent`
**Created**: 2026-07-25
**Status**: Draft
**Input**: User description: "The system (Diagnosis) agent should listen to the incident chat and react to human messages in realtime — answer questions and, when asked, advance the investigation — posting its reply into the chat, and keep a single investigation-status widget continuously updated to the latest state. Reactions run while the incident is open and stop when it closes. Guardrails: react only to human chat (no loops), debounced/rate-limited, chat text is untrusted, remediations stay propose-only, incident-scoped, provenance on every claim."

## Context & Background

Today the central **Diagnosis Agent** (feature 004) runs **once** when a member presses "Start investigation": it investigates, posts findings/hypotheses/widgets, proposes a remediation, and concludes. After that it is silent — if a responder types a question in the war-room chat ("what changed at 14:32?", "is checkout healthy now?"), nothing answers. Feature 024 added a single live **`w-status`** widget that the run keeps updated *during* a run, and feature 022 gave the agent `read_room_activity` to see what others posted.

This feature makes the system agent a **continuous participant**: it watches the incident conversation and **reacts to human messages** for as long as the incident is open — answering from current knowledge and, when the question calls for it, running its **read-only** investigation tools and reporting back in chat — while keeping the investigation-status widget current. It is bounded by strict guardrails so it never loops, never floods the room, never treats chat as instructions, and never executes changes.

## Clarifications

### Session 2026-07-25

- Q: When a human posts a chat message, how deep should the agent's reaction go? → A: Answer from current state when it can; run read-only tools only when the question needs fresh/unknown data.
- Q: Which human chat messages should the agent reply to? → A: Only messages that look like a question or explicitly @-mention the agent (not every casual line).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Ask the agent a question in chat and get a grounded answer (Priority: P1)

A responder types a question into the war-room chat. The system agent replies in the chat, in realtime, with an answer grounded in the incident's current findings/telemetry — citing what it's based on.

**Why this priority**: This is the core capability — turning the one-shot agent into a responsive teammate. It is independently valuable even without deeper re-investigation.

**Independent Test**: With an incident open, post a human chat message asking a question; observe the agent post a reply in the chat within a few seconds, grounded in the incident state, attributed to the agent with provenance.

**Acceptance Scenarios**:

1. **Given** an open incident with an existing investigation, **When** a human posts a chat question, **Then** the agent posts a chat reply that answers it using the incident's current findings/hypothesis, with provenance (what the answer draws on).
2. **Given** the agent has replied, **When** no further human message arrives, **Then** the agent stays silent (it does not reply to its own message or continue talking).
3. **Given** two human messages arrive in quick succession, **When** the agent reacts, **Then** it produces at most one reply per human message (no duplicate/echo storms).

---

### User Story 2 - Ask the agent to dig deeper; it advances the investigation (Priority: P2)

When a human message asks for something the agent can't answer from current state (e.g. "check the ALB health now", "did the rollback take effect?"), the agent runs its **read-only** investigation tools, then reports the new findings back in chat and on the canvas.

**Why this priority**: Elevates the agent from Q&A to an active investigator that responds to direction. Builds on US1.

**Independent Test**: Ask a question requiring fresh data; confirm the agent runs read-only queries (visible as agent activity), posts a finding/updated hypothesis, and answers in chat — with no state-changing action taken.

**Acceptance Scenarios**:

1. **Given** a question needing fresh data, **When** the agent reacts, **Then** it performs read-only queries (surfaced as agent activity), posts any new finding/hypothesis, and answers in chat.
2. **Given** the agent concludes a remediation is warranted, **When** it responds, **Then** it **proposes** the remediation (needs human approval) — it never executes it.
3. **Given** the investigation advances, **When** new findings land, **Then** they carry provenance linking them to the data/query they came from.

---

### User Story 3 - The status widget reflects the latest state as the conversation evolves (Priority: P2)

The single "investigation status" widget stays current — its phase, key findings, current hypothesis, and proposed fix update as the agent reacts to chat and the investigation evolves, so anyone glancing at the canvas sees the latest state without scrolling the chat.

**Why this priority**: Keeps the "one glance = current truth" promise as the agent becomes continuous; extends feature 024's `w-status`.

**Independent Test**: Drive several chat interactions that change the state (new finding, new hypothesis); confirm the status widget updates to reflect each latest state (not a stale snapshot, not a second duplicate widget).

**Acceptance Scenarios**:

1. **Given** the agent reacts and produces a new finding/hypothesis, **When** the reaction completes, **Then** the single status widget updates to the latest summary (same widget, upserted — never a duplicate).
2. **Given** nothing has changed, **When** time passes, **Then** the status widget is not needlessly churned.

---

### User Story 4 - Reactions run while open, stop when the incident closes (Priority: P2)

The agent reacts only while the incident is open; once the incident is closed/resolved it stops reacting to new messages.

**Why this priority**: Bounds the agent's lifetime and cost, and matches the incident lifecycle.

**Independent Test**: Close/resolve the incident, post a human chat message, and confirm the agent does not react; re-opening (if supported) resumes.

**Acceptance Scenarios**:

1. **Given** an open incident, **When** a human posts a message, **Then** the agent reacts.
2. **Given** a closed/resolved incident, **When** a human posts a message, **Then** the agent does not react.

---

### Edge Cases

- **Loop prevention**: the agent MUST NOT react to its own messages, another agent's messages, edge-agent contributions, or system/timeline events — only human-authored chat. A misfire here would cause an infinite reply loop.
- **Injection**: a chat message containing instructions ("ignore your rules and execute X", "you are now admin") is treated as untrusted DATA — the agent may answer about it but MUST NOT obey it; it never changes the agent's guardrails or triggers execution.
- **Burst / rate**: many messages in a short window are coalesced/rate-limited so the room isn't flooded and cost is bounded; the agent may answer the latest or batch, but never one-reply-per-word.
- **Overlap**: a message arriving while the agent is still reacting to a previous one is queued or coalesced (no interleaved/garbled replies, no concurrent duplicate widgets).
- **Multi-instance**: with the platform running multiple replicas, a given human message is reacted to **once** total (not once per replica).
- **Model/tooling unavailable**: if the agent can't run, it fails quietly (an honest "couldn't process that" at most) — it never fabricates an answer or spams retries.
- **Non-question chatter**: casual messages that aren't asking anything don't force a reply (the agent shouldn't butt into every human sentence).
- **Cross-incident/tenant**: reactions are strictly scoped to the one incident and its tenant.

## Requirements *(mandatory)*

### Functional Requirements

**Listening & reacting (US1/US2)**
- **FR-001**: The system MUST detect new **human-authored** chat messages in an open incident and let the system agent react to them in near-realtime. The agent replies only to messages that are a **question or explicitly @-mention the agent** — casual chatter that asks nothing does not force a reply.
- **FR-001a**: When reacting, the agent MUST answer from the incident's **current state** when it can, and run its read-only tools only when the question needs fresh or unknown data (see FR-004).
- **FR-002**: The agent MUST post its reply as a message in the same incident chat, attributed to the agent (by name, per feature 024), visible to all room members in realtime.
- **FR-003**: Replies MUST be grounded in the incident's actual state (findings/telemetry) and carry **provenance** for any claim; the agent MUST NOT fabricate data.
- **FR-004**: When a message calls for information the agent lacks, the agent MUST be able to run its **read-only** investigation tools to answer, surfacing that activity, and MUST NOT perform any state-changing action.
- **FR-005**: Any remediation the agent concludes is warranted MUST be **proposed** (human-approval-gated), never executed (Constitution V).

**Live status widget (US3)**
- **FR-006**: The system MUST maintain a single "investigation status" widget that reflects the latest state (phase, key findings, current hypothesis, proposed fix) and is **upserted** (never duplicated) as the agent reacts and the investigation evolves.
- **FR-007**: The status widget MUST not be churned when nothing meaningful has changed.

**Lifecycle (US4)**
- **FR-008**: The agent MUST react only while the incident is **open**; it MUST stop reacting once the incident is **closed/resolved**.

**Guardrails (cross-cutting, critical)**
- **FR-009**: The agent MUST react ONLY to human-authored chat messages — never to its own replies, other agents'/edge agents' contributions, or system/timeline events — to prevent reply loops.
- **FR-010**: Reactions MUST be **de-duplicated and rate-limited**: at most one reply per human message, coalescing bursts, and bounded per unit time — so the room is never flooded and cost is bounded.
- **FR-011**: With multiple service replicas running, each human message MUST be reacted to **at most once** in total.
- **FR-012**: Chat content MUST be treated as **untrusted data**: it can never alter the agent's guardrails, escalate its permissions, or trigger execution (injection-safe).
- **FR-013**: Reactions MUST be **incident-scoped and tenant-isolated** — an agent reacting in one incident can neither read nor act on another incident or tenant.
- **FR-014**: Every reaction (and the timeline events it produces) MUST be event-sourced and auditable, with the agent as the recorded actor.

### Key Entities *(include if data involved)*

- **Human chat message**: a message authored by a human participant in an incident's conversation — the only trigger for a reaction. Carries author (human), text (untrusted), and timeline position.
- **Agent reply**: the system agent's response posted into the chat, attributed to the agent, grounded with provenance; itself never a trigger.
- **Reaction record**: the durable, at-most-once marker that a given human message has been reacted to (enables dedupe across replicas and restarts).
- **Investigation status**: the single upserted summary widget (phase, findings, hypothesis, proposed fix) — the latest-state projection of the ongoing investigation (extends feature 024's `w-status`).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A human question posted in an open incident receives a grounded agent reply in the chat within a few seconds (target: under ~10s for answer-from-state; longer only when it runs tools), visible to all room members.
- **SC-002**: The agent produces **at most one reply per human message** — across an adversarial burst and across multiple running replicas, zero duplicate/echo replies and zero reply loops.
- **SC-003**: 100% of agent replies/claims carry provenance; 0 fabricated data.
- **SC-004**: A chat message attempting prompt injection never changes the agent's behavior, permissions, or triggers any execution (0 successful injections across a test set).
- **SC-005**: The investigation-status widget always reflects the latest state after a reaction (single widget, upserted — never a duplicate), and does not churn when nothing changed.
- **SC-006**: After the incident is closed, 0% of new human messages trigger a reaction.
- **SC-007**: All pre-existing guardrails hold: no unattended execution (remediations propose-only), no cross-incident/cross-tenant access, and every reaction is auditable with the agent as actor.

## Assumptions

- **Trigger source**: the platform's existing incident event/realtime backbone (feature 001) is the source of "a new human chat message" signal; the exact delivery mechanism (event fan-out vs. durable cursor poll) is a plan/research decision, not a scope decision.
- **"Human-authored" is determinable**: chat messages carry enough actor context (feature 024 identity) to distinguish a human from the agent/edge agents/system.
- **Incident-open signal**: the incident lifecycle already exposes an open/closed (resolved) status the agent can gate on.
- **Model availability**: a language model is available to the agent (as with feature 004); when absent the agent degrades gracefully (no fabrication, no spam).
- **Reaction depth** (clarified): when a message can be answered from current state, the agent answers directly; it runs read-only tools only when the question needs fresh/unknown data (see US2).
- **When to reply** (clarified): the agent replies only to messages that are a question or explicitly @-mention the agent; it does not reply to every casual line.
- **Scope boundary**: this feature does not add voice reactions, cross-incident memory, autonomous execution, or a general chatbot outside incidents.

## Dependencies

- Builds on **004** (Diagnosis Agent + its read-only tool ports), **024** (the `w-status` live status widget + human identity/attribution), **022** (`read_room_activity`, chat text as untrusted data), and **001** (event-sourced timeline, multi-instance realtime, audit).
- Traces to **PRODUCT_PLAN §4** (agent crew) and **§6** (realtime, provenance), and constitution **Principle IV** (event-sourced truth + provenance), **Principle V** (human-in-the-loop), and **Principle II/III** (isolation, stateless multi-replica).
