# Feature Specification: Main-Context Governance Visibility

**Feature Branch**: `20260903-101046-shared-context-governance`
**Created**: 2026-09-03
**Status**: Draft
**Input**: User description: "Shared-context governance visibility in the war room's main investigation window. The main widget/investigation window must show the current status of the shared (main) context. Investigators and their agents (edge agents asking to join their findings into the main context) produce new findings that are proposed for sharing with other investigators; each proposed item shows its confidence level. Pending items (requesting to join the main context but not yet approved) must be highly visible so investigators and other incident members can vote on whether the context is relevant and should join the main context. History must show, for each item that entered the main context: that it entered, who voted for it, why it entered, when it entered, and who checked/verified it. For items already in the main context, show which team members pulled them (got updated with the main context of the investigation). If an item was voted down / removed after joining the main context, show why and who voted it down. The main investigation window must also show an indication of the timeline of the investigation."

## Current State and Motivation

A war room already has a **main context**: the set of findings every investigator and every
investigator's agent is expected to share. Today three separate mechanisms govern what enters and
leaves it, and each one has its own partial surface:

1. **Admission gate (feature 034).** A finding is *staged* when contributed, and is *admitted* into
   the main context once enough participants corroborate it, with a confidence level
   (unsupported, asserted, corroborated, reproduced) and an optional platform verification. The only
   view of staged findings is a staging panel that is collapsed by default and separate from the
   feed, so a finding waiting for corroboration is invisible unless someone goes looking.
2. **Contest and quarantine (feature 029).** An admitted finding can later be flagged, voted on and
   quarantined as wrong context. The votes and reasons are recorded, but they surface only in the
   post-incident record's "wrong context" appendix, not in the room while the incident is live.
3. **Proposals, agent signals and human votes (Landfall Edge, feature 20260831).** An investigator
   or their agent can propose that a resource is or is not implicated; agents attach signals with a
   confidence, humans vote, and a majority of currently-joined humans produces a verdict. The verdict
   is propagated, but nothing in the main investigation window shows what is open, who has voted,
   or how close a proposal is to a decision.

Two things are missing outright:

- **Nothing records who has pulled the main context.** An agent fetching the brief, an edge
  companion syncing its local mirror, or a person opening the room leaves no trace, so an incident
  lead cannot tell which team members are actually working from the current shared picture.
- **Nothing shows the investigation's own timeline inside the main window.** The ordered incident
  timeline exists and is authoritative, but the investigator working in the main window has no
  compact indication of where the investigation is and when the main context changed.

This feature adds one governance view to the main investigation window that makes the state of the
main context, the items requesting to join it, their confidence and votes, their full history, who
has pulled them, and the investigation timeline visible to every incident member at a glance. It
changes what is *visible* and *recorded*; it does not change how a finding earns admission, how a
verdict is reached, or who may decide (those rules are owned by the three features above and are
reused, not redefined).

## Clarifications

### Session 2026-09-03

- Q: Today the admission gate is switched off in every environment, so every contributed finding
  enters the main context immediately and nothing is ever "pending". Should this feature make the
  gate enforcing by default so that pending items actually exist? → A: **Yes, for every
  organization.** Shipping this feature sets the admission gate to enforcing for all existing and
  new organizations, so a contributed finding waits in the main window until it earns admission.
  Administrators keep the ability to set their organization back to report-only or off afterward;
  the view stays correct in those modes and says so (FR-003). This is a deliberate behavior change
  for every existing customer and is called out in FR-027 and the release notes.
- Q: What counts as a team member having "pulled" a main-context item? → A: **Only a fetch by the
  member's own agent session or edge companion counts.** A member reading the room by hand in the
  web app is not a pull and will show as behind until their agent or companion receives the current
  main context. This is accepted: the point of the pull list is to know whose *harness* is working
  from the shared picture. No explicit acknowledgement step is added.

### Session 2026-09-03 (clarify)

- Q: Where should the governance view live in the main investigation window? → A: **As a
  protected canvas widget** at the top of the canvas, rendered through the same widget system as
  every other canvas element but flagged so that no prompt, agent or user reshaping can remove,
  hide, collapse or reorder it below other widgets. It is present in every member's canvas from the
  moment the room opens.
