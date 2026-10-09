# Feature Specification: War-Room Chat and Context Upgrade

**Feature Branch**: `20260921-101054-war-room-chat-context`
**Created**: 2026-09-21
**Status**: Implemented (PR #2265) <!-- Draft →
Planned → Implemented (PR #N) → Superseded by <spec>. All 62 tasks done; see verification.md for
the test matrix, the live checks and what is still owed by the operator. Mark Implemented (PR #2265)
once it merges. -->
**Input**: User description: "War-room chat and context upgrade. Two halves, one feature. CONTEXT
(what the investigation knows): add-context chips, component-scoped investigation, an org
instructions file, runbook links from the trigger, memory proposals, related past incidents as
hypothesis cards, change cards, attributed steering. CHAT (how the room reads): a roster strip,
everyone left-aligned with author distinguished by shape and hue, agent message anatomy with a
confidence ladder and citation chips, human composer affordances, addressed-versus-room-talk,
governance in the stream, and two live defects. Sequenced in four phases."

**Research record**: the product survey this spec is drawn from (Datadog Bits Investigation and
fourteen other AI SRE products, plus a read of the live room on 2026-09-21) is published at
https://claude.ai/artifact/81XBdT8JFrWSkCRAD8G2ck. The findings that drive the requirements are
repeated inline where they matter so this document stands alone.

## Why this feature

The war room is Landfall's product: one conversation where the humans on an incident, the house
investigator (Beacon), each responder's own coding agent, and the organization's memory all meet.
Two things hold it back today.

1. **The room cannot be told what the incident is about.** The organization can connect a source
   repository, upload architecture documents, and accumulate memory of past incidents, but none of
   that is reachable from the conversation. Nobody in the room can say "this is about the checkout
   service and the 13:58 deploy" in a way every agent sees. Every product in the surveyed field
   offers some form of this; Landfall offers none.
2. **The conversation is not readable as a conversation.** A person's message is a right-aligned
   bubble, an agent's finding is an unbounded plain-text wall, an unadmitted finding vanishes, and
   there is no way to mention, reply, react, attach, or search. The live room showed "0 people"
   while a member was reading it. Two humans typing to each other trigger a model turn per message.

This feature fixes both halves, in an order that lets the readable room ship first.

## Clarifications

### Session 2026-09-21

Resolved by the author with recorded defaults (the operator asked for the plan and the build to
proceed without pauses; each answer is the conventional choice and can be revisited in review).

- Q: Who may attach or remove context and pin components? → A: any room member; every change is
  an attributed, audited incident event; no approval step.
- Q: What does room search cover? → A: every timeline row the member can see (messages, findings,
  system notices, card headlines), not artifact bodies.
- Q: Default of the "Beacon is listening" control? → A: on, per room; the state is an incident
  event so it survives reloads and is visible to agents.
- Q: How is a time-window attachment stored? → A: absolute start and end; the picker offers
  presets (last 30 min, last 2 h, since the trigger, custom).
- Q: Do external agents' messages get markdown rendering too? → A: yes in the web room; the plain
  text every agent receives is unchanged.
- Q: Are reactions, steering and listening changes retained after resolution? → A: yes, they are
  timeline events like any other and appear in the postmortem record.
- Q: Who may edit the instructions document? → A: organization admins only, under the existing
  settings admin gating; members can read it from the roster's Sources group.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Read the room at a glance (Priority: P1)

A responder opens a war room mid-incident. Without scrolling or clicking, they can tell who is in
the room (people, the house investigator and its current state, each responder's own agent, and
which sources the investigation can reach), who said what, which statements are the investigator's
and how confident it is in each, and where the evidence for each claim is. Long agent output is
folded; a running investigation shows its current step as one live line rather than a blinking
"typing" pulse.

**Why this priority**: every later card and affordance reuses this row anatomy. It also fixes the
two visible defects in the live product (the presence count and the clipped header), which are
customer-facing today.

**Independent Test**: open any war room that has at least one human message, one investigator
finding and one external-agent finding. Verify the roster strip, the author treatments, the
confidence chip, the citation chips, the folded trace and the live step line, all without any
change to how messages are produced.

**Acceptance Scenarios**:

1. **Given** a member has the room open in a browser, **When** anyone looks at the roster strip,
   **Then** that member is counted and shown as present, and the count never reads zero while a
   member is viewing.
2. **Given** a room with messages from two humans, the house investigator and an external agent,
   **When** the stream is rendered, **Then** every message is aligned the same way, each author has
   a distinct avatar shape and name colour, the house investigator's colour is used by nobody else,
   and an external agent is named after the person who runs it with a "via" qualifier naming the
   host it runs in.
3. **Given** an investigator finding that today carries a percentage, **When** rendered, **Then**
   it shows one of a fixed set of confidence labels (observation, pattern match, supported by
   context, validated, ruled out) and no percentage.
4. **Given** an investigator finding that drew on queries, sources, a code reference or a memory,
   **When** rendered, **Then** each of those appears as a chip; hovering a query chip shows the
   query; activating it opens that query on the canvas.
5. **Given** an investigator message longer than about twelve lines, **When** rendered, **Then**
   it is folded with a "show more" control; markdown and fenced code render as formatted text.
6. **Given** an investigation run in progress, **When** the room is viewed, **Then** one row shows
   the run's completed and current steps as a checklist that updates in place; when the run ends
   the row collapses to a one-line summary. The old typing pulse is not shown.
7. **Given** the default room width, **When** the header is rendered, **Then** the elapsed timer,
   Share and Start investigation controls are fully visible and not overlapped by the chat panel.
8. **Given** three consecutive failed automatic replies, **When** rendered, **Then** they appear as
   one row with a retry control, not three identical error lines.

---

### User Story 2 - Talk to each other in the room (Priority: P2)

Two responders coordinate in the war room in plain text, the way they would in any modern chat:
they mention each other and the investigator, write multi-line messages with formatting, paste a
screenshot or a log excerpt, reply to a specific message, react with a small set of meaningful
reactions, see where they left off, and search the room. Their conversation with each other does
not cost an investigator turn unless one of them asks the investigator something.

**Why this priority**: the room must be viable for humans before more agent surface is added, and
the per-message model turn is both a cost problem and a noise problem today.

**Independent Test**: two members in one room complete a short exchange (mention, multi-line reply
in thread, reaction, paste) and confirm the investigator replied only to the message that
addressed it.

**Acceptance Scenarios**:

1. **Given** a member types "@" in the composer, **When** they continue typing, **Then** a picker
   offers matching people in the room, the house investigator, joined external agents, and (once
   User Story 3 ships) architecture components, repositories and sources; choosing one inserts a
   mention that renders distinctly in the sent message.
2. **Given** a member presses Shift+Enter, **Then** a new line is inserted and the message is not
   sent; Enter sends.
3. **Given** a member pastes an image or a block of log text, **Then** it is stored as an incident
   artifact and the message shows it as an attachment card.
4. **Given** a member chooses "reply" on a message, **When** they send, **Then** the reply appears
   indented under that message with a "replying to" qualifier, and agents reading the room can see
   which message it answers.
5. **Given** a member applies one of the reactions (on it, confirmed, ruled out, pin to timeline),
   **Then** the reaction is recorded as an incident event attributed to that member, is visible to
   every participant including agents, and "pin to timeline" makes the message a timeline entry.
6. **Given** a member returns to a room with new messages since their last visit, **Then** a
   divider marks where the new messages start and a "jump to latest" control is offered; messages
   from different days are separated by a day marker.
7. **Given** a member sends a message, **Then** it appears in their own stream immediately, before
   the server confirms it, and is reconciled when confirmed.
8. **Given** two members exchange messages that do not mention the investigator and are not
   questions, **Then** the investigator does not reply. **Given** a message mentions the
   investigator, or is a question that no human answers within a short window, **Then** the
   investigator replies. **Given** a human replies inside a thread the investigator was answering
   in, **Then** the investigator stops replying in that thread until addressed again.
9. **Given** the roster strip shows a "Beacon is listening" control, **When** a member turns it
   off for the room, **Then** the investigator takes no unprompted turns until it is turned back
   on; the change is recorded as an incident event.
10. **Given** a room with several hundred messages, **When** a member sends a message, **Then** the
    room does not re-download the whole history; older history loads on demand as the member
    scrolls up.

---

### User Story 3 - Tell the investigation what it is about (Priority: P3)

A responder attaches context to the incident from the composer: a connected repository, a
component from the organization's architecture map, a telemetry source, a time window, an
artifact, or a past incident. The attachments show as chips in a context strip at the top of the
room and above the composer. Every agent in the room, house or external, sees the same scope. When
a component is pinned, the investigator's queries and the signal catalog are narrowed to it, its
repository mapping is used for code lookups, and the canvas is seeded from its dependencies. An
organization-level instructions document, with optional per-component sections, is delivered to
every agent. Links carried by the triggering alert (runbook, dashboard) are read at investigation
start and cited. Starting an investigation accepts an optional "what do you suspect?" line, and a
mention of the investigator that gives it a focus is recorded as steering attributed to the
person.

**Why this priority**: this is the largest accuracy lever, and it gives the existing repository
connection and architecture map a reason to exist in the room. It depends on the composer from
User Story 2.

**Independent Test**: in a room whose organization has one connected repository and one
architecture component, attach the component and a two-hour window, start an investigation with a
suspicion line, and confirm from an external agent's brief that the scope, the suspicion and the
instructions document all arrived.

**Acceptance Scenarios**:

1. **Given** a member opens the "+" control or types "@" followed by a component, repository,
   source or past incident name, **When** they choose one, **Then** a chip appears above the
   composer and in the room's context strip, an incident event records the attachment with who
   made it, and the attachment is visible to every agent's brief within seconds.
2. **Given** a component is pinned, **When** the investigator plans queries or any agent lists the
   signal catalog for this incident, **Then** results are scoped to the component's tags; the
   canvas shows the component's dependencies; code references resolve against the component's
   confirmed repository.
3. **Given** an organization admin edits the instructions document under Settings, **Then** the
   change is versioned and audited, and the current version is part of every agent's brief for
   every subsequent incident; a per-component section is included only when that component is
   pinned.
4. **Given** an incident opened by an alert that carries a runbook or dashboard link, **When** the
   investigation starts, **Then** the link's content is read, a row in the room says which link
   was read, and findings that draw on it cite it.
5. **Given** a member starts an investigation and types a suspicion, **Then** the run header shows
   "focused by <person> on <suspicion>" and the investigator's first steps address it.
6. **Given** a member sends "@Beacon focus on the 13:58 deploy", **Then** a steering event
   attributed to that member is recorded, the message carries a "steering" qualifier, and the next
   run header names the focus and the person.
7. **Given** a member removes a chip, **Then** the removal is recorded and agents' briefs reflect
   it.

---

### User Story 4 - The room remembers and shows what changed (Priority: P4)

When an incident resolves, or when the investigator identifies a durable fact, the room offers a
"Remember this?" card that a member can accept, edit, or reject; accepted entries join the
organization's memory with a link back to this incident and an optional expiry for facts that are
only true for a while. At every investigation start, related past incidents appear as a
dismissable card that reads as a hypothesis to test, with "related" and "not related" controls
whose answers improve future matching. Merges and deploys to mapped repositories inside the
incident window appear as a change card with links, and a pending service-to-repository mapping
can be confirmed from the room. An external agent's finding that is waiting for admission appears
as a muted placeholder rather than vanishing, and becomes a full row once admitted, tagged with who
admitted it. All of these cards share the agent-row anatomy from User Story 1.

**Why this priority**: closes the loop that makes the next incident faster. Depends on User
Stories 1 and 3.

**Independent Test**: resolve an incident, accept one memory proposal, open a new incident for
the same service and confirm the related-incident card cites the resolved one; confirm a pending
repository mapping from the room and see a change card for the window.

**Acceptance Scenarios**:

1. **Given** an incident is resolved, **When** the room renders, **Then** a "Remember this?" card
   proposes at most three facts with Accept, Edit and Reject; Accept records an organization-memory
   entry linked to this incident, with an optional expiry the member can set; Reject records the
   rejection and the card is not shown again for that fact.
2. **Given** the investigator identifies a fact it believes will hold beyond this incident,
   **Then** it proposes it through the same card rather than writing memory directly.
3. **Given** an investigation starts and the organization has related past incidents, **Then** a
   card lists up to three with a link each, labeled as something to test rather than a conclusion,
   with Related and Not related controls; the answers are recorded and change future ranking.
4. **Given** a mapped repository has merges or deploys within the incident window, **Then** a
   change card lists them with links, appears once per repository per window, and updates if new
   changes arrive.
5. **Given** a repository mapping for the incident's service is pending confirmation, **Then** the
   change card offers "confirm mapping"; confirming it is recorded and audited.
6. **Given** an external agent shares a finding that the admission gate holds, **Then** the stream
   shows a muted placeholder naming the agent and offering "review"; once admitted, the finding
   renders in full with "admitted by <person>"; if removed, the placeholder disappears.
7. **Given** a remediation suggestion, a memory proposal, a related-incident card or a change card
   is rendered, **Then** each uses the same headline, chip and fold structure as an investigator
   message.

---

### Edge Cases

- A member mentions a person who is in the organization but not in the room: the mention resolves
  and the person is notified through the existing notification path, but no presence is claimed.
- A pinned component is later deleted from the architecture map: the chip stays, marked stale, and
  scoping falls back to the whole incident until the chip is removed.
- Two members pin conflicting time windows: the latest pin replaces the previous one and the
  replacement is recorded.
- A runbook link is unreachable or requires authentication: the room says the link could not be
  read and the investigation proceeds without it.
- The instructions document is empty or absent: agents' briefs simply omit the section.
- A memory proposal is accepted twice by two members at once: one entry results.
- The listening toggle is off and a member mentions the investigator directly: the mention is
  honored (an explicit address always wins); only unprompted turns are suppressed.
- An external agent cannot render markdown: the plain text of every message remains available to
  agents unchanged; formatting is a rendering concern for the web room only.
- A very long thread (hundreds of replies): the thread is folded after a handful of replies with a
  count and an expand control.
- The room is viewed by a read-only lens (the manager brief, the hosted read-only gateway): none of
  the new controls appear, but all new rows and chips render.

## Requirements *(mandatory)*

### Functional Requirements

**Roster and presence**

- **FR-001**: The room MUST make the following glanceable from a SINGLE row at the top of the
  chat panel, about one line tall: who is present, the house investigator's state (idle,
  investigating, replying) and its current step while investigating, every joined external agent
  named after its owner and the host it runs in, and the room's scope (its attachments, the
  organization memory with the count of entries in play, and every telemetry source and repository
  scoped to this incident). Detail beyond what fits on that line MUST be reachable on demand, from
  that row, rather than rendered permanently above the conversation. **Amended 2026-09-21 after
  operator review of the built room**: the first implementation stacked four strips totalling
  261px above the first message and left the conversation 49% of a 874px panel. The requirement is
  the information, not the inventory: a reference the reader consults occasionally must not
  permanently outrank the conversation it describes.
- **FR-001a**: The conversation MUST be the largest thing in the panel. Chrome above the stream
  MUST stay at one row; a change that pushes the stream below about two thirds of the panel at
  the default height is a regression.
- **FR-002**: A member viewing the room in a browser MUST count as present; the roster MUST never
  show zero people while at least one member has the room open.
- **FR-003**: The roster MUST offer a per-room "Beacon is listening" control whose state is
  recorded as an incident event and visible to every participant.

**Message rendering**

- **FR-004**: Every message MUST be left-aligned. Authors MUST be distinguished by avatar shape
  and name colour: humans with round initials in a participant hue; the house investigator with a
  square mark in the accent colour, which no other author uses; external agents with a square mark
  in their owner's hue and a "via <host>" qualifier; system notices centered and muted with runs of
  the same kind collapsed. Sources (memory, telemetry, repositories) MUST never appear as authors.
- **FR-005**: Participant hues MUST come from the product's categorical data palette and MUST meet
  readable contrast in both the light and dark themes. Green, amber and red MUST be reserved for
  semantic states (admitted/validated/applied; waiting/inconclusive; ruled out/danger).
- **FR-006**: An investigator or external-agent finding MUST render as a headline sentence, a
  confidence chip from the fixed ladder (observation, pattern match, supported by context,
  validated, ruled out), citation chips for each query, source, code reference and memory entry
  used, and a collapsed "how I got here" section containing the run's queries. Percentages MUST
  not be shown as confidence.
- **FR-007**: A query citation chip MUST show the query on hover and open it on the canvas when
  activated; a code chip MUST open the referenced code; a memory chip MUST open the memory entry.
- **FR-008**: Messages MUST render markdown and fenced code; messages longer than roughly twelve
  lines MUST fold with a "show more" control. The plain text MUST remain what agents receive.
- **FR-009**: A running investigation MUST be shown as one row per run listing completed and
  current steps, updated in place, collapsing to a one-line summary when the run ends. The typing
  pulse MUST be removed.
- **FR-010**: Consecutive failed automatic replies MUST collapse into one row with a retry control.
- **FR-011**: The header's timer, Share and Start investigation controls MUST be fully visible at
  the default room width.

**Composer and human affordances**

- **FR-012**: Typing "@" MUST open a picker over present people, the investigator, joined agents,
  and (when the scope feature is present) components, repositories and sources; the chosen item
  is inserted as a mention that renders distinctly.
- **FR-013**: Shift+Enter MUST insert a new line; Enter MUST send.
- **FR-014**: Pasting an image or a block of text MUST create an incident artifact attached to the
  message and render as an attachment card.
- **FR-015**: A member MUST be able to reply to a message; replies render indented under the
  parent with a qualifier and carry the parent reference for agents.
- **FR-016**: The reactions on it, confirmed, ruled out and pin to timeline MUST be available on
  every message, recorded as incident events attributed to the member, and visible to agents; pin
  to timeline MUST make the message a timeline entry. No other reactions are offered.
- **FR-017**: The room MUST show an unread divider at the first message since the member's last
  visit, a jump-to-latest control, and day separators.
- **FR-018**: A member's own message MUST appear immediately on send and reconcile on confirm.
- **FR-019**: Members MUST be able to search the room's messages.
- **FR-020**: Sending a message MUST NOT re-download the whole history; history MUST load
  incrementally on scroll.

**Addressing policy**

- **FR-021**: The investigator MUST take a turn when mentioned, and when a message is a question
  that no human answers within a short window (default 20 seconds); it MUST NOT take a turn on
  other human-to-human messages. A human reply inside a thread the investigator is answering in
  MUST pause the investigator in that thread until it is addressed again. An explicit mention MUST
  be honored even when listening is off.

**Context and scope**

- **FR-022**: Members MUST be able to attach to the incident, from a "+" control or the "@"
  picker: a connected repository, an architecture-map component, a telemetry source, a time
  window, an artifact, or a past incident. Each attachment and removal MUST be an incident event
  attributed to the member.
- **FR-023**: Attachments MUST render as chips above the composer, where the control that
  creates them lives and where they are relevant while typing, and MUST be summarised in the room
  bar's scope control with the detail one click away. They MUST be part of every agent's brief and
  updates. **Amended 2026-09-21**: this originally required a second, permanent copy at the top of
  the room. Built, it cost 93px of the panel to duplicate what already sat above the composer.
- **FR-024**: When a component is pinned, the investigator's query planning and the signal
  catalog returned to any agent for this incident MUST be scoped to the component's tags, code
  lookups MUST use the component's confirmed repository mapping, and the canvas MUST be seeded from
  the component's dependencies. A deleted component leaves a stale chip and scoping falls back.
- **FR-025**: Organization admins MUST be able to maintain an instructions document under
  Settings, with optional per-component sections; every edit is versioned and audited; the current
  version is included in every agent's brief, with a component section only when that component is
  pinned.
- **FR-026**: When the triggering alert carries runbook or dashboard links, the investigator MUST
  read them at investigation start, the room MUST show a row naming what was read (or that it could
  not be read), and findings drawing on them MUST cite them.
- **FR-027**: Starting an investigation MUST accept an optional suspicion line; a message that
  mentions the investigator with a focus MUST be recorded as a steering event attributed to the
  member; the run header MUST show "focused by <person> on <focus>".

**Memory and change**

- **FR-028**: On resolution, and when the investigator identifies a durable fact, the room MUST
  show a proposal card with Accept, Edit, Reject and an optional expiry; Accept records an
  organization-memory entry linked to the incident; Reject records the rejection; the investigator
  MUST NOT write memory except through an accepted proposal. Concurrent accepts yield one entry.
- **FR-029**: At every investigation start, related past incidents MUST be shown as a card of up
  to three, labeled as something to test, with Related and Not related controls whose answers are
  recorded and used in future ranking.
- **FR-030**: Merges and deploys to mapped repositories within the incident window MUST appear as
  one change card per repository with links, updating as changes arrive; a pending mapping MUST be
  confirmable from the card, and the confirmation audited.
- **FR-031**: A finding held by the admission gate MUST appear as a muted placeholder naming the
  agent and offering review; on admission it MUST render in full tagged with the admitter; on
  removal the placeholder disappears.
- **FR-032**: Remediation suggestions, memory proposals, related-incident cards and change cards
  MUST share the agent-row anatomy of FR-006.

**Boundaries**

- **FR-033**: Nothing in this feature MUST execute a remediation or approve one; suggestions remain
  suggestions (constitution v2.0.0).
- **FR-034**: Read-only viewers MUST see every new row and chip and none of the new controls.

### Key Entities

- **Context attachment**: something the incident is declared to be about: a repository, an
  architecture component, a telemetry source, a time window, an artifact, or a past incident; who
  attached it, when, and whether it is stale.
- **Steering**: a focus given to the investigator by a person, at investigation start or by
  mention; who gave it and when.
- **Instructions document**: the organization's standing guidance to every agent, with optional
  per-component sections; versioned.
- **Memory proposal**: a candidate organization-memory entry raised at resolution or by the
  investigator; its state (proposed, accepted, edited, rejected), the incident it came from, an
  optional expiry.
- **Related-incident judgment**: a member's answer that a past incident is or is not related to
  this one.
- **Reaction**: one of four meanings applied by a member to a message.
- **Reply**: a message that answers a specific earlier message.
- **Listening state**: whether the investigator takes unprompted turns in this room.
- **Run progress**: the steps of one investigation run, each completed or current.
- **Confidence level**: one of five ladder values on a finding.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A new arrival can name who is in the room, what the investigator is doing, and the
  investigator's most confident finding within 10 seconds of opening the room, without scrolling
  or clicking, in a moderated test with five responders.
- **SC-002**: The presence count matches the number of members with the room open in 100% of
  checks across two browsers.
- **SC-003**: In a room where two humans exchange 20 messages with each other and address the
  investigator twice, the investigator takes exactly two turns.
- **SC-004**: An attachment made by one member is visible in every other participant's room and
  in every agent's brief within 5 seconds.
- **SC-005**: With one component pinned, at least 90% of the investigator's queries in the run
  reference that component's tags, measured over the local harness scenarios.
- **SC-006**: Sending a message in a room with 500 events transfers less than 10% of the data it
  transfers today.
- **SC-007**: Every confidence shown in the room is one of the five ladder values; no percentage
  appears in any rendered finding.
- **SC-008**: An accepted memory proposal appears as a related-incident card in the next incident
  for the same service in 100% of harness runs.
- **SC-009**: All new rows and chips render correctly in both light and dark themes with readable
  contrast, verified by screenshot review.

## Assumptions

- The organization's repository connection, architecture map, organization memory, artifacts,
  admission gate and signal catalog already exist and are reused; this feature adds room-level
  reach to them rather than new back-ends.
- The "short window" for an unanswered question defaults to 20 seconds and is an organization
  setting.
- The instructions document is one document per organization, edited by admins, with
  per-component sections keyed by architecture-map component; no per-team documents in this
  feature.
- Reactions are limited to the four named meanings by design; a general emoji picker is out of
  scope.
- Skills (reusable named procedures) and parsing pasted content for entities and times are out of
  scope, as are a Slack-first chat, billing changes, and any executing remediation.
- Sequencing: Phase 1 is User Story 1; Phase 2 is User Story 2; Phase 3 is User Story 3; Phase 4
  is User Story 4. Each phase is independently shippable and each later phase depends on the
  earlier ones.
- External agents keep receiving plain text and structured events; every new affordance is an
  incident event so the CLI follow-up can consume it later without a protocol change.
