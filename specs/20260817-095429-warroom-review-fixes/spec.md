# Feature Specification: War-Room UX Repair Pass (Landfall 51 review)

**Feature Branch**: `20260817-095429-warroom-review-fixes`
**Created**: 2026-08-17
**Status**: Draft
**Input**: The Landfall 51 incident review (Claude Code session `82fbc086`, review artifact `0297d279`): a live investigation on incident `01a00bb9-bc82-7330-8bf0-beab498e69c1` was technically successful, but the war room that displayed it was hard to read, misattributed work to raw ids, offered no way to end the incident, lost a teammate's sub-investigation the moment they disconnected, and let its own remediation record go stale after the fix was applied. Fifteen defects were catalogued (eight reported by the operator, seven found while reproducing them). This feature repairs them in six independently shippable slices.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The room tells the truth (Priority: P1)

An incident responder reads the war room and can trust every label on it: a widget names the person or agent that built it, a Markdown report renders as readable text, "live" means live, an auto-generated reply is marked as auto-generated, and a run of eighty identical query lines does not bury the conversation.

**Why this priority**: These are the cheapest changes with the biggest effect on whether the room can be read at all during an incident. Landfall 51's chat was one full screen of "denied · logs" repeated seventy-seven times, its widgets were signed by a UUID, and its Markdown report rendered "â€"" in a serif fallback font.

**Independent Test**: Open Landfall 51 (or any incident with an edge-agent sub-investigation, a Markdown artifact, and a diagnosis run that queried more than five times). Every card footer shows a name; the Markdown card shows an em dash, not mojibake; the "Agent activity" card is not labelled live once the run has ended; consecutive query rows in the chat are one collapsible line; the auto-reply carries an "auto-reply" mark; and the finding count on the status widget equals the number of findings on the Status page.

**Acceptance Scenarios**:

1. **Given** an edge agent posted a widget, **When** a member views it, **Then** the provenance line reads "shared by {display name} · {agent label}" and contains no UUID.
2. **Given** a Markdown artifact whose text contains non-ASCII characters (an em dash, "é", an emoji), **When** it is rendered inline, **Then** the characters display correctly and the body uses the app's reading typeface, not the browser default.
3. **Given** the diagnosis run has concluded or given up, **When** the canvas renders the "Agent activity" card, **Then** the card is labelled "ended" (or equivalent), never "live".
4. **Given** the diagnosis agent's status widget shows "Findings so far", **When** edge findings exist, **Then** the count includes them and matches the Status page's findings tile.
5. **Given** the diagnosis agent emitted 77 consecutive denied queries, **When** the chat renders, **Then** they appear as one row reading "77 queries · 77 denied" that expands on click to the individual rows, each naming the source and operation that was denied.
6. **Given** a chat reply the system generated from a fixed template, **When** it renders, **Then** it is visibly marked as an auto-reply that involved no model, and does not present as the Diagnosis Agent's own words.
7. **Given** the same contribution is shown in chat, on the Status page, on a widget card and on an artifact card, **When** a member compares them, **Then** the attribution text is identical in form ("{name} · {agent label}", with "(guest)" where applicable).

---

### User Story 2 - A human can end the incident (Priority: P1)

A responder who has confirmed the fix marks the incident resolved from the war room; the elapsed clock stops, the status pill changes, the "live" marker goes away, and participants are notified. If it turns out to be premature, they reopen it.

**Why this priority**: Today no control anywhere in the product emits the resolution, so every incident stays "open" forever with a ticking clock, even though the platform already understands resolution (it freezes the clock and emails a notice when the event arrives). Landfall 51 has been "open" for more than fourteen hours after its fix.

**Independent Test**: On an open incident, click Resolve in the header, confirm; the status pill reads "resolved", the clock stops at the moment of resolution, the Status page shows the same, and a Reopen control appears. Click Reopen; the incident is open again and the clock resumes.

**Acceptance Scenarios**:

1. **Given** an open incident, **When** a member chooses Resolve and confirms (optionally adding a one-line note), **Then** the incident's status becomes "resolved", the elapsed counter freezes at that moment, and the header no longer shows the LIVE marker.
2. **Given** a resolved incident, **When** a member chooses Reopen, **Then** the status returns to "open" and the counter resumes from the original detection time.
3. **Given** two members act at once, **When** the second action arrives after the state changed, **Then** it is rejected with a clear message and the view refreshes to the current state.
4. **Given** an agent connected through the edge bridge or the manager connector, **When** it enumerates its tools, **Then** no tool can change incident status (Principle V).
5. **Given** an incident that is archived (a finished guided demo), **When** the header renders, **Then** Resolve is not offered.