- Q: Staged findings (admitted by a corroboration bar) and Edge proposals (decided by a majority of
  currently-joined humans) both "request to join". How does the waiting list present them? → A:
  **One list.** Findings and proposals interleave, ordered by closeness to decision then age; each
  item is labeled with its kind and shows its own bar (corroborations needed, or votes needed out of
  the currently-joined humans), and the vote control adapts to the item's kind. Neither mechanism's
  rules change.
- Q: When an item is voted out of the main context, how are the agents that had pulled it told? →
  A: **Configurable per organization** in organization settings, with three modes: (1) *urgency
  routing*, the default: an interrupt to any agent whose current line depends on the retracted item
  and next-interaction delivery to every other agent that pulled it, reusing Landfall Edge's
  existing delivery-urgency mechanism; (2) *always interrupt*: every agent that pulled it is
  interrupted immediately; (3) *next interaction only*: no interrupts. Changing the setting is
  audited and takes effect for retractions after the change.
- Q (operator feedback after the first live look, 2026-09-03): the widget read as a wall of text
  that took over the window; expected "more of a timeline, with less text, expandable", a
  Timeline or Context tab, and a notification when something enters or needs a vote. → A: **The
  widget is timeline-first and tabbed.** One always-visible header line (counts, gate, waiting
  badge); tabs *Timeline* (default: the strip plus a compact newest-first list of transitions,
  each expandable into its item), *Context* (the four sections as one-line rows that expand into
  evidence, controls and history; waiting rows keep their two vote buttons inline), *People*
  (pull roster), *Propose*. A per-viewer "seen" marker, kept in the browser only, drives a banner
  and a mark on the Context tab whenever an item entered, was removed, or is newly waiting since
  the viewer last reviewed; opening Context or dismissing clears it. First visit seeds the marker
  so a room never opens shouting about its whole history. FR-003a's "status line and waiting count
  always visible" was unchanged at this point (superseded by the third clarification below); the
  sections are no longer open by default.
- Q (second live look, 2026-09-03): the tabs inside a canvas widget were not what was meant. The
  expectation is a **top-level Context tab next to Canvas** (with Postmortem, Comms, Status), and a
  **visual timeline** like a host-cities timeline (a centre line, a time bubble per point, cards
  alternating left and right) or a horizontal one, not a text list. → A: **The governance view is
  its own incident tab.** The canvas keeps a one-line protected bar (counts, gate, waiting badge,
  the unseen notice, "Open Context") in the protected lane; that bar was FR-003a's always-visible
  status until the design revision recorded in the next clarification retired it. The Context
  tab shows the status line, the notification, filter pills (All ·
  Waiting · In context · Removed · Not admitted), a vertical timeline (newest first) where every
  transition and every waiting item is a bubble with its card (the item's compact row, vote buttons
  inline, details behind a chevron), then People and Propose. The Context tab in the strip carries
  the waiting count and an unseen dot. Opening the tab marks the current view seen.
- Q: Must a member give a reason for a negative vote? → A: **Only when voting an admitted item
  out.** Voting an item out of the main context requires a short reason (matching the existing
  flag-and-quarantine rule); opposing or supporting a waiting item keeps the reason optional.
