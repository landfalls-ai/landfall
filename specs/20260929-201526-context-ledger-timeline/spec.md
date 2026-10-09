# Feature Specification: Context tab as a Ledger timeline

**Feature Branch**: `20260929-201526-context-ledger-timeline`
**Created**: 2026-09-29
**Status**: Implemented (PR #2302) <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. Update this
line when the feature merges; a spec left at Draft after shipping is worse than no status at all,
because it reads as unbuilt work. See specs/README.md. -->
**Input**: Operator request (2026-09-29): "The visual representation of the context tab, the
timeline, is really not self-explanatory. It should look really minimal ... expandable ... a feeling
of timeline ... really self-explanatory to the user what was the timeline, what was accepted by who,
when." The review artifact <https://claude.ai/artifact/Uy1UG7xHyJpTqvkCheHs4Z> evaluated the tab
on app.landfalls.ai (room Landfall 166), inventoried everything it does, summarized UX research and
offered four directions. **Operator decisions, same day:** direction **A, "Ledger"**; **oldest
first**; rename **"main context" to "shared context"** in every human-facing surface (the tab label
stays "Context").

## Why

The Context tab is where a room decides what every agent is told. Today it is event-centric: every
card is titled "Entered the main context", badged "entered" and ticked, while the statement people
scan for is grey and truncated. Who proposed an item and who accepted it sit two clicks deep (open
the card, then "Positions, evidence and history"), the same votes are listed twice, every accepted
item always shows a reason field and four near-synonym controls (Flag, Vote out, Keep, Mark
invalid), the rules are in engine words ("needs 1 corroboration, a human in the chain", "gate on",
"Lifecycle 4"), and one item that entered, was removed and was restored appears as three separate
cards. Half the screen is taken by the roster and propose cards. The data behind the tab is complete;
the problem is hierarchy and wording.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Read what happened, and who accepted what, without clicking (Priority: P1)

A responder opens the Context tab mid-incident. Reading top to bottom they see the room's story in
order: the incident was declared, stages changed, each item was proposed, and for every item who
proposed it, who voted on it and when it was accepted or removed, all on one line per item.

**Why this priority**: This is the question the operator named ("what was accepted by who, when")
and the one the current tab fails. Everything else builds on this row.

**Independent Test**: Render the tab for a room with accepted, waiting, removed and withdrawn items,
stage changes and a pin, without clicking anything. Every item row shows its time, its state as a
word and a shape, its statement, its proposer, its voters and (when decided) the decision time.

**Acceptance Scenarios**:

1. **Given** a room whose items were proposed at 09:41, 09:47 and 09:54, **When** the tab opens,
   **Then** the rows appear in that order, oldest first, each at its proposal time.
2. **Given** an item a Codex agent acting for pickjonathan proposed and jhonny confirmed at 10:01,
   **When** the tab opens, **Then** its collapsed row shows the Codex agent (as an agent, "
   pickjonathan's Codex"), jhonny with a vote-for mark, and "accepted 10:01".
3. **Given** an item that entered at 09:49 and was removed at 10:06, **When** the tab opens,
   **Then** it appears as one row marked Removed with "removed 10:06", not as two rows.
4. **Given** a stage change to Mitigating at 10:05, **When** the tab opens, **Then** a divider
   reading "Mitigating · 10:05" separates the rows before and after it.
5. **Given** 16 minutes passed between two consecutive rows, **When** the tab opens, **Then** a thin
   "16 min quiet" marker sits between them.
6. **Given** a withdrawn item, **When** the tab opens, **Then** one thin line says who withdrew a
   finding and when, and no text of the finding appears anywhere.

---

### User Story 2 - Open one item and read its whole story (Priority: P1)

A responder clicks a row. It opens in place and shows the full statement, its facts (kind, class,
stated confidence, derived level, tool-error taint) and one ordered list of everything that
happened to it: proposed, votes with reasons, agent evidence (marked as not counted), verifications,
accepted with the rule that was met in plain words, challenges, removal votes, removal, restore, and
which agents received it and when.

**Why this priority**: The expanded row replaces three separate places the record lives today (the
card, the positions list and the nested history) and removes a third disclosure level.

**Independent Test**: Open one accepted item and one removed item; the complete record is visible
with no further disclosure, and each vote appears exactly once.

**Acceptance Scenarios**:

1. **Given** an accepted finding, **When** its row is opened, **Then** the story shows "proposed",
   "posting counts as <person>'s vote" where it applies, each human vote with its time and reason,
   and "Accepted into context" with the entry reason as a sentence (for example "1 person other than
   the author confirmed it").
2. **Given** agent evidence on an item, **When** the row is opened, **Then** each evidence step is
   visibly marked "not counted" and differs in shape from a human vote.
3. **Given** two rows opened, **When** a third is opened, **Then** the first two stay open.
4. **Given** "Expand all", **When** pressed, **Then** every item row opens; pressed again, all close.

---

### User Story 3 - Vote on what needs me, from the top of the tab (Priority: P1)

A responder whose vote can decide a waiting item sees it at the top in a "Needs your vote" strip
with its proposer and what is still needed, and votes there in one click, or jumps to its row.

**Why this priority**: Oldest-first puts the newest waiting items at the bottom; the strip keeps
anything the viewer must act on in the first screen.

**Independent Test**: With one waiting item that needs the viewer and one that does not, the strip
lists exactly the first; voting there records the vote and shows its effect.

**Acceptance Scenarios**:

1. **Given** a waiting finding by pickjonathan's agent, viewed by jhonny, **When** the tab opens,
   **Then** the strip shows it with "Needs 1 person other than pickjonathan" and Relevant / Not
   relevant buttons.
2. **Given** jhonny votes Relevant in the strip, **When** the vote is recorded, **Then** the button
   reads as pressed and one sentence says what the vote did.
3. **Given** the server refuses a vote, **When** it answers, **Then** its message appears next to
   the buttons and nothing reads as pressed.
4. **Given** the viewer's own claim (or their agent's), **When** it is shown, **Then** it is not in
   the strip and its vote buttons are disabled with the existing explanation.

---

### User Story 4 - Challenge, remove, restore and admit with the rules intact (Priority: P2)

A responder who thinks an accepted item is wrong chooses "Challenge…", types a required reason and
either starts a removal vote or (for a finding) marks it invalid at once. While a removal vote is
open, others can vote to remove it (reason required) or keep it. A removed item can be restored with
a required reason. An admin, when the organization allows it, can admit a waiting finding with a
required reason. The author can withdraw their own waiting finding.

**Why this priority**: Every governance action must survive the redesign; it is P2 only because it
is used less often than reading and voting.

**Independent Test**: Exercise each action from its row; each is disabled until its required reason
is typed and sends the same request as today.

**Acceptance Scenarios**:

1. **Given** an accepted item with no open challenge, **When** its row is opened, **Then** the only
   governance control is "Challenge…" (plus Copy link); no reason field is visible.
2. **Given** "Challenge…" is chosen, **When** no reason is typed, **Then** "Start a removal vote"
   and "Mark invalid now" are disabled; with a reason, each sends today's request.
3. **Given** an accepted item with an open removal vote, **When** its row is opened, **Then** it says
   the item is being challenged, by whom and why, and offers "Keep" and "Vote to remove" (reason
   required).
4. **Given** a removed item, **When** "Restore…" is chosen, **Then** a required reason field and a
   Restore button appear.
5. **Given** a viewer without permission to vote, **When** any row is opened, **Then** every control
   is disabled and its tooltip says why.

---

### User Story 5 - Know who is up to date, and propose, without losing the timeline (Priority: P2)

Above the ledger, one line summarizes the counts, a small pill says how many agents are up to date
and opens the roster, and "+ Propose" opens a composer. The timeline starts in the first screen.

**Why this priority**: The roster and propose form are needed but secondary; today they take half
the page.

**Independent Test**: With two members, one current and one behind, the pill reads "1 of 2 agents
up to date" and opens a list naming each member, their agent, channel and last sync.

**Acceptance Scenarios**:

1. **Given** the tab opens, **When** nothing is clicked, **Then** the summary line, the pill, the
   propose control, any notices, the needs-your-vote strip and the first ledger rows are visible
   without scrolling on a 1280×800 viewport.
2. **Given** "+ Propose" is pressed, **When** a statement is typed, **Then** class and optional
   confidence are offered and "Propose to shared context" sends today's request.
3. **Given** a member with no agent bound, **When** the roster is open, **Then** it says so.

---

### User Story 6 - One name everywhere: "shared context" (Priority: P2)

Every human-facing word for the governed context reads "shared context": the Context tab, chat's
staged-claim rows and review links, the war-room header's attention text, the canvas, the one
user-visible server refusal, and the docs site.

**Why this priority**: The operator chose the rename; mixed names would undo the clarity the
redesign is for.

**Independent Test**: Search the shipped web, Edge and docs bundles and the server's user-visible
messages for "main context": none remain.

**Acceptance Scenarios**:

1. **Given** a vote-out without a reason, **When** the server refuses it, **Then** its message says
   "a reason is required to remove an item from the shared context".
2. **Given** the docs site, **When** a reader opens the architecture page for this concept, **Then**
   it is titled "Shared context", and the old address still reaches it.

---

### User Story 7 - Move around by keyboard and arrive from chat (Priority: P3)

J and K move between rows, Enter opens or closes the focused row, E expands or collapses all. The
chat's "review" link on a staged claim opens the Context tab scrolled to that item, with its row
open.

**Why this priority**: Speed for frequent users and continuity from chat; the tab is usable
without either.

**Independent Test**: From chat, press "review" on a staged claim: the tab shows that item's row,
open and in view.

**Acceptance Scenarios**:

1. **Given** focus in the ledger, **When** J is pressed, **Then** focus moves to the next item row.
2. **Given** typing in any text field, **When** J, K or E is pressed, **Then** the character is typed
   and no shortcut fires.

### Edge Cases

- **Empty room**: the ledger says nothing has been proposed to the shared context yet, and says how
  to propose.
- **Gate off or report-only**: a one-sentence notice explains that items are not being held; while
  the gate is on (the normal state) nothing is shown about it.
- **Autonomous mode on**: the existing banner stays visible to everyone; items accepted by agents
  alone say so in their story.
- **Pin of a still-staged claim**: the pin line never shows the claim's text (today's gating holds).
- **Tool-error taint**: visible on the collapsed row as a tag, and the story says it cannot be
  accepted while that stands.
- **Rejected proposal**: one row with state word "Not accepted". (An expired finding carries no
  signal in the room's view today and reads as Waiting until it disappears; recorded, not solved.)
- **Finding marked invalid after it was accepted**: it returns to Waiting; its row's outcome reads
  "returned HH:MM" and its story shows it was accepted and then marked invalid.
- **Restored item**: one row marked In context; its story shows the removal and the restore.
- **An item proposed before the incident's first stage divider**: sits above that divider.
- **Proposal (majority vote)**: the rule reads "N of M people in the room agreed"; voters are shown
  like finding votes; the row carries a "proposal" chip.
- **Fifty or more items**: scrolling and opening a row stay smooth.
- **Narrow width (Edge panel, phone)**: the vote trail wraps under the statement; the statement may
  take two lines; nothing scrolls sideways.
- **Viewer unknown to the host** (no viewer id): nothing reads as "you"; the needs-your-vote strip is
  not shown; votes still work.
- **Challenge that the room keeps**: a challenge is never formally closed by Keep votes; the row keeps
  showing it with its counts until a removal or a restore. After a restore, only challenges raised
  since the restore count as open.
- **Data refresh while a row is open or a reason is being typed**: the row stays open and the typed
  text is kept.
- **Clock times**: shown in UTC with the relative time in a tooltip; the header marks times as UTC
  once.

## Requirements *(mandatory)*

### Functional Requirements

**Ledger and rows**

- **FR-001**: The Context tab MUST show one row per context item (finding or proposal), ordered
  oldest first by proposal time; an item that entered, was removed, was restored, was rejected or
  was withdrawn still has exactly one row.
- **FR-002**: A collapsed item row MUST show: the proposal clock time; a state shape paired with a
  state word (In context, Waiting, Needs your vote, Removed, Not accepted); the statement on one line
  (two at narrow widths) with the full text available on hover; a "proposal" chip for proposals; and
  a vote trail reading left to right: the proposer, then each person who voted (a mark for, a mark
  against), then the outcome ("accepted HH:MM", "removed HH:MM", "you" when the viewer's vote is
  needed, or a tool-error tag).
- **FR-003**: People and agents MUST be drawn and named the way the war-room chat already draws
  them: a person as round initials in their participant colour; Beacon as a square mark; any other
  agent as a square in its owner's colour, named "<owner>'s <agent>" (for example "pickjonathan's
  Codex"). An agent is never named "<person> (agent)" or "<agent> (agent) via <person>".
- **FR-004**: "Incident declared" and each stage change MUST render as a divider line carrying the
  stage name and clock time; pinned chat rows and withdrawals MUST render as one thin line each; a
  gap of 10 minutes or more between consecutive rows MUST render as "N min quiet".
- **FR-005**: A withdrawn item MUST show no statement text; a pin whose target is a claim not yet
  admitted MUST NOT show the claim's text (existing gating).
- **FR-006**: State MUST never be carried by colour alone: every state has a distinct shape and a
  word.
- **FR-007**: Times MUST be shown as clock times in UTC with relative time in a tooltip; the tab
  MUST say once that times are UTC.

**Expanded row**

- **FR-008**: Clicking anywhere on an item row MUST open it in place; several rows MAY be open at
  once; opening one MUST NOT close another; waiting rows that need the viewer's vote MUST start open;
  an "Expand all" control MUST open or close every item row.
- **FR-009**: An open row MUST show the full statement, then facts as small labels (finding or
  proposal, claim class, stated confidence labelled "stated", derived level labelled "level",
  tool-error taint, subject when present), then the item's story.
- **FR-010**: The story MUST be one ordered list of timed steps, each naming its actor: proposed;
  "posting counts as <person>'s vote" where it applies; each human vote for or against with its reason
  and channel; each agent evidence entry (stance, confidence, artifacts examined, reason) visibly
  marked "not counted"; each verification and its outcome; "Accepted into context" with the entry
  reason as a sentence (bar met, majority with counts, admitted by an admin with their reason, accepted
  by agents in autonomous mode, entered while the gate was off or report-only, entered before the gate
  existed); each challenge (flag) with its reason; each removal vote, once; "Removed from context" with
  the rule or reason; "Marked invalid" when a finding was returned to waiting; "Restored" with who and
  why; and one folded step naming which person's agent (by its label) received the item, through
  which channel, and when. For a waiting item the last step MUST say what
  is still needed.
- **FR-011**: Each vote MUST appear exactly once in the open row; the separate positions list and the
  nested "Positions, evidence and history" disclosure MUST be removed. No part of the open row may
  itself expand further (two disclosure levels in total).
- **FR-012**: Rules MUST be written as sentences ("Accepted once 1 person other than the author
  confirms", "Needs 1 person other than pickjonathan", "2 of 2 people in the room agreed"); the
  engine's wording MAY appear in a tooltip.

**Actions**

- **FR-013**: A waiting finding MUST offer Relevant and Not relevant; a waiting proposal MUST offer
  Support and Oppose. The pressed state MUST come only from recorded positions; an optional reason
  field MUST appear only after "Add a reason"; a refused vote MUST show the server's message beside
  the buttons; after a vote, one sentence MUST say what it did.
- **FR-014**: On the viewer's own claim (or their agent's), vote controls MUST be disabled with the
  existing explanation, and it MUST NOT appear in the needs-your-vote strip.
- **FR-015**: The author of a waiting finding MUST be able to withdraw it. An org admin MUST see
  "Admit now…" on a waiting finding only when the organization's "Admins may admit items directly"
  setting is on; admitting MUST require a reason.
- **FR-016**: An item in context MUST show "Challenge…" instead of always-visible controls. Choosing
  it MUST reveal a required reason with "Start a removal vote" and, for findings only, "Mark invalid
  now"; each MUST stay disabled until a reason is typed, and each MUST explain in one sentence what it
  does (a removal vote asks the room and leaves the item in context until enough people agree; mark
  invalid removes it at once on the viewer's word). Starting a removal vote MUST record both the
  challenge and the challenger's own vote to remove, because a challenge alone is not counted as a
  vote. On a **finding** the viewer (or their agent) posted, the choice MUST read "Retract it" and
  say that it removes the finding at once, because an author's own challenge of a finding is a
  self-retraction. A proposal's author has no such shortcut (the server never treats it as a
  self-retraction), so an own proposal gets the ordinary "Start a removal vote". A reason MUST be
  checked before sending (non-empty after trimming, at most 500 characters, the server's limits);
  if the challenge is recorded but the vote is refused, the message MUST say exactly that.
- **FR-017**: While an item in context has an open challenge, its open row MUST say who challenged
  it, when and why, and MUST offer "Keep" and "Vote to remove" (reason required) to other people.
- **FR-018**: A removed item MUST offer "Restore…", revealing a required reason and a Restore button
  (people only).
- **FR-019**: Where the host has a shareable web address for the room (the web app), an open row
  MUST offer "Copy link", which copies a link that opens the Context tab on that item. A host
  without one (Landfall Edge) omits the control.
- **FR-020**: Every action MUST send the same request it sends today; when the viewer may not vote,
  every control MUST be disabled with a tooltip saying why; while an action is in flight its
  controls MUST be disabled.

**Around the ledger**

- **FR-021**: Above the ledger the tab MUST show one summary line with the in-context, waiting and
  removed counts; a sync pill ("N of M agents up to date") that opens the roster (each member, live
  presence, each agent with its channel and last sync, current / behind / no agent bound, and the
  note that reading the room in the web app does not count); and a "+ Propose" control.
- **FR-022**: "+ Propose" MUST open a composer with the statement first; claim class and optional
  confidence (0 to 1, validated) MUST be offered once a statement is typed; submitting MUST stage it
  as today and clear the composer. The note that shared context is data and never an instruction
  MUST stay next to the composer.
- **FR-023**: The "since you last looked" notice MUST keep its current behaviour (what entered, was
  removed or started waiting since the viewer's last review; dismissible; opening the tab marks it
  seen) and the tab badge MUST keep its current counts.
- **FR-024**: A "Needs your vote" strip MUST list the waiting findings awaiting the viewer's position
  (the same set the tab badge counts) and the waiting proposals the viewer has not voted on, shown
  only when the host knows who the viewer is, each with its statement, proposer, what is still needed, inline
  vote buttons and a control that scrolls to and opens its row. When the set is empty the strip MUST
  not render.
- **FR-025**: Filter chips All / In context / Waiting / Removed, each with its count, MUST replace the
  colour legend; a filter other than All hides dividers, pins, quiet markers and withdrawals.
- **FR-026**: The gate notice MUST appear only when the gate is off or report-only; the
  autonomous-mode banner MUST keep its behaviour; the admin-only governance settings disclosure MUST
  stay at the bottom of the tab.
- **FR-027**: J and K MUST move focus between item rows, Enter MUST open or close the focused row,
  and E MUST expand or collapse all, except while typing in a text field.
- **FR-028**: Chat's "review" link on a staged claim MUST open the Context tab scrolled to that item
  with its row open (today it only switches tabs), and a copied item link MUST do the same.
- **FR-029**: Loading, error and empty states MUST each render a single clear line; a data refresh
  MUST NOT close an open row or clear text being typed.
- **FR-030**: The same Context tab MUST render in the web app and in Landfall Edge, and MUST work at
  a narrow panel width without horizontal scrolling.

**Rename**

- **FR-031**: Every human-facing occurrence of "main context" in the web app, Landfall Edge, the
  war-room chat and header, and the docs site MUST read "shared context" (capitalised where it starts
  a sentence or title); the tab label stays "Context".
- **FR-032**: The server's user-visible refusal "a reason is required to remove an item from the main
  context" MUST read "... from the shared context"; server log lines and code identifiers are out of
  scope.
- **FR-033**: The docs architecture page for this concept MUST be titled "Shared context", its nav
  and index entries MUST follow, and its existing address MUST keep working.
- **FR-034**: The CLI's own wording is a separate follow-up change in the CLI repository, sequenced
  after this lands; this feature records it and does not edit the CLI.

### Key Entities

- **Context item**: a finding or a proposal the room decides on; has a statement, proposer (person or
  agent acting for a person), proposal time, state (waiting, in context, removed, not accepted,
  withdrawn), a rule for acceptance, votes, agent evidence, verifications, an entry record, zero or
  more removal records, and the agents it reached. Already provided by the room's governance view.
- **Story step**: one timed thing that happened to an item (proposed, vote, evidence, verification,
  accepted, challenged, removal vote, removed, restored, synced, still needed), with its actor, time,
  reason and whether it counts toward the rule. Derived for display; not stored.
- **Timeline line**: a non-item line in the ledger: incident declared, stage change, pin, withdrawal,
  quiet gap.
- **Member sync state**: per member, live presence, bound agents, each agent's channel and last sync,
  and whether it is current.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For any item, a person can say who proposed it, who accepted it and when, with zero
  clicks (read from the collapsed row), verified on a room with at least five items.
- **SC-002**: An item's full record is reachable in one click; no part of the tab needs a second
  nested disclosure (today: two).
- **SC-003**: Each item appears in exactly one row, whatever its history (today: one card per
  transition).
- **SC-004**: At 1280×800, the first ledger row and any needs-your-vote strip are visible without
  scrolling (today the roster and propose cards take roughly half the tab).
- **SC-005**: Every behaviour listed in the review artifact's inventory ("What the redesign must
  keep") is present, each covered by at least one automated check.
- **SC-006**: Zero occurrences of "main context" remain in human-facing web, Edge, docs and server
  refusal text.
- **SC-007**: Opening a row in a room with 50 items responds within one frame of perceived delay on
  a typical laptop.
- **SC-008**: A person new to the room, shown the tab for 30 seconds, can correctly name which items
  every agent is currently told (checked with the operator on the deployed room).

## Assumptions

- The room's governance view already carries every field the ledger needs (items with positions,
  signals, verifications, entry and removal trails, pulls; transitions; roster; status), verified in
  the review. No route, event or database change: beyond the one refusal message, the only server
  side change is that the pure vetting projection now carries a restore's stated reason, which the
  events already held (senior review finding 5).
- Whether an in-context item has an open challenge, who raised it, and each person's current vote on
  it come from the vetting view the room already loads (its items carry flags, per-voter votes and
  history; the web client's type simply did not declare the last two).
- "Start a removal vote" is the existing flag action with a reason; "Vote to remove" and "Keep" are
  the existing concur and dissent votes; "Mark invalid now" is the existing demote override.
- Voting semantics, admission rules, the admission gate, autonomous mode and the seen marker are
  unchanged.
- The labels "Relevant / Not relevant" and "Support / Oppose" are kept as they are today.
- Oldest-first ordering is fixed (operator decision); no ordering toggle is added.
- Agent-facing tool text and CLI output are out of scope for the rename except where they are shown
  to people in the web app; the CLI follow-up is tracked separately.
- Historical `specs/` artifacts keep their original wording.
