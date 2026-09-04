# Feature Specification: Suggest-Only Remediation and a Quiet Widget Indicator

**Feature Branch**: `20260903-223324-suggest-only-remediation-quiet-widgets`
**Created**: 2026-09-03
**Status**: Draft
**Input**: User description: "Suggest-only remediation and a quiet widget indicator in the war room chat. (1) Landfall never approves or executes a remediation: remove the "Remediation proposed · needs human approval" chat bubbles with Approve / Not yet / Run now (dry-run) buttons, the approve and execute endpoints and the simulated adapter execution, and the remediation.approved/executed/failed system lines. Agents (Beacon, edge agents via propose_action, workflow action steps) may still SUGGEST a remediation; a suggestion renders as one system line in chat pointing at the Remediation canvas widget, which becomes the only place suggestions are read, and "mark applied externally" moves there as the ledger's only terminal state. (2) Widget creation must not be per-widget chat items: stop rendering agent.widget.requested ("building …") and agent.widget.executed ("✦ Added logView → w-status") as chat rows and replace them with a single coalesced, non-event indicator line ("Beacon is building 2 widgets…" → "3 widgets added to the canvas · show") that flashes the newest card on click. Keep event types in contracts so old timelines parse; postmortem ledger and Context tab keep the record with "suggested"/"applied externally" wording; amend the constitution's approval-gate wording to suggest-only; docs pages and Beacon default instructions reworded; landfall-cli approve command removal is a separate follow-up PR in that repo."

## Current State and Motivation

Landfall's product stance is incident context and diagnosis. It exists so every responder, and
every responder's agent, works from one shared picture of the incident. It is not a runbook
executor, and the operator has confirmed (2026-09-03) that it will not become one: Landfall may
**suggest** a remediation, and a human applies it wherever they normally apply changes, but nothing
in Landfall approves or runs it.

The war room chat does not reflect that stance today, and it is noticeably denser than it should be.
Two kinds of messages are responsible:

