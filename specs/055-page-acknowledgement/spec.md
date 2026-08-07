# Feature Specification: Page Acknowledgement

**Feature Branch**: `055-page-acknowledgement`
**Created**: 2026-08-07
**Status**: Draft
**Input**: GitHub Story landfalls-ai/landfall#209, "Page acknowledgement: oncall.page.acknowledged event + one-click ack" (part of Epic #191, P0-2 · Acknowledgement + escalation loop — notice silence)

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A paged responder acknowledges from the Slack DM (Priority: P1)

**As a** paged on-call responder, **I want** to acknowledge a page with one click from the Slack DM I was paged in, **so that** the team (and any future escalation timer) knows I've seen it without me having to open Landfall or type a command.

**Why this priority**: This is the primary, lowest-friction ack path — a responder is far more likely to be looking at the Slack DM that just paged them than to already be in the war room. Without this, the acknowledgement model has no reliable signal to build an escalation timer on (sibling story #210 depends on it).

**Independent Test**: Page a responder (reusing feature 028's paging draft), click the action link in the resulting Slack DM, and verify an `oncall.page.acknowledged` timeline event appears with the responder as actor — independently testable without any escalation-timer code existing yet.

**Acceptance Scenarios**:

1. **Given** a responder has just been paged for an incident (a `comms.message.*` page delivered per feature 028), **When** they click the acknowledgement action link in the Slack DM, **Then** an `oncall.page.acknowledged` timeline event is appended with that responder as actor.
2. **Given** the same paged responder clicks the acknowledgement link a second time, **When** the second click is processed, **Then** no second `oncall.page.acknowledged` event is appended for the same paging round (idempotent).
3. **Given** a responder who was never paged for this incident, **When** they attempt to use someone else's acknowledgement link, **Then** the request is rejected and no event is appended attributing the ack to the wrong actor.

---

### User Story 2 - A paged responder acknowledges from the room (Priority: P1)

**As a** paged responder who is already in the war room (e.g., because they joined via the dashboard link in the page), **I want** to acknowledge the page directly from the room UI, **so that** I don't need to go find the original Slack DM just to register that I've seen it.

**Why this priority**: Equal priority to User Story 1 — both are named explicitly in the story's acceptance criteria as required ack surfaces, and a responder who joins the room first (skipping Slack) must not be left with no way to acknowledge.

**Independent Test**: With a responder already present in the room, trigger the room's ack action and verify the same `oncall.page.acknowledged` event and idempotency behavior as User Story 1, without touching Slack at all.

**Acceptance Scenarios**:

1. **Given** a paged responder is viewing the incident room, **When** they use the room's acknowledgement action, **Then** an `oncall.page.acknowledged` timeline event is appended with them as actor — identical in shape to the Slack-originated event from User Story 1.
2. **Given** the responder has already acknowledged via Slack, **When** they later open the room, **Then** the room reflects the already-acknowledged state rather than offering to ack again (or, if they still click it, no duplicate event is appended).

---

### User Story 3 - Acknowledgement state is visible in join-states and resets per paging round (Priority: P2)

**As a** team member watching the room, **I want** to see at a glance which paged responders have acknowledged, joined, or done neither, **so that** I understand the state of the response without reading the raw timeline.

**Why this priority**: This is the visible payoff of User Stories 1-2 — an ack that only exists in the timeline and nowhere else provides little operational value. Ranked P2 because the ack event itself (US1/US2) is the harder, foundational piece; the join-state projection is comparatively mechanical once the event exists.

**Independent Test**: With a mix of acknowledged, joined, and untouched responders in a fixture roster, verify the projected join-state for each responder reflects "acknowledged" as a distinct state that precedes "joined-present," and that starting a new paging round resets prior acknowledgements.

**Acceptance Scenarios**:

1. **Given** a responder has acknowledged but not yet joined the room, **When** join-state is computed, **Then** their state is "acknowledged" — distinct from and preceding "joined-present."
2. **Given** a responder has acknowledged and then also joined the room, **When** join-state is computed, **Then** their state reflects "joined-present" (joining supersedes a mere acknowledgement — presence is the stronger signal).
3. **Given** an incident's on-call roster is re-resolved into a new paging round (e.g., an escalation to a new responder, per feature 028's `resolutionSeq` rotation), **When** a responder who acknowledged the *previous* round is queried, **Then** their acknowledgement no longer applies to the new round — join-state for the new round does not show them as acknowledged based on stale data.

---

### Edge Cases

- What happens when an acknowledgement link is clicked after the incident has already been resolved/closed? The ack event may still be appended for the historical record (it did happen), but it must not resurrect or reopen anything.
- What happens when two paging rounds' idempotency windows overlap (a very fast re-page)? The acknowledgement must be scoped to a specific round (matching feature 028's `{incident, responder, resolutionSeq}` idempotency key shape) so an ack for round N is never mistaken for round N+1.
- What happens when the responder who clicks the link cannot be verified as the actual paged individual (e.g., a forwarded or guessed link)? The system must reject the ack rather than attribute it to the wrong actor (User Story 1, Scenario 3).
- What happens when a responder acknowledges via both Slack and the room at nearly the same time? Exactly one event is appended for that round; neither path errors visibly to the user (both should read as "success," since the responder's intent — "I've seen it" — was satisfied either way).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST append an `oncall.page.acknowledged` timeline event when a paged responder acknowledges a page, with that responder recorded as the event's actor.
- **FR-002**: The system MUST provide a one-click acknowledgement path reachable from the Slack DM a responder was paged in (an action link requiring no typed command).
- **FR-003**: The system MUST provide an acknowledgement action reachable from within the incident room for a responder who is present there.
- **FR-004**: Acknowledgement MUST be idempotent per paging round: a second acknowledgement attempt for a round already acknowledged by that responder MUST NOT append a second `oncall.page.acknowledged` event.
- **FR-005**: Acknowledgement MUST be scoped to a specific paging round, keyed the same way feature 028's paging idempotency already is (incident, responder, and the round's `resolutionSeq`) — an acknowledgement of an earlier round MUST NOT be treated as satisfying a later round.
- **FR-006**: The system MUST reject an acknowledgement attempt that cannot be attributed to the actual paged responder (an unverifiable or mismatched actor), and MUST NOT append an event misattributing the ack.
- **FR-007**: The join-state projection MUST expose a distinct "acknowledged" state for a responder who has acknowledged but not (yet) joined the room, ordered as preceding "joined-present" per the story's stated ordering.
- **FR-008**: A responder who has both acknowledged and subsequently joined the room MUST be reflected as "joined-present" (the stronger, more current signal), without losing the historical fact that they also acknowledged (which remains on the timeline).
- **FR-009**: The Slack-originated and room-originated acknowledgement paths MUST produce the same event shape and satisfy the same idempotency guarantee (FR-004) regardless of which path is used, including when both are attempted for the same round.
- **FR-010**: Acknowledging via one path (Slack or room) after already having acknowledged via the other path for the same round MUST NOT append a duplicate event, and MUST NOT surface an error to the responder (their intent was already satisfied).