---

### User Story 3 - Sub-investigations outlive the session that produced them (Priority: P2)

A member opens a teammate's sub-investigation, dashboard and trail, whether or not that teammate is still connected; can share a link that opens directly on it; and can pin one of its widgets onto the shared canvas so the whole room sees it.

**Why this priority**: The dashboard an investigator publishes is durable in the timeline, but the only door to it is a presence chip that disappears when they disconnect. In Landfall 51 the room shows "0 ACTIVE", no chip, and six published widgets that nobody can reach, while chat lines still say "click their tile to view".

**Independent Test**: With an incident whose edge investigator has disconnected, the crew strip still shows that investigator (marked away or left); clicking opens their sub-investigation; the URL now contains the selection and reloading it lands on the same view; "Pin to shared canvas" on one of their widgets makes it appear on the main canvas for every viewer, and "Unpin" removes it.

**Acceptance Scenarios**:

1. **Given** an investigator who published widgets and then disconnected, **When** a member opens the room, **Then** a chip for that investigator is present, marked "left" (or "away" if merely silent), and opens their sub-investigation.
2. **Given** a member is viewing a sub-investigation, **When** they copy the page URL and open it elsewhere, **Then** the same sub-investigation is shown.
3. **Given** a sub-investigation widget, **When** a member chooses "Pin to shared canvas", **Then** the widget appears on the shared canvas for every viewer with its original attribution, and the sub-investigation view marks it as pinned.
4. **Given** a pinned widget, **When** a member chooses "Unpin", **Then** it leaves the shared canvas but stays on the sub-investigation.
5. **Given** three concurrent sessions of one person, **When** the crew strip renders, **Then** they render as distinct chips (unchanged from feature 115) and any of them opens the merged sub-investigation.

---

### User Story 4 - The wall is something you can work with (Priority: P2)

A member can read a long report or a dense table full-screen, open it in its own tab, make a card taller, and drag cards into an order that suits the investigation. The arrangement is theirs and survives a reload.

**Why this priority**: Reports uploaded by agents are the primary written output of an investigation, and today they are read through a 560px window with no way out. Ordering and sizing are cosmetic by comparison, which is why this story is P2 rather than P1.

**Independent Test**: On a canvas with an HTML artifact, a Markdown artifact and a chart, each card offers Expand and Open in new tab; Expand shows the content at full viewport height; a drag handle reorders cards; a resize handle changes a card's height; reload the page and the arrangement is preserved for this viewer only.

**Acceptance Scenarios**:

1. **Given** an artifact card, **When** a member chooses Expand, **Then** the artifact fills a full-height overlay with the same safety properties as the inline view, and Escape or a close control returns to the wall.
2. **Given** an artifact or widget card, **When** a member chooses Open in new tab, **Then** the content opens in a new browser tab.
3. **Given** the shared canvas, **When** a member drags a card to a new position, **Then** the order changes for that member and persists across reload; other members are unaffected.
4. **Given** a card, **When** a member drags its resize handle, **Then** its height (and, on wide screens, its width) changes and persists for that member.
5. **Given** a new widget arrives while a custom arrangement exists, **When** the wall re-renders, **Then** existing positions are kept and the new card is appended.
6. **Given** a member on a keyboard, **When** they focus a card's move handle, **Then** they can reorder with arrow keys.

---

### User Story 5 - The room's record stays true after the fix (Priority: P3)

When a fix is applied outside the room's own approve-and-run path, a member records that on the proposal so it stops reading "awaiting approval"; an investigator's refreshed widget replaces its earlier version instead of duplicating it; and a note is a note, not a finding.

**Why this priority**: After Landfall 51's monitor was fixed by hand, the room still says "awaiting human approval" and its table widget still says "not applied"; the finding count is inflated by notes. This is about the room being an honest record after the incident, which matters for postmortems more than for the live response.

**Independent Test**: On a proposal bubble, "Mark applied externally" with a note closes the proposal and adds a system line naming who recorded it; posting a second widget with the same title from the same investigator supersedes the first (which remains reachable as a prior version); a note-kind contribution renders as a note and is excluded from finding counts.

**Acceptance Scenarios**:

