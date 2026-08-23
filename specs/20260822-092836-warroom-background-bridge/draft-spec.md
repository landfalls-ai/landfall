# Feature Specification: Background War-Room Bridge

**Feature Branch**: `20260822-092836-warroom-background-bridge`
**Created**: 2026-08-23
**Status**: Draft — pre-review, not yet run through `/speckit.specify`
**Input**: User description: "Background war-room bridge: decouple Landfall room-sync from the main investigating agent so a responder's live local debugging session with their coding-agent harness is never interrupted by room activity." (full description in the `/speckit.specify` invocation this draft was hand-authored ahead of)

> This file is a **hand-drafted preview**, written to match the shape `/speckit.specify` would produce, so it can be reviewed before that command actually runs (which would create a commit via the `before_specify` git hook). It is grounded in `specs/20260822-092836-warroom-background-bridge/pre-spec-research.md`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Investigate without interruption (Priority: P1)

A responder debugging with their agent joins a war room. Nothing about the room ever adds latency, clutters context, or redirects the agent's attention away from the responder's actual question.

**Why this priority**: this is the entire point of the feature — everything else is in service of it.

**Independent Test**: Join a room mid-investigation, generate room activity from another participant, and confirm the responder's agent's current turn is unaffected.

**Acceptance Scenarios**:

1. **Given** an agent mid-investigation with a joined room, **When** new room events arrive, **Then** the agent's current turn is unaffected — no refused conclusion, no injected digest mid-turn.
2. **Given** the agent finds something worth sharing, **When** it hands the finding off, **Then** its next turn continues immediately without waiting on publish, classification, or a room round-trip.

---

### User Story 2 - Findings still reach the room reliably (Priority: P2)

Everything the main agent hands off is published to the room — correctly classified as a finding, note, widget, or claim — without the responder ever seeing that work happen.

**Why this priority**: a bridge that drops findings is worse than no bridge.

**Independent Test**: Hand off a batch of items, kill and restart the bridge process mid-queue, and confirm every item is eventually published exactly once.

**Acceptance Scenarios**:

1. **Given** a queued hand-off, **When** the bridge worker runs, **Then** the item is published under the bridge's identity within a bounded time.
2. **Given** `landfall serve` restarts mid-queue, **When** it comes back up, **Then** no queued item is lost or duplicated.

---

### User Story 3 - The room can tell who published what (Priority: P3)

Other participants — human or agent — can see which activity came from a responder's direct action versus their bridge, for audit and trust.

**Why this priority**: matters for correctness and trust, but the room already functions without it.

**Independent Test**: Publish one item directly and one via the bridge, and confirm a room viewer can distinguish them.

**Acceptance Scenarios**:

1. **Given** a published item, **When** a participant views it, **Then** the room shows it as coming from the bridge identity, distinct from the main agent.

---

### Edge Cases

- What happens to queued hand-offs if `landfall serve` exits before publishing them?
- How is an ambiguous hand-off (unclear finding/note/widget) classified by default?
- What happens when the network is unreachable — do hand-offs queue locally and drain on reconnect?
- Can a responder's agent flood `share_with_room` faster than the bridge can publish?
- How does the room render two tiles for one human (main agent + bridge) without reading as two people?
- What happens to in-flight hand-offs if the responder leaves the room / ends the session mid-queue?

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The main investigating agent MUST have exactly one Landfall write tool, and it MUST return immediately without blocking on network I/O.
- **FR-002**: A hand-off's result MUST NOT carry room events, digests, or vote requests back into the main agent's context.
- **FR-003**: A background bridge worker MUST classify each hand-off (finding / note / widget / claim) and publish it without requiring further main-agent input for the typical case.
- **FR-004**: The bridge worker MUST publish under a room identity attributable separately from the main agent's own identity, in the room's presence and audit trail. [NEEDS CLARIFICATION: see spec review Q1 — one identity vs. two]
- **FR-005**: The bridge worker MUST poll the room for updates on its own schedule, independent of the main agent's turns.
- **FR-006**: The bridge worker MUST be able to participate in the room's vetting flow (stage / corroborate / contest / flag) for content it published, without routing vote requests through the main agent.
- **FR-007**: This behavior MUST activate by default on join — the responder performs no extra setup step.
- **FR-008**: Queued hand-offs MUST be durable: no item submitted for sharing is lost if the bridge process restarts before publishing.
- **FR-009**: Content inferred without an explicit hand-off from the main agent (e.g. from raw session/transcript data) MUST NOT be published directly — it MAY only be staged as a proposal requiring separate confirmation.
- **FR-010**: A hand-off MAY include local references (file paths, commit SHAs, timeline sequence numbers); the bridge MUST resolve and apply redaction policy to these locally before anything leaves the machine.

### Key Entities *(include if feature involves data)*

- **Room participant identity**: An investigator, human or agent, in a war room. Now includes a main-agent identity and its related-but-distinct bridge identity.
- **Shared item (hand-off)**: The minimal unit passed from main agent to bridge: free text plus optional local references, not yet classified.
- **Published artifact**: A finding, note, widget, or claim, once the bridge has classified and posted it to the room.
- **Outbound queue entry**: A durable record of a pending hand-off awaiting publish, carrying an idempotency key.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A responder's agent shows zero added turn latency attributable to room-sync network calls, across representative sessions.
- **SC-002**: Every item handed off is published to the room within a bounded window under normal connectivity, even though the hand-off itself returns immediately.
- **SC-003**: Room participants can tell, at a glance, which published items came from a bridge versus a direct agent action.
- **SC-004**: No hand-off is lost across a bridge process restart, under induced-restart testing.
- **SC-005**: Responders report the investigating agent feels undistracted by room activity, in post-incident feedback.

## Assumptions

- The bulk of the mechanism (tool split, bridge worker, second identity, the `PostToolUse` hook) lands in `landfalls-ai/landfall-cli`, a separate repo, per the established two-PR rhythm.
- This monorepo's share is narrower: any new classified-publish server endpoint, presence UI for a bridge identity, the connect-flow share-instructions, and docs.
- The existing `Stop`-hook refusal on stale room state is out of scope for this feature — it is a separate, deliberately-kept interruption.

## Open forks not yet resolved (candidates for /speckit.clarify)

1. **One bridge identity or two?** (drives FR-004, presence UI, vetting-quorum arithmetic, audit attribution)
2. **Where does classification run** — bridge-local rules, a small local model, or a new server-side classify endpoint? (drives FR-003, FR-010's redaction boundary)
3. **Does the main agent keep any read tool** (e.g. `get_brief`), or learn the room purely through existing hook-injection tiers?