### Key Entities

- **Acknowledgement (event)**: An immutable `oncall.page.acknowledged` timeline event — actor (the paged responder), incident, the paging round it acknowledges (`resolutionSeq`), and timestamp. No separate mutable table; the event *is* the record (Principle IV).
- **Join state (projection, extended)**: The existing `JoinState` projection (`libs/oncall/src/join-state.ts`) gains a state value representing "acknowledged," computed by folding acknowledgement events for the *current* paging round together with the existing presence-derived join status.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A responder can go from receiving a page to having it recorded as acknowledged in one click, from either the Slack DM or the room, with no typed input required.
- **SC-002**: Re-clicking an acknowledgement link or button any number of times after the first successful acknowledgement never produces more than one `oncall.page.acknowledged` event for that paging round.
- **SC-003**: An observer looking at a responder's join-state can distinguish, without reading the raw timeline, between "not yet acknowledged," "acknowledged but not present," and "present in the room" — three distinguishable states.
- **SC-004**: Acknowledging a prior paging round never causes a later round (after a re-page/escalation) to be misreported as already acknowledged.

## Assumptions

- This story builds directly on feature 028's existing paging draft/send path (`libs/oncall/src/paging.ts`, its `pagingIdempotencyKey(incidentId, responderId, resolutionSeq)`) and the existing `oncall.*` event vocabulary (`libs/oncall/src/events.ts`) — acknowledgement is a fourth `oncall.*` event type added to that existing, small, closed vocabulary, not a new event family.
- "One-click" for the Slack path means a Slack Block Kit action element (button/link) behind an authenticated, single-purpose acknowledgement endpoint — not a full slash-command or interactive modal; this keeps the click-to-ack path as low-friction as the story's own "one-click" language requires.
- Sibling stories #210 (escalation timer) and #211 (standing pre-approval model) are explicitly out of scope for this story's implementation — they consume the `oncall.page.acknowledged` event this story produces, but this story does not implement any timer or escalation-approval logic itself. #210's own acceptance criteria reference "if the paged responder neither acks (#209) nor joins," confirming the dependency direction: #209 must land first.
- The acknowledgement action's authentication (verifying the clicking party really is the paged responder, per FR-006) reuses whatever signed/single-use link mechanism the codebase already has a precedent for (e.g., the existing magic-link/single-use-token pattern used elsewhere for incident-scoped links) rather than introducing a new token scheme — the exact mechanism is a plan-level decision, not a spec-level one.
- Acknowledgement state does not itself change incident `status` (still an existing, generic `status.changed` event elsewhere) — it is additive information about responder engagement, not a resolution signal.