1. **Given** an open edge or agent proposal, **When** a member chooses "Mark applied externally" and adds an optional note, **Then** a system line "applied externally by {name}: {note}" appears, the proposal bubble shows "applied externally", and it no longer counts as awaiting approval.
2. **Given** an investigator posts a widget titled X and later another widget titled X, **When** the sub-investigation renders, **Then** one card titled X shows the latest data and offers access to the earlier version.
3. **Given** an edge contribution carrying a note kind, **When** it renders in chat and on the Status page, **Then** it is labelled "note", and the findings counters exclude it.
4. **Given** the CLI still labels notes as findings (older CLI), **When** the room renders, **Then** behaviour is unchanged from today (no false note labels).

---

### User Story 6 - A question in the room gets connected to its answer (Priority: P3)

A member who asks a question in the chat sees at once that the immediate reply was automatic, and, when an investigator later answers them by name, sees that answer linked from their question.

**Why this priority**: In Landfall 51 the operator's "what is the issue?" received a template reply within seconds and the real answer nine minutes later as an unrelated "finding". This slice makes that relationship visible; it deliberately does not change how replies are generated.

**Independent Test**: Ask a question in an open incident; the automatic reply renders as a compact auto-reply line under the question; when an edge investigator posts a finding or note that begins by @-mentioning the asker's display name, the question gains an "answered by {name}" link that scrolls to it.

**Acceptance Scenarios**:

1. **Given** a human chat message and its template auto-reply, **When** the chat renders, **Then** the auto-reply appears as a compact line attached to the question, marked as automatic.
2. **Given** a later contribution whose text begins with "@{asker display name}", **When** the chat renders, **Then** the question shows "answered by {name} · {time}" and activating it scrolls to that contribution.
3. **Given** no such contribution exists, **When** the chat renders, **Then** nothing beyond the auto-reply mark is shown.

---

### Edge Cases

- A widget event that carries no display name (pre-feature-024 history): the attribution falls back to the agent label, then a neutral role word ("Investigator"), never the id.
- Markdown containing raw HTML: it stays inside the same locked-down frame the HTML artifacts already use; nothing is rendered outside it.
- Resolve while the diagnosis agent is mid-run: allowed; the run's cancellation is not this feature's concern, but the incident reads resolved and the room stops presenting itself as live.
- Reopen after a postmortem draft was read: allowed; the draft simply reflects the new events.
- Pin request for a widget that was later superseded: the pin follows the widget's identity (actor + title), so the pinned card shows the latest version.
- A viewer's saved layout references cards that no longer exist: they are ignored; new cards append.
- Two "Mark applied externally" records for the same proposal: the second is a repeat, shown once.
- An @-mention of a name shared by two members: the link is offered on any question from either; ambiguity is accepted rather than guessed at.
- Sub-investigation URL for an investigator who never existed on this incident: the room opens on the shared canvas with a short notice.

## Requirements *(mandatory)*

### Functional Requirements

**Story 1, honesty**

- **FR-001**: Every place a widget, artifact, chat row, trail line or Status-page row names a participant MUST use one shared attribution presentation: display name, then agent label, then a "(guest)" tag when applicable; a raw actor id MUST never be shown (feature 024 guardrail).
- **FR-002**: Inline Markdown artifacts MUST decode as UTF-8 and render with a base reading stylesheet, inside the same sandboxed frame used for HTML artifacts.
- **FR-003**: The "Agent activity" card MUST label itself from the investigation state (live only while a run is in progress).
- **FR-004**: The investigation status widget's finding count MUST include edge findings, and MUST equal the Status page's findings count for the same timeline.
- **FR-005**: Consecutive query rows in the chat MUST collapse into one row stating the count and the number denied, expandable to the individual rows; denied rows MUST show the source and operation attempted.
- **FR-006**: A system reply that was produced from a template MUST be visibly marked as an auto-reply that involved no model.

**Story 2, resolve and reopen**

- **FR-007**: A member MUST be able to resolve an open incident from the war-room header and from the Status page, with an optional one-line note, after a confirmation step.
- **FR-008**: A member MUST be able to reopen a resolved incident.
- **FR-009**: Resolution and reopening MUST be recorded as ordinary status-change events on the incident timeline, using the status vocabulary the platform already recognises for ended incidents, so the elapsed clock, the LIVE marker, the status pill and the existing resolved-notice email all follow without further change.
- **FR-010**: No agent-facing tool (edge bridge, manager connector) MAY change incident status.
- **FR-011**: A status change that conflicts with a concurrent change MUST be refused with an explanatory message and the view MUST refresh.

**Story 3, durable sub-investigations**

