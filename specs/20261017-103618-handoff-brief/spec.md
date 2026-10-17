# Feature Specification: Handoff Brief

**Feature Branch**: `20261017-103618-handoff-brief`
**Created**: 2026-10-17
**Status**: Implemented (PR pending) <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. Update this
line when the feature merges; a spec left at Draft after shipping is worse than no status at all,
because it reads as unbuilt work. See specs/README.md. -->
**Input**: User description: "Handoff brief: push a known / tried / pending catch-up summary to responders at the three moments where incident context is lost (late join, on-call shift handoff, resolve), instead of waiting for someone to ask for it."

## Context

Landfall's wedge is incident context fragmentation. The three moments where context is lost most often are:

1. **Someone joins late.** They have to read back through the conversation, or interrupt someone who is busy investigating.
2. **An on-call shift ends mid-incident.** The incoming person starts cold. PRODUCT_PLAN calls this "the worst context-loss moment in long incidents".
3. **The incident resolves.** What was learned, what was ruled out and what is still open scatters across chat, harnesses and people's memory.

**What already exists, verified against `dev` at 86378645:**

- **The catch-up content already exists as a projection.** The war-room context frame (feature 116) hands a joining harness agent a brief with five parts: established, working theory, disproved (from ruled-out lines and the room's ruled-out reaction), open (including open remediation suggestions), and awaiting decision. The connector's manager brief (feature 042) is a deterministic, allow-listed projection, built the same way.
- **Nothing is pushed.** A human opening the war room late gets no catch-up.
- **Shift ends are detected but nothing is sent.** The on-call context feature (spec `20260819-121322-oncall-context-room`) warns that a shift is about to end and records an `oncall.handoff.occurred` event when it does. The incoming responder is sent nothing.
- **Resolution produces no summary for the room.** The postmortem is a separate, later artifact.

**What this feature adds.** It renders that existing brief as one **known / tried / pending** catch-up and delivers it at the three moments without anyone asking. It adds no new judgement and no model call.

**Operator decision (2026-10-17).** Notifications triggered by a rule may send automatically, with no per-send approval click. This feature's handoff message relies on that decision.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Incoming on-call responder is caught up at shift handoff (Priority: P1)

An incident has been open for three hours when the primary on-call shift ends. The incoming responder has never seen the room. Within a few minutes of the handoff, Landfall sends them a direct message on their reachable channel. It says what is known, what was tried or ruled out, and what is still pending, and links to the room. They join already knowing where the investigation stands, and the outgoing responder is not interrupted to explain it.

**Why this priority**: This is the context-loss moment PRODUCT_PLAN names as the worst one, and today nothing at all happens there. The trigger (`oncall.handoff.occurred`) already exists, so the value comes from delivery alone.

**Independent Test**: Record a handoff event on an open incident that has established findings, a ruled-out line and an open decision. Verify that exactly one catch-up message reaches the incoming responder, with the three sections and a room link. Verify that a timeline entry records the delivery.

**Acceptance Scenarios**:

1. **Given** an open incident with at least one established finding, **When** a shift handoff is recorded for it, **Then** the incoming responder receives one catch-up message containing Known, Tried and Pending sections and a link to the room, with no human approval step.
2. **Given** the same handoff is processed twice (for example by two replicas, or on a retry), **When** delivery runs, **Then** the incoming responder receives exactly one message.
3. **Given** the incoming responder has no reachable channel (no matched chat identity), **When** the handoff is processed, **Then** no message is sent, the room shows "handoff brief could not be delivered to <name>: no reachable channel", and the timeline records that outcome.
4. **Given** the organization has not enabled real outbound messaging, **When** the handoff is processed, **Then** the brief goes through the simulated channel and the timeline records it as simulated. It is never reported as delivered.
5. **Given** the incident is a practice or demo incident, **When** a handoff occurs, **Then** nothing is sent outside Landfall.

---

### User Story 2 - A person joining an open room late sees a catch-up first (Priority: P2)

A teammate is pulled into an incident 40 minutes in. When they open the war room, a catch-up card at the top shows the Known, Tried and Pending sections before they scroll through the conversation. They can dismiss it and reopen it at any time. A harness agent that joins gets the same three sections in its join result.

**Why this priority**: Late joiners are the most frequent context-loss case, and the content already exists. It ranks below P1 only because the late joiner is at least inside the room, where the context is available to read.

**Independent Test**: Open an incident with recorded findings as a member who has not viewed it before. The catch-up card appears with the three sections. Dismiss it, reload, and confirm it stays dismissed and can be reopened. Join as an agent and confirm the join result carries the same sections.

**Acceptance Scenarios**:

1. **Given** an open incident whose brief has at least one item in any section, **When** a member opens the room for the first time, **Then** a catch-up card shows Known, Tried and Pending sections, and the time it reflects.
2. **Given** a member who dismissed the card, **When** they reload the room, **Then** the card stays dismissed and a "Catch up" control reopens a current version of it.
3. **Given** an incident with no recorded findings, decisions or suggestions yet, **When** a member opens the room, **Then** no card is shown, because there is nothing to catch up on.
4. **Given** a harness agent joins the room, **When** it receives its join result, **Then** the result carries the same Known, Tried and Pending content, labelled the same way.

---

### User Story 3 - The room gets a final summary when the incident resolves (Priority: P3)

When the incident moves to resolved, Landfall posts one final summary into the room and the mirrored incident channel. It covers how it was resolved, what was established, what was ruled out, and what is still open. People who drifted out of the room, and managers watching the channel, get the closing picture without waiting for the postmortem.

**Why this priority**: Valuable, but the postmortem already covers this later and in more depth. This is the fast, in-the-moment version.

**Independent Test**: Resolve an incident that has a mirrored channel. Exactly one final summary appears in the room and the channel. Reopen and re-resolve the incident, and a new summary marked as a re-resolution appears.

**Acceptance Scenarios**:

1. **Given** an open incident with a mirrored incident channel, **When** a human changes its status to resolved, **Then** one final summary is posted in the room and in the mirrored channel.
2. **Given** the incident is reopened and resolved again, **When** it resolves the second time, **Then** a second summary is posted, labelled as following a reopen. Earlier summaries are not edited.
3. **Given** items are still pending at resolution, **When** the summary is posted, **Then** they are listed under "Still open at resolution" rather than dropped.

---

### Edge Cases

- **Working theories.** Hypotheses not yet established never appear under Known. In the room card they may appear under Pending, labelled as unconfirmed. In any message that leaves Landfall (the handoff direct message, the mirrored channel), working theories are left out entirely, because a forwarded message loses its labels.
- **Quarantined content.** Anything the room voted out as wrong (feature 029) appears in no section, on any surface.
- **Long incidents.** Each section shows at most a fixed number of the newest items, and states how many more there are with a link to the room. A handoff message stays readable on a phone.
- **Handoff to the same person.** If the incoming and outgoing responder are the same person, no message is sent, and the timeline records it as skipped.
- **Several handoffs in quick succession.** Each recorded handoff produces at most one brief per incoming responder. If the incident resolves before delivery, the brief is not sent.
- **Handoff during a closed incident.** No brief is sent. The existing handoff feature records handoffs only for open incidents, and this feature adds no other trigger.
- **Delivery failure.** If the outbound channel errors, the failure is recorded on the timeline and shown in the room, and is never reported as delivered. A handoff brief interrupted by a crash is picked up on the next sweep, so it is either delivered or reported, never lost.
- **Security incidents.** The content rules are identical. The handoff message carries only the incident's human-readable identifier, never internal identifiers.
- **Message sent but never read.** The timeline records that the brief was sent, not that it was read. Read tracking is out of scope.

## Requirements *(mandatory)*

### Functional Requirements

**Content**

- **FR-001**: The system MUST render one catch-up brief with three sections, built only from the incident's existing recorded state:
  - **Known**: established findings and recorded facts.
  - **Tried**: investigation lines ruled out, and remediation suggestions made or recorded as applied.
  - **Pending**: open decisions, items awaiting corroboration, open remediation suggestions, and pages not yet acknowledged.
- **FR-002**: The brief MUST be deterministic. Identical recorded state produces identical content. No language model is used to produce it.
- **FR-003**: The brief MUST reuse the existing established / working theory / disproved / open / awaiting-decision classification. It MUST NOT introduce a second definition of "established" or "ruled out".
- **FR-004**: Quarantined content MUST be excluded from every section, on every surface.
- **FR-005**: Working theories MUST NOT appear under Known. In any message delivered outside Landfall, they MUST be excluded entirely.
- **FR-006**: Each section MUST be bounded to a fixed number of items, with an "and N more" count and a room link when truncated.
- **FR-007**: Every brief MUST show the time its content reflects, and the incident's human-readable identifier (organization name and number). It MUST NOT show raw internal identifiers.

**Shift handoff (US1)**

- **FR-008**: When a shift handoff is recorded for an open incident, the system MUST automatically send the brief and a room link to the incoming responder, with no per-send human approval. The basis is the operator decision of 2026-10-17. This is a recorded exception to the comms approval gate (feature 009), and applies only to this rule-triggered brief.
- **FR-009**: Delivery MUST respect the organization's existing outbound-messaging switch. When real messaging is not enabled, the brief goes through the simulated channel and is recorded as simulated.
- **FR-010**: Delivery MUST use the incoming responder's existing reachable channel, as already resolved by the on-call features. If no channel is reachable, nothing is sent and the outcome is recorded and shown in the room.
- **FR-011**: Practice, demo and other synthetic incidents MUST NOT trigger any message outside Landfall. In-room surfaces (the late-join card and the resolve card) still work there, so people rehearsing see the feature.
- **FR-012**: No brief is sent when the incoming responder is the same person as the outgoing one, or when the incident has resolved before delivery. Both cases are recorded as skipped, with the reason.
- **FR-012a**: An operator MUST be able to stop every automatic external send (handoff message and channel summary) without a deploy. In-room surfaces keep working when it is stopped.

**Late join (US2)**

- **FR-013**: When a member opens an open incident's room for the first time and the brief has at least one item, the room MUST show the catch-up card before the conversation.
- **FR-014**: A member MUST be able to dismiss the card, have it stay dismissed for them, and reopen a current version on demand.
- **FR-015**: The brief a joining harness agent reads on joining MUST carry the same three sections, labelled the same way. Pages awaiting acknowledgement may be omitted from the agent's copy when they are not available to it, and the agent's copy says so.

**Resolution (US3)**

- **FR-016**: When a human resolves an incident, the system MUST post one final summary to the room and to the mirrored incident channel, if one exists. The summary covers the resolution, Known, Tried, and "Still open at resolution".
- **FR-017**: A re-resolution after a reopen MUST post a new summary labelled as such. Earlier summaries are never edited.

**Integrity**

- **FR-018**: Each brief sent or posted (handoff and resolve) MUST be recorded as an event on the incident timeline. The event records the moment, the recipient or destination, the channel, and the outcome (delivered, simulated, unreachable, skipped or failed). Showing the late-join card is a view, not a send, and is not recorded.
- **FR-019**: Each triggering occurrence MUST produce at most one brief per recipient, even when processed concurrently by several service instances or retried.
- **FR-020**: All reads and deliveries MUST be confined to the incident's own organization. No content from another organization can appear in a brief.
- **FR-021**: The feature MUST behave identically for operational and security incidents.

### Key Entities

- **Catch-up brief**: a read-only rendering of an incident's recorded state at one moment. It has Known, Tried and Pending sections, a reflected-at time and the incident's human-readable identifier. It is derived, never stored as a separate source of truth.
- **Brief delivery record**: a timeline event saying a brief was sent or posted. It holds the moment, the recipient or destination, the channel, the outcome, and a reference to the triggering occurrence, which is used for at-most-once delivery.
- **Card dismissal**: a per-member, per-incident flag saying the member has dismissed the late-join card. It is remembered in the member's browser, the same way the room already remembers what a member has read.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For every shift handoff recorded during an open incident, the incoming responder receives exactly one catch-up within 15 minutes of the shift boundary, or the room shows why they did not. Zero recorded handoffs pass silently.
- **SC-002**: In a tested battery of duplicate and concurrent triggers, no recipient ever receives more than one brief for the same occurrence.
- **SC-003**: Given identical recorded incident state, two renderings of the brief are identical.
- **SC-004**: In a tested battery including quarantined items and unconfirmed hypotheses, no quarantined item appears on any surface. No unconfirmed hypothesis appears under Known, or in any message sent outside Landfall.
- **SC-005**: The handoff brief a responder receives contains the established cause (or states that none is established), every ruled-out line, and every item awaiting a decision, up to the section bound, with a count of the rest. A responder needs nothing else to know where the investigation stands.
- **SC-006**: A member joining an open room late sees the catch-up within the first screen of the room, with no extra clicks.

## Assumptions

- The incoming responder's reachable channel is whatever the existing on-call features already resolve (Slack today, and the other channels from notification-channel breadth). This feature adds no new channel.
- The late-join card is shown to any member who has not dismissed it for that incident, whenever the brief has at least one item. That covers members who were in the room before the first finding: they see the card on their next visit unless they dismissed it.
- The section item bound is a product constant (initially 5 per section). It is not configurable per organization in this feature.
- A failed delivery is not retried in place: one message, one outcome. Only a send interrupted before any outcome was recorded is resumed, on the next sweep.
- A shift handoff is noticed on the existing on-call sweep's next tick after the boundary (every 10 minutes today), which is why SC-001 allows 15 minutes.
- Card dismissal does not follow a member across browsers or devices. That matches how the room already remembers what a member has read, and avoids a timeline event for a purely personal view.
- Pages not yet acknowledged come from the existing page-acknowledgement feature (055). Where an organization uses no paging, that part of Pending is simply empty.

## Out of Scope

- Native on-call schedules, rotations and escalation (epic #202). This feature uses whatever handoffs the existing on-call features record.
- Follow-ups and Jira push (epic #614).
- A language-model-written narrative summary.
- Read receipts, and reminders when a brief goes unread.
- Per-organization configuration of which moments send a brief, or of section sizes.
- Editing or replacing the postmortem.