- Q (design revision, 2026-09-03, after PR #2156/#2161 shipped): the operator updated the War Room
  design (`War Room.dc.html`): the canvas opened with four header rows, and the timeline read as
  decorative with filter pills that removed rows from the sequence. → A: **The canvas bar is
  retired and FR-003a is revised** (PR #2162). The always-visible governance signal is the incident
  tab strip's Context tab (waiting count + unseen mark) plus the header's "n waiting on you" chip;
  the status line lives on the Context tab. The Context tab is ONE feed on a single rail: a coloured
  marker per point (entered / removed / waiting / lifecycle), item cards that expand on click
  (waiting items open by default), lifecycle points as one line, and a legend that spotlights a
  colour instead of filtering. The tab renders inside the war-room shell (same header, same chat).
  Record: `research.md` R14.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See the state of the main context and what is waiting to join it (Priority: P1)

An investigator working in the main investigation window sees, without opening anything, a status
line for the main context (how many items are in it, how many are waiting, when it last changed)
and a prominent list of every item requesting to join. Each waiting item shows who or what proposed
it, its confidence, how many votes it has against how many it needs, and who has already taken a
position. The investigator, or any other joined incident member, can vote on it right there.

**Why this priority**: This is the core ask. Findings that wait for approval in a collapsed panel
are effectively lost during an incident; making them visible and votable in the main window is what
turns the admission mechanism from a filter into a shared decision.

**Independent Test**: Stage a finding from an agent session and open the war room as a second
member. The pending item is visible in the main window without any click, shows confidence and
vote tally, and the second member can cast a vote that updates the tally for everyone in the room.

**Acceptance Scenarios**:

1. **Given** a war room with two admitted items and one staged item, **When** any joined member
   opens the main investigation window, **Then** they see a main-context status showing two items in
   context, one waiting, and the time of the last change, and the waiting item is listed with its
   proposer, confidence and vote tally without expanding anything.
2. **Given** a staged item shown in the main window, **When** a joined member votes that it is
   relevant, **Then** the item's tally updates for every member in the room within a few seconds,
   the member's name appears among the supporters, and if the item now meets its bar it moves from
   the waiting list into the main context with the time it entered.
3. **Given** an item proposed by an agent that carries the agent's confidence, **When** it is
   listed, **Then** it is labeled as proposed by that agent on behalf of its investigator, shows the
   agent's confidence, and the agent's own signal is shown separately from human votes and never
   counted toward the bar.
4. **Given** a member has already voted on an item, **When** they vote again with a different
   position, **Then** their earlier vote is replaced, not added, and the tally reflects one vote from
   them.
5. **Given** an agent session joined to the room, **When** the agent asks the room for its brief or
   updates, **Then** the pending items are offered to the agent as *pending* with their tallies, and
   the agent can signal support or opposition with a confidence but cannot vote.

---

### User Story 2 - Understand why and when an item entered the main context (Priority: P1)

For any item that is in the main context, an incident member can see its history: when it entered,
what bar it had to meet and how it met it, every person who voted or corroborated (with their
position and any reason they gave), who verified it and how, and who originally proposed it. The
same history is visible for items that were rejected or withdrawn, so a member can see that
something was considered and why it did not enter.

**Why this priority**: The value of a gated main context is that each item carries a defensible
reason for being there. Without a visible trail a member cannot tell a well-corroborated fact from
something that slipped in, and the post-incident record cannot be trusted either.

**Independent Test**: Take one admitted item that reached its bar through two corroborations and a
platform verification. Open its history from the main window and confirm it lists the entry time,
the bar, both corroborators with positions and reasons, the verification and who or what performed
it, and the original proposer.

**Acceptance Scenarios**:

1. **Given** an item that entered the main context, **When** a member opens its history, **Then**
   they see the entry time, the reason it entered (the bar it met, or the verdict that admitted it),
   every human who voted with their position and reason, every agent signal with its confidence,
   any verification with who performed it and when, and the proposer.
2. **Given** an item that was proposed but rejected or withdrawn, **When** a member looks at the
   room's history, **Then** the item is listed as not admitted with the same detail, and a withdrawn
   item shows that it was withdrawn and by whom without exposing content the author withdrew.
3. **Given** an item admitted while the gate was not enforcing, **When** a member opens its history,
   **Then** the reason shown states plainly that it entered automatically because the gate was off
   or in report-only mode, and no vote or bar is implied.

---

### User Story 3 - Know who has pulled the main context (Priority: P2)

For each item in the main context, and for the main context as a whole, a member can see which team
members have pulled it: an agent session or edge companion acting for them has received the current
main context since the item entered. Members whose agent or companion has not pulled since the last
change are visibly behind, so an incident lead can see whose harness is working from a stale picture
and reach out. Reading the room by hand in the web app does not count as a pull.

**Why this priority**: A shared context only helps if the people investigating, and the agents doing
the work for them, actually have it. This is the one capability that requires new recording rather
than new display.

**Independent Test**: Admit a new item, then have one member's agent fetch the brief and leave a
second member idle. The item shows the first member as having pulled it (via their agent, with the
time) and the second member as not yet current.

**Acceptance Scenarios**:

1. **Given** an item entered the main context at a given time, **When** a member's agent or edge
   companion subsequently receives the main context, **Then** the item shows that member as having
   pulled it, with the time and the channel it came through (their agent session or their edge
   companion).
2. **Given** the main context changed after a member last pulled it, **When** anyone views the
   member roster in the governance view, **Then** that member is marked as behind, with how long ago
   they last pulled.
5. **Given** a member who has been reading the room in the web app but whose agent or companion has
   not fetched since the last change, **When** the roster is viewed, **Then** that member is shown
   as behind, and the view says a pull is counted only when their agent or companion receives the
   context.
3. **Given** a member's agent pulls the main context twice, **When** the pull list is shown,
   **Then** the member appears once with their most recent pull time, not twice.
4. **Given** a member pulled an item and it was later voted out of the main context, **When** the
   removed item's history is viewed, **Then** it still lists who had pulled it while it was in
   context, so the lead knows who may be acting on a retracted fact.

---

### User Story 4 - See when an item was voted out after entering, by whom and why (Priority: P2)

When an item that was in the main context is flagged and voted out as wrong context, that fact is
visible in the main window: the item is shown as removed, with who flagged it, every person who
voted it down with their reason, when it left, and whether it was restored later. Members currently
working a line that depended on the item are the first to see it.

**Why this priority**: A retracted fact that nobody notices is more dangerous than one that never
entered. Today this trail exists only in the post-incident appendix.

**Independent Test**: Flag an admitted item, have two members vote it down with reasons, and confirm
the main window shows the item as removed with both voters, both reasons and the removal time, and
that its history retains its original entry trail.

**Acceptance Scenarios**:

1. **Given** an admitted item is flagged and voted out, **When** any member views the main window,
   **Then** the item no longer counts toward the main context, is listed under removed items with who
   flagged it, who voted it down, each reason, and the time it left.
2. **Given** a removed item, **When** a member opens its history, **Then** both trails are present:
   how it entered and how it left, in order.
3. **Given** a removed item is later restored, **When** a member views it, **Then** it is back in
   the main context with the restoration recorded in its history alongside the earlier removal.
4. **Given** a member whose agent has pulled an item that is later voted out, **When** the removal
   happens, **Then** that member's agent is told that the item was retracted and why, through the
   delivery mode the organization has configured (by default an interrupt if the agent's current
   line depends on it, otherwise on its next update), so the agent stops relying on it.
5. **Given** an organization administrator changes the retraction delivery mode, **When** the next
   item is voted out, **Then** agents are told through the new mode and the settings change appears
   in the organization's audit trail.

---

### User Story 5 - See the investigation timeline in the main window (Priority: P3)

The main investigation window shows a compact indication of the investigation timeline: when the
incident was declared, the current phase, and every point at which the main context changed (an item
entered, was removed or restored, a verdict was reached). Selecting a point reveals the item and its
history. Members can tell at a glance how far the investigation has progressed and how recently the
shared picture changed.

**Why this priority**: Orientation. It reuses the authoritative timeline that already exists; the
new part is showing it in the main window and marking the main-context transitions on it.

**Independent Test**: In a room where three items entered and one was removed over an hour, the
main window's timeline strip shows the declaration, the four transitions in order with times, and
selecting the removal point opens that item's history.

**Acceptance Scenarios**:

1. **Given** an active incident, **When** a member views the main window, **Then** a timeline
   indication is present showing the incident's declaration time, its current phase, elapsed time,
   and each main-context transition in order.
2. **Given** a transition on the timeline, **When** the member selects it, **Then** the
   corresponding item and its history are shown.
3. **Given** the main context changes while the member is viewing, **When** the change lands,
   **Then** the timeline gains the new point without a refresh.

---

### Edge Cases

- **Votes on an item that was just withdrawn.** The vote is recorded but changes nothing; the voter
  is told the item was withdrawn before their vote landed.
- **Majority shifts because someone joined or left.** A proposal can move from decided back to
  pending with no new vote; the view must show the current required count and explain the shift
  rather than silently changing the tally.
- **An agent proposes and its own investigator votes.** The human vote counts; the agent signal is
  shown but never counted, and the same person is never counted twice through their own agent.
- **A pull that arrives while the context is changing.** The pull is attributed to the state of the
  main context at the moment it was served, so a member is shown as current for exactly the items
  they actually received.
- **Guest participants.** A guest's vote counts if the admission rules allow a guest to corroborate;
  a guest's pull is recorded like a member's. The view labels guests as guests.
- **A very large room.** With dozens of pending items, the view stays usable: items are ordered by
  how close they are to a decision, then by age, and the status line still reads at a glance.
- **A participant with no permission to vote.** They see the pending items and tallies but not a
  vote control, and are told why.
- **An administrator turns the gate back to report-only or off.** Items enter automatically again;
  the status says so, and in report-only mode the view still shows what the gate *would* have held,
  clearly labeled as advisory.
- **Rooms already open when the gate switches to enforcing.** Items admitted before the switch stay
  in the main context with the reason "entered while the gate was off"; only findings contributed
  after the switch wait.
- **A member with no agent or companion at all.** They never register a pull and are always shown
  as behind, with the reason that no agent or companion is bound to them, so the lead does not read
  it as neglect.
- **Control plane unreachable for an edge companion.** The companion's local copy of the main
  context is shown with its age; no pull is recorded until it reconnects and actually receives the
  current state.

## Requirements *(mandatory)*

### Functional Requirements — Main-context status

- **FR-001**: The main investigation window MUST show a main-context status that is visible without
  any user action: the number of items in the main context, the number waiting to join, the number
  removed, and the time of the most recent change.
- **FR-002**: The status MUST update for every joined member as soon as the main context changes,
  without a refresh, and MUST show the same values to every member at the same moment.
- **FR-003**: When the admission gate is not enforcing for the organization, the status MUST say so
  in plain words so no one reads an empty waiting list as "everything is corroborated".
- **FR-003a** (revised 2026-09-03, design revision; see Clarifications): The governance view
  (status, waiting list, history, pulls, timeline) MUST be the incident's **Context** tab, reachable
  from every view of the incident through the incident tab strip, which is chrome: present from the
  moment the room opens and impossible for any prompt, agent or user reshaping of the canvas to
  remove, hide or move. The tab MUST carry the waiting-item count and a mark for unseen change, and
  the incident header MUST show, wherever the member is, a chip for items waiting on that member.
  The full status line (counts, gate mode, last change) lives on the Context tab; the canvas carries
  no governance row of its own.

### Functional Requirements — Items requesting to join

- **FR-004**: Every item requesting to join the main context (a staged finding or an open proposal)
  MUST be listed in one waiting list in the main window with: what it says, its kind (finding or
  proposal), who or what proposed it, when, its confidence, the bar it must meet (corroborations
  needed, or votes needed out of the currently-joined humans), the current tally against that bar,
  and everyone who has taken a position with their position and any reason. The vote control MUST
  adapt to the item's kind.
- **FR-005**: An item proposed by an agent MUST be labeled as proposed by that agent on behalf of
  its investigator, and MUST show the agent's stated confidence.
- **FR-006**: Agent signals MUST be shown separately from human votes and MUST NOT be counted toward
  any bar or majority. (Reuses the existing rule; restated here because the view must make it
  visible.)
- **FR-007**: Any joined human incident member permitted to corroborate MUST be able to vote on a
  waiting item directly from the main window. A reason is optional on a waiting item, for both
  support and opposition.
- **FR-008**: A member's repeat vote on the same item MUST replace their earlier vote. One person
  MUST be counted once even when they vote both directly and through an agent or chat bridge.
- **FR-009**: Waiting items MUST be ordered so that the ones closest to a decision appear first,
  then by age, and the list MUST remain legible with at least fifty waiting items.
- **FR-010**: Pending items MUST be offered to joined agent sessions as pending, with their tallies,
  so an agent can supply evidence, and MUST NOT be presented to agents as established context.

### Functional Requirements — History of entry

- **FR-011**: For every item that entered the main context, the system MUST record and show: the
  time it entered, the reason (the bar met, the verdict reached, or automatic entry because the gate
  was off or report-only), every human who voted with position, reason and time, every agent signal
  with confidence, every verification with who or what performed it and when, and the proposer.
- **FR-012**: For every item proposed but not admitted (rejected or withdrawn), the system MUST show
  the same trail, except that a withdrawn item's content MUST NOT be shown beyond the fact that it
  was withdrawn, by whom and when.
- **FR-013**: The history MUST be reconstructible from the incident's own record alone; a member
  viewing the room days later MUST see the same trail as a member who watched it happen.

### Functional Requirements — Pulls

- **FR-014**: The system MUST record a pull whenever an agent session or edge companion bound to a
  member receives a main context that has changed since that agent's last recorded pull, with the
  member, the channel (agent session or edge companion), the time, and which items were included.
  Repeated fetches with no intervening main-context change record nothing further (the record
  answers "does this member have the current picture", not "how often did their agent poll"). A
  member viewing the room in the web app MUST NOT be recorded as a pull.
- **FR-015**: Each item in the main context MUST show which members have pulled it since it entered,
  with each member's most recent pull time and channel, one entry per member.
- **FR-016**: The governance view MUST show, for every joined member, whether they are current with
  the main context or behind it, and if behind, how long ago their last recorded pull was (the last
  time their agent received a changed main context, per FR-014); a member with no agent or
  companion bound MUST be shown as behind with that reason.
- **FR-017**: A removed item MUST retain the list of members who pulled it while it was in the main
  context.
- **FR-018**: Pull records MUST be visible to every joined member of the incident and MUST NOT be
  fed to agents as incident context.

### Functional Requirements — Removal after entry

- **FR-019**: When an item in the main context is flagged and voted out, the main window MUST show
  it as removed with who flagged it, every person who voted it down with reason and time, and the
  time it left the main context. A vote to remove an admitted item MUST carry a reason; the vote
  control MUST NOT accept a removal vote without one.
- **FR-020**: A removed item's history MUST present its entry trail and its removal trail in order,
  and any later restoration MUST be appended to the same history.
- **FR-021**: When an item is removed, every agent session that had pulled it MUST be told that the
  item was retracted and why. How it is told is an organization setting with three modes: urgency
  routing (default: interrupt an agent whose current line depends on the item, next-interaction
  delivery for the rest, reusing the existing delivery-urgency mechanism), always interrupt, or next
  interaction only. The setting MUST be visible and changeable by organization administrators, and
  each change MUST be audited.

### Functional Requirements — Investigation timeline

- **FR-022**: The main investigation window MUST show a compact timeline indication with the
  incident's declaration time, current phase, elapsed time, and each main-context transition (entry,
  removal, restoration, verdict) in order with its time.
- **FR-023**: Selecting a transition on the timeline MUST reveal the item and its history.
- **FR-024**: The timeline MUST reflect new transitions for every joined member without a refresh.

### Functional Requirements — Record

- **FR-025**: Everything this feature shows MUST derive from the incident's authoritative ordered
  timeline; no vote, pull, removal or verification may exist only in a member's local view.
- **FR-026**: The post-incident record MUST include, for each item, its entry trail, its pull list,
  and any removal trail, so the live view and the record never disagree.

### Functional Requirements — Gate default

- **FR-027**: On release, the admission gate MUST be set to enforcing for every existing and every
  new organization, so a contributed finding waits in the main window until it earns admission.
  Administrators MUST retain the ability to change their organization's gate to report-only or off
  afterward, and the change MUST be recorded in the organization's audit trail.
- **FR-028**: Items admitted before an organization's gate became enforcing MUST remain in the main
  context, with their history stating that they entered while the gate was off.

### Key Entities

- **Main Context**: The set of items currently admitted for the incident, with a count of waiting
  and removed items and the time of its last change. A projection of the timeline, never stored
  separately.
- **Context Item**: A finding or proposal with a lifecycle: waiting, in context, removed, restored,
  rejected, withdrawn. Carries its proposer, confidence, class, the bar it must meet, and its
  ordered history. Covers both the staged-finding path and the proposal path so the view shows one
  list.
- **Position**: A human vote or corroboration on a Context Item: who, position, reason, time,
  channel. Replaces the same person's earlier position.
- **Agent Signal**: An agent's evidence on a Context Item with confidence and examined material.
  Shown, never counted.
- **Verification**: A platform check performed on a Context Item: what was checked, by whom or what,
  result, time.
- **Pull**: A record that an agent session or edge companion bound to a member received the main
  context: member, channel, time, and the items included at that moment.
- **Removal**: The flag-and-vote trail that took a Context Item out of the main context: flagger,
  voters with reasons, time, and any later restoration.
- **Timeline Transition**: A point on the investigation timeline where the main context changed,
  linked to the Context Item concerned.
- **Governance Settings**: Per-organization settings this feature reads: the admission gate mode
  (enforcing by default after release) and the retraction delivery mode (urgency routing by
  default, always interrupt, or next interaction only). Changes are audited.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A member opening the main investigation window can state how many items are in the
  main context and how many are waiting within 5 seconds, with no clicks.
- **SC-002**: A vote cast by one member is reflected in every other joined member's view within 3
  seconds in 95% of cases.
- **SC-003**: For any admitted item, a member can name who voted for it, why it entered, when it
  entered and who verified it within 30 seconds of opening the room, in at least 90% of moderated
  usability trials.
- **SC-004**: An incident lead can identify every member who has not pulled the current main context
  within 10 seconds of looking at the governance view.
- **SC-005**: 100% of items removed after entry show the remover, the voters, their reasons and the
  removal time, and 100% of agent sessions that had pulled a removed item are told of the retraction
  on their next interaction.
- **SC-006**: The main-context history shown live and the corresponding section of the post-incident
  record agree on every entry, vote, verification, pull and removal, in 100% of sampled incidents.
- **SC-007**: With 50 waiting items in a room, the status line and the first screen of the waiting
  list render and remain scrollable and votable without perceptible lag.

## Assumptions

- The three existing governance mechanisms (finding admission with corroboration bars, contest and
  quarantine of admitted findings, and proposals with human-majority verdicts) remain the rules of
  record. This feature presents them in one view and adds pull recording; it does not add a fourth
  way for something to enter or leave the main context.
- "Investigators and their agents" means joined human participants (members and guests) and the
  agent sessions or edge companions bound to them. A vote is always a human act; an agent can only
  signal.
- Any joined human permitted by the organization's admission rules to corroborate may vote from the
  main window; no new role is introduced.
- The "main investigation window" is the primary working area of the war room where the canvas and
  the conversation live, not a separate page. The governance view lives in the canvas as a protected
  widget (Clarifications, 2026-09-03) and is not collapsed by default.
- Confidence shown for a waiting item is the confidence its proposer or the proposing agent stated,
  plus the room's derived level once positions accumulate; the two are labeled distinctly.
- Pull records are incident-scoped and visible to incident members only; they are not an
  organization-wide activity log.
- Every path by which an agent or edge companion receives the main context passes through the
  control plane, so a pull can be recorded there without changing the CLI. If a path turns out to
  bypass it, recording that path is a CLI follow-up (see Out of Scope).
- Turning the gate to enforcing for every organization is accepted as a behavior change for existing
  customers; it is announced in release notes and administrators can revert per organization.
- Existing realtime delivery to joined members is reused for every update this feature shows.
- The existing collapsed staging panel is retired once the governance widget ships; its member
  affordances (propose a finding, corroborate, request verification, withdraw) move into the
  widget's waiting list so there is one surface for the main context.

## Dependencies

- The finding admission gate and its confidence levels, verification and staging lifecycle.
- The contest, vote and quarantine path for already-admitted findings, including its recorded
  reasons and voters.
- The Landfall Edge proposal, agent-signal, human-vote and verdict model, including the
  currently-joined-human denominator and its presence lease.
- The authoritative ordered incident timeline and its realtime delivery to joined members.
- The agent-facing room surface (brief, updates, shared-context reads) through which agents and edge
  companions receive the main context, as the source of pull events.
- The post-incident record and its existing "considered but not admitted" and "wrong context"
  sections.

## Out of Scope

- Changing how a finding earns admission, the corroboration bars, the majority rule, or who may
  decide.
- Any automatic resolution of a stalled vote (timeouts, escalation, override roles).
- Organization-wide read analytics or dashboards beyond the incident's own governance view.
- Notifications outside the room (email, paging) when a member falls behind the main context.
- Counting a member's own reading of the web room, or an explicit "I have this" acknowledgement, as
  a pull.
- Changing the Landfall CLI's own tool surface. If a pull must be recorded from a CLI call that the
  control plane cannot already observe, that is a follow-up in the CLI repository, sequenced after
  this feature lands.