- **FR-012**: The crew strip MUST list every investigator who has contributed edge activity to the incident, derived from the timeline, with a state of present, away or left; live presence refines the state but never removes an investigator.
- **FR-013**: The selected sub-investigation MUST be reflected in the page URL and restored from it.
- **FR-014**: A member MUST be able to pin a sub-investigation widget to the shared canvas and unpin it; pinning is recorded as an additive timeline event referencing the widget, and pinned widgets render on the shared canvas for every viewer with their original attribution.

**Story 4, wall interaction**

- **FR-015**: Every artifact and widget card MUST offer Expand (full-height overlay, same safety properties as inline) and Open in new tab.
- **FR-016**: A member MUST be able to reorder cards by dragging (and by keyboard) and to resize a card; the arrangement is per viewer, persisted locally, and MUST NOT be shared with other members or written to the incident.
- **FR-017**: New cards MUST append without disturbing an existing arrangement; stale layout entries MUST be ignored.

**Story 5, record integrity**

- **FR-018**: A member MUST be able to mark an open proposal as applied externally, with an optional note; this is recorded as an additive timeline event referencing the proposal, rendered as a system line, and the proposal no longer counts as awaiting approval.
- **FR-019**: Edge widgets sharing actor and title MUST be presented as one card showing the latest version, with earlier versions reachable.
- **FR-020**: An edge contribution carrying a note kind MUST render as a note and be excluded from finding counts; contributions without a kind keep today's behaviour.

**Story 6, question to answer**

- **FR-021**: Template auto-replies MUST render as a compact automatic line attached to the question they answer.
- **FR-022**: A later contribution that begins by @-mentioning the asker's display name MUST be linked from the question as "answered by {name}".

**Cross-cutting**

- **FR-023**: No new database tables or migrations; every durable change is a timeline event.
- **FR-024**: Existing timelines (including Landfall 51's) MUST render correctly with no backfill.

### Key Entities

- **Attribution**: how a participant is named everywhere: display name, agent label, kind. Derived from event payloads; never an id.
- **Investigator roster entry**: one person (possibly several sessions) who has contributed edge activity; state present / away / left; derived from the timeline and refined by live presence.
- **Widget pin**: a timeline event stating that a sub-investigation widget (identified by its originating event) is shown on the shared canvas; a later unpin event reverses it.
- **External application record**: a timeline event stating that a proposal (identified by its originating event) was applied outside the room, by whom, with an optional note.
- **Viewer layout**: a per-browser, per-incident arrangement of cards (order and size); never shared.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: On Landfall 51 as it exists today, zero UUIDs are visible anywhere in the war room, the Status page, or the sub-investigation view.
- **SC-002**: On Landfall 51 the chat feed shows at most 3 rows for the diagnosis agent's 79 queries (down from 79), and the whole conversation fits in under 4 screens at 1440x815.
- **SC-003**: A member can resolve an incident in 2 clicks from the header, and the clock stops within one refresh interval (5 s).
- **SC-004**: With every edge session disconnected, 100% of published sub-investigation widgets remain reachable from the room within 2 clicks.
- **SC-005**: A Markdown report renders every non-ASCII character in a 10 KB sample correctly (0 mojibake).
- **SC-006**: A member can read a full-page HTML report without scrolling inside a card (Expand fills the viewport).
- **SC-007**: After "Mark applied externally", zero proposals on the incident read as awaiting approval when none is.
- **SC-008**: All existing unit and integration suites for `apps/web`, `apps/core-api`, and touched libraries pass unchanged except where a test asserted the defective behaviour (each such change recorded in tasks).

## Assumptions

- Resolution statuses: "resolved" for resolve and "open" for reopen, matching the vocabulary the platform already treats as ended / active.
- Pinning and external-application records are additive event types on the existing append endpoint; the server needs no new validation beyond what any appended event gets today.
- Layout persistence is local to the browser (per viewer, per incident); a shared layout is a possible later feature and out of scope.
- Drag/resize uses an adopted, widely used library rather than a hand-rolled implementation (buy over build); the choice is recorded in the plan.
- The CLI's `note` tool currently stores notes as findings; this feature makes the room honour a note kind when present and records the CLI change as a cross-repo follow-up for `landfalls-ai/landfall-cli`.
- The template auto-reply mechanism (feature 026) is unchanged; only its presentation and linking change.

## Out of Scope

- Model-backed chat replies.
- Any MCP tool that changes incident status.
- Changes under `external/landfall-cli`.
- Shared (room-wide) canvas layouts.
- Cancelling a running diagnosis on resolve.