1. **Remediation approval bubbles.** When the investigating agent, an edge agent, or a workflow
   action step proposes a remediation, the room receives a large bubble headed "Remediation proposed
   · needs human approval" with Approve, Not yet, Run now (dry-run) and Mark applied externally
   controls, plus a dry-run preview line. Approving produces a further "Remediation approved" line,
   running it produces an "executed (simulated)" or "failed" line, and every proposal typically
   arrives twice (once as the agent's raw proposal, once as the promoted approvable item). A single
   investigation therefore adds four to eight remediation rows, all of which advertise an
   approve-and-execute lane the product does not offer. The execution behind them is a simulation
   in every environment.

2. **Per-widget build bubbles.** Every canvas widget the agent builds adds two chat rows: a
   "building <widget>…" narration when it starts and a "✦ Added <type> → <widget>" chip when it
   lands. A normal investigation builds six to ten widgets, so the human conversation and the
   findings are interleaved with a dozen rows of build narration that carry no incident information
   (the canvas already shows the widgets and counts them).

Both message families also exist because earlier features (007 remediation executor, 024 canvas
narration, 027 dual-track remediation, 102 analytics on approvals) each added their own row to the
feed. This feature removes the approve-and-execute lane from the product and turns widget creation
into a single, quiet indicator, so the chat is the conversation and the findings again.

The dual-track **Remediation canvas widget** (fast fix and durable fix, with blast radius and undo
notes) stays and becomes the one place a remediation suggestion is read. The post-incident record
and the Context tab keep the full history, reworded from "proposed / approved / executed" to
"suggested / applied externally".

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Remediation is a suggestion, never an action (Priority: P1)

An incident lead reading the war room sees the agent's remediation advice as a short suggestion
line that points them to the Remediation widget on the canvas. There is no Approve button, no Run
button and no dry-run preview anywhere in the room. When the lead applies the fix outside Landfall,
they can record that on the Remediation widget, and that record appears in the timeline and the
post-incident record.

**Why this priority**: it is the product-defining change. Every approve or run control in the room
is a false promise about what Landfall does, and the operator has ruled that it must not exist.

**Independent Test**: open a war room where the agent has concluded with a remediation suggestion.
The chat shows exactly one suggestion line per distinct suggestion, the Remediation widget shows the
suggestion with a "mark applied externally" control, and no approve or run control can be found in
the room, in the widget, or on any incident page. Recording "applied externally" adds one timeline
entry and updates the post-incident ledger.

**Acceptance Scenarios**:

1. **Given** an investigation in which the agent proposes a fast fix and a durable fix, **When** a
   member opens the room, **Then** the chat shows one system line per suggestion ("Beacon suggests:
   <summary> · see Remediation widget") and no approve, not-yet, run or dry-run control.
2. **Given** a suggestion line in chat, **When** the member activates it, **Then** the canvas
   scrolls to and highlights the Remediation widget.
3. **Given** the Remediation widget shows a track suggestion (fast fix or durable fix), **When** a
   member records it as applied externally, **Then** the widget shows "applied externally by
   <member>", the timeline gains one entry saying so, and the post-incident record's remediation
   ledger lists that suggestion as applied externally. (An edge agent's suggestion marked applied
   externally shows on the widget and the timeline; the ledger lists track suggestions only.)
4. **Given** an edge agent or a workflow action step proposes a remediation, **When** the
   proposal arrives, **Then** it renders exactly like an agent suggestion (one line, no controls).
5. **Given** a room whose timeline was recorded before this feature and contains approved and
   executed entries, **When** it is opened, **Then** it renders without error; the historical
   approved and executed entries do not appear as chat rows, and the post-incident record shows them
   under their historical status.
6. **Given** any client (web app, command-line tool, edge companion, automation) that attempts to
   approve or run a remediation, **When** the request reaches Landfall, **Then** it is refused with a
   clear "Landfall suggests remediations but does not approve or run them" message and nothing is
   recorded on the timeline.
7. **Given** the read-only incident lens that lists what is waiting on a human decision, **When** a
   remediation suggestion exists, **Then** it is described as a suggestion to apply externally, not
   as a decision awaiting approval.

---

### User Story 2 - Widget creation is one quiet indicator (Priority: P1)

A member following the chat while the agent works sees a single short line telling them that
widgets are being built, and then that widgets were added to the canvas. The line updates in place
as work progresses and never becomes multiple messages. Activating it shows the newest widget.

**Why this priority**: it is the larger share of the chat density the operator complained about,
and it needs no product decision beyond the one already made.

**Independent Test**: run an investigation that builds several widgets and read the chat. Exactly
one indicator line exists for widget building at any time; no per-widget "building" or "Added"
rows appear; the indicator's count matches the number of widgets on the canvas; activating it
highlights the most recently added widget.

**Acceptance Scenarios**:

1. **Given** the agent has started building three widgets and none has finished, **When** a member
   reads the chat, **Then** one line reads "Beacon is building 3 widgets…" and no per-widget rows
   exist.
2. **Given** two of the three widgets have landed, **When** the chat updates, **Then** the same
   line now reads "2 widgets added to the canvas · building 1 more…" (or equivalent single-line
   wording) and still no per-widget rows exist.
3. **Given** all widgets have landed, **When** the chat updates, **Then** the line reads "3 widgets
   added to the canvas · show" and activating "show" scrolls to and highlights the newest widget.
4. **Given** the agent builds more widgets later in the same investigation (a re-prompt, a reshape
   of the canvas), **When** the new builds land, **Then** the count on the same indicator increases;
   a second indicator is not created.
5. **Given** the member is already looking at the canvas, **When** widgets land, **Then** the canvas
   flash on the new card remains as today, so the indicator is not the only cue.
6. **Given** a sub-investigation tab that filters the chat to one member, **When** widgets are
   built for that sub-investigation, **Then** the indicator reflects only those widgets.
7. **Given** a room recorded before this feature, **When** it is opened, **Then** its historical
   widget build entries are folded into the same single indicator rather than shown as rows.

---

### User Story 3 - The record and the documentation say "suggest" (Priority: P2)

Everything that describes or records remediation, from the post-incident record to the docs site to
the agent's own default instructions to the project constitution, uses suggest-only language. A new
reader never encounters "approve", "dry-run" or "run now" as things Landfall does.

**Why this priority**: it prevents the removed lane from coming back through a spec, a routine, or
a docs page that still describes it, but it does not change what a responder sees in the room.

**Independent Test**: search the product surfaces (post-incident record, Context tab, docs site
pages, agent default instructions shown in Settings → Beacon, the constitution) for approve, dry-run
and run-now language about remediation; none remains except in historical per-feature records.

**Acceptance Scenarios**:

1. **Given** a post-incident record for an incident with two suggestions, one applied externally,
   **When** it is read, **Then** the remediation ledger lists both as suggestions, one marked applied
   externally, with no "approved" or "executed" state offered for new incidents.
2. **Given** the Settings → Beacon page, **When** the default instructions are read, **Then** they
   tell the agent to suggest remediations and never to expect approval or execution.
3. **Given** the docs site's getting-started and agent pages, **When** they are read, **Then** they
   describe suggestions and applying externally, and no page describes approving or running a
   remediation from Landfall.
4. **Given** the project constitution, **When** its human-in-the-loop principle is read, **Then** it
   says agents suggest and humans apply outside Landfall, and it no longer describes an approval
   gate with a dry-run preview before execution.

---

### Edge Cases

- A suggestion the agent marks as having insufficient evidence ("no action") stays informational:
  one line saying the agent has nothing evidence-backed to suggest, and no entry on the Remediation
  widget's applied-externally control.
- The same suggestion re-issued with a new version (the agent revised it) updates the existing
  suggestion in the widget and adds one new chat line; it does not create a second widget entry.
- A member records "applied externally" twice, or two members record it at once: the second attempt
  is accepted as a no-op and the ledger shows one applied-externally record with the first actor.
- A suggestion is recorded as applied externally after the incident is resolved or archived: refused
  with a clear message, as any other write to a closed room.
- The guided first-run demo used to archive itself after a simulated execution. It must still reach
  its end without an execution step (see Assumptions).
- Widgets that fail to build: the indicator counts only widgets that landed and reports failures in
  the same line ("2 widgets added · 1 failed") rather than as separate rows.
- A room with zero widgets and no builds in progress shows no indicator at all.
- The read-only external lens (the claude.ai connector) and the edge companion's brief both derive
  "what is waiting on a human" from proposals; they must describe suggestions to apply externally
  rather than decisions to approve, and must not offer an approve verb.

## Requirements *(mandatory)*

### Functional Requirements

**Remediation is suggest-only**

- **FR-001**: The war room chat MUST render each distinct remediation suggestion (from the
  investigating agent, an edge agent, or a workflow action step) as exactly one short system line
  that names the suggestion and links to the Remediation canvas widget. It MUST NOT render approve,
  not-yet, run, or dry-run controls or a dry-run preview anywhere in the room.
- **FR-002**: The Remediation canvas widget MUST be the single place a suggestion is read in full
  (summary, blast radius, undo note, fast fix versus durable fix) and MUST carry the "mark applied
  externally" control for each suggestion that is still open.
- **FR-003**: Recording a suggestion as applied externally MUST add one timeline entry naming the
  member and the suggestion, MUST update the widget and the post-incident ledger, and MUST be
  idempotent (a repeat is accepted and changes nothing).
- **FR-004**: Landfall MUST NOT offer any way to approve or run a remediation. Requests to do so
  from any client MUST be refused with a message stating that Landfall suggests remediations but
  does not approve or run them, and MUST NOT write to the timeline.
- **FR-005**: The product MUST no longer produce "remediation approved", "remediation executed" or
  "remediation failed" records for new incidents. Historical records of those kinds MUST still be
  readable: rooms and post-incident records recorded before this feature open without error and
  show those entries with their historical status.
- **FR-006**: The post-incident record's remediation ledger MUST use the states "suggested" and
  "applied externally" for new incidents, and MUST list every suggestion exactly once regardless of
  how many times it was revised.
- **FR-007**: The incident timeline and the post-incident record MUST keep the full remediation
  history (suggested, revised, applied externally) so the record stays complete; only the chat feed
  changes. (The Context tab shows governance items only and is not a remediation surface.)
- **FR-008**: Every read surface that summarises "what is waiting on a human" (the incident brief
  given to agents, the edge companion's brief, the read-only external lens) MUST describe an open
  suggestion as something to apply externally and MUST NOT describe it as awaiting approval.
- **FR-009**: The investigating agent's default instructions MUST tell it to suggest remediations
  and MUST NOT tell it to expect approval or execution. The organisation-level custom guidance
  surface is unchanged.
- **FR-010**: Analytics MUST stop counting approvals and executions; a new "remediation applied
  externally" signal MAY replace them.
- **FR-011**: The guided first-run demo MUST still reach its natural end and archive itself without
  relying on an execution step.

**Widget creation is one indicator**

- **FR-012**: The chat feed MUST NOT render per-widget "building" or "added" rows.
- **FR-013**: The chat MUST show at most one widget-build indicator line per feed (and per
  sub-investigation view), placed at the bottom of the conversation, that states how many widgets
  are being built, how many have been added, and how many failed, and updates in place.
- **FR-014**: Activating the indicator MUST scroll to and highlight the most recently added widget
  on the canvas. The existing on-canvas highlight when a widget lands MUST remain.
- **FR-015**: The indicator's counts MUST agree with the canvas (number of widgets present equals
  the "added" count for that view) throughout an investigation, including builds triggered later by
  a re-prompt or reshape.
- **FR-016**: The indicator MUST show nothing when no widget has been built and none is in
  progress.
- **FR-017**: Historical rooms MUST fold their existing widget build entries into the same single
  indicator.

**Documentation and governing text**

- **FR-018**: The docs site pages that describe remediation (getting started, the coding-agent
  page, the index) MUST describe suggestions and applying externally, and MUST NOT describe
  approving or running a remediation from Landfall.
- **FR-019**: The project constitution's human-in-the-loop principle MUST be amended to say that
  agents suggest and humans apply outside Landfall, replacing the approval-gate-with-dry-run wording,
  with a version bump and rationale recorded per its amendment rule.
- **FR-020**: The command-line tool's approve command and its narration of approval and execution
  MUST be removed in a follow-up change in that tool's own repository, sequenced after this feature
  reaches the development environment (see Assumptions).

### Key Entities

- **Remediation suggestion**: advice from an agent or workflow about a change a human could apply
  outside Landfall. Has a summary, a track (fast stabilisation or durable mitigation), blast radius,
  undo note, evidence, a version, and one of two states: suggested or applied externally.
- **Applied-externally record**: a member's statement that they applied a suggestion outside
  Landfall. Names the member, the suggestion and the time; at most one per suggestion.
- **Widget-build indicator**: a derived, non-recorded view of the widget build events in a feed:
  counts of building, added and failed widgets, and the identity of the newest added widget.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In a standard investigation that builds eight widgets and produces two remediation
  suggestions, the chat feed contains at most three non-conversation rows for those activities (one
  indicator, two suggestion lines), down from roughly twenty today.
- **SC-002**: Zero approve, run, or dry-run controls are reachable in the web app, and every attempt
  to approve or run through any client is refused; verified by an end-to-end walkthrough and by
  automated tests for each entry point.
- **SC-003**: 100% of rooms and post-incident records created before this feature open without
  error after it ships.
- **SC-004**: The widget indicator's "added" count equals the canvas widget count for every
  recorded timeline used as a fixture (including one with repeatedly refreshed status widgets) and
  at the end of the local investigation harness walkthrough.
- **SC-005**: A text search of the docs site, the agent's default instructions and the constitution
  finds no remaining description of approving or running a remediation from Landfall.

## Assumptions

- The two-track Remediation canvas widget stays as it is (fast fix and durable fix with blast radius
  and undo), gaining only the applied-externally control and the state label.
- "Mark applied externally" already exists as a timeline record and a chat control; this feature
  moves it to the widget and makes it the only terminal state. Its existing per-proposal semantics
  (one record per suggestion, first actor wins) are kept.
- Historical event kinds for approved, executed and failed remain understood by every reader so old
  timelines keep parsing; they are simply no longer produced.
- The guided first-run demo will archive itself when its suggestion is marked applied externally, or
  when the demo incident is resolved, whichever the plan finds simpler; either satisfies FR-011.
- Workflow action steps keep proposing remediations as system-authored suggestions; the workflow
  configuration screen's wording changes from "propose for approval" to "suggest".
- The edge companion and its guardrail-decision recording continue to log a human's decision on a
  proposal as a governance record; that record is about relevance, not about running anything, and
  is out of scope here.
- The command-line tool is a separate public repository written in Go; its approve command removal
  is a second change in that repository after this one lands, per the established two-change rhythm
  for tool-touching features.
- The organisation's custom Beacon guidance, the incident triggering pipeline and the Context tab's
  governance rules are untouched.
