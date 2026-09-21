# Feature Specification: Canvas widget menu and info view

**Feature Branch**: `20260921-092354-widget-menu-info-view`
**Created**: 2026-09-21
**Status**: Implemented (PR #2262) <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. -->
**Input**: User description: "Canvas widget menu and info view. Source review: specs/20260921-widget-review/review.md, Proposal B plus improvement item 2. On the war-room canvas, every widget card's resting face is reduced to its title, its body, one status dot, a drag handle that appears on hover or focus, and a single ⋯ menu button. […] Info opens a docked side panel on the right of the canvas showing everything known about the widget from data already recorded. […] One new read endpoint returns the widget's validated build inputs plus the last render provenance. No widget contract changes, no new timeline event types, no agent-facing tool changes, no change to the mutation guard. Must work in light and dark themes, at phone width, and be verified with the Playwright tour screenshots in both themes."

**Source**: `specs/20260921-widget-review/review.md`, Proposal B and improvement item 2 (phase 1 of that review).

## Why

Today a widget card on the war-room canvas carries seven pieces of chrome in its head (drag handle, title,
window chip, pinned chip, source glyph, freshness badge with an "updated Ns ago" clock, refresh button) plus
whatever actions the canvas injects (expand, pin), a "previous versions" disclosure and a provenance line under
the body. Every card competes with its own data for attention, and yet none of that chrome answers the
question a responder actually asks of a card: *what exactly is this looking at, and how much should I trust
it?* The source, operation, the signed query parameters, the module hash, the fetch time, the plugin calls and
their partial flags are all recorded on the incident timeline the moment a widget is built, and none of it is
visible anywhere in the product. A responder who wants to know which log group a chart reads has to open the
timeline and find the right event by hand.

This feature makes the card face quiet and puts everything the platform already knows about a widget one click
away, behind a single menu, in a panel that does not cover the canvas.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A quiet card face with one menu (Priority: P1)

A responder looking at the canvas sees each widget as its title, its data, and one small status dot. Hovering
or focusing a card reveals its drag handle. One ⋯ button at the right end of the head opens a menu that holds
every action that used to be a separate button. The status dot's colour says live / snapshot / stale /
building / failed / flagged, and hovering it (or focusing it) shows the word and the freshness detail that the
old badge used to print inline.

**Why this priority**: it is the visual foundation every other story builds on, and it is the change a
responder notices first. It can ship on its own: every existing action remains reachable through the menu.

**Independent Test**: open a war room with agent-built and edge-contributed widgets; confirm each card head
shows only title, dot and ⋯; open the menu with mouse and with keyboard; confirm every prior action (refresh,
expand, pin/unpin) still works from the menu; confirm the previous-versions disclosure and provenance line are
no longer on the card face.

**Acceptance Scenarios**:

1. **Given** a rendered widget card, **When** it is at rest, **Then** its head shows exactly the title, one
   status dot and the ⋯ button, and nothing else is visible below the body except a remediation footer where
   one applies today.
2. **Given** a rendered widget card, **When** the pointer hovers it or any element inside it has keyboard
   focus, **Then** the drag handle becomes visible at the left of the head; when neither, it is hidden but
   still reachable by keyboard.
3. **Given** the ⋯ button, **When** it is clicked, or activated with Enter, Space or the down arrow, **Then**
   a menu opens with focus on its first item; arrow keys move between items, Enter or Space activates, Escape
   closes and returns focus to the ⋯ button, and clicking outside closes it.
4. **Given** the status dot, **When** hovered or focused, **Then** a tooltip shows the state word and the
   freshness detail (for example "live · updated 12s ago", "stale · last good · <error>", "snapshot · 14:02",
   "flagged wrong and quarantined").
5. **Given** a widget with a window label, a source, a pinned state, previous versions or a provenance line
   today, **When** the card is at rest, **Then** none of those are shown on the face, and each is available in
   the info view.
6. **Given** a card in the wall, **When** the menu is open, **Then** drag does not start from the menu, and
   the open menu does not change the card's size or the wall's layout.

---

### User Story 2 - The info view (Priority: P1)

From the menu, "Info" opens a panel docked to the right of the canvas that shows everything the platform
knows about that widget. The wall narrows to make room; the panel never covers a card. On a narrow screen the
same content opens as an overlay instead. The panel is organised into sections: what it shows, the resource,
the query, freshness and trust, the data, previous versions, and build details. Every value comes from what
was recorded when the widget was built and last refreshed; nothing is invented.

**Why this priority**: this is the question the review found nobody could answer in the product. It is
independently valuable even if the menu shipped with only this one item.

**Independent Test**: open Info on an agent-built widget and check each section against the widget's
timeline events and the last data response; open Info on an edge-contributed widget and confirm the sections
that do not apply (query, build) are omitted rather than shown empty; resize the window below 900px and confirm
the overlay fallback; switch themes.

**Acceptance Scenarios**:

1. **Given** an agent-built, query-backed widget, **When** Info is opened, **Then** the panel shows: title,
   type and the catalogue's one-line purpose for that type, the agent's rationale; the resource and the source
   it was read from; the query (source, operation, connection or account when present, the signed parameters
   formatted for reading, the window, the group-by, the resolved step) with a "Copy as JSON" control; the
   fetch time, how old the shown data is, whether the window is sliding or fixed, whether the widget is
   quarantined, the timeline entries it depends on as links that scroll the timeline to that entry, and who
   created it; the data as a flat table with a "Download CSV" control; and build details (module identity, its
   hash, where it executed, the last plugin calls each with a partial flag).
2. **Given** an edge-contributed widget (posted by a person's own agent), **When** Info is opened, **Then**
   the panel shows what it shows, the contributor's attribution, the capture time, the data table, and the
   previous versions; the query and build sections are absent.
3. **Given** the info panel is open for widget A, **When** Info is chosen on widget B, **Then** the panel
   switches to B without closing and reopening.
4. **Given** the info panel is open, **When** the widget's data refreshes, **Then** the panel's freshness
   and data sections update without the panel closing or losing scroll position.
5. **Given** the info panel is open, **When** the canvas area is narrower than 960px (a phone, or a
   desktop with the chat panel open at its default width), **Then** the same content is shown in a
   centred overlay that closes on Escape or on its close control; collapsing the chat so the canvas
   widens docks it without closing.
6. **Given** the info panel is open and the wall is visible beside it, **When** any card is at the wall's
   right edge, **Then** it is fully visible; the panel pushes the wall rather than covering it.
7. **Given** a widget whose build details cannot be fetched (network error, or an older widget with no
   recorded build inputs), **When** Info is opened, **Then** the sections that depend on those details show a
   short explanatory line and every other section still renders.
8. **Given** the panel's "Download CSV" control, **When** activated on a chart, table, log, timeline, stat or
   map widget, **Then** a CSV is produced whose rows correspond one-to-one with the flat table shown.

---

### User Story 3 - Refresh one widget (Priority: P2)

"Refresh" in a widget's menu re-queries only that widget. Other cards are not dimmed, not re-fetched, and
the canvas-wide "updated Ns ago" line is not reset by it.

**Why this priority**: the review found the per-card refresh button re-queries the whole canvas, which is
surprising and wasteful on a large canvas. It is small, and needed anyway once time windows become per-widget
in the next phase.

**Independent Test**: on a canvas with at least three query-backed widgets, choose Refresh on one; confirm
only that card dims and only one widget's data is requested; confirm the canvas-level refresh still refreshes
all.

**Acceptance Scenarios**:

1. **Given** three query-backed widgets, **When** Refresh is chosen on one, **Then** only that widget's data
   is requested and only that card shows the in-flight state.
2. **Given** a widget without a query (an edge contribution, a code finding, the status widget), **When** its
   menu opens, **Then** Refresh is not offered.
3. **Given** a single-widget refresh fails, **When** the response arrives, **Then** that card shows the
   stale state with the error and keeps its last good data, exactly as a failed canvas refresh does today.

---

### User Story 4 - Link, ask, hide (Priority: P3)

The menu also offers three conveniences. "Copy link" puts a link on the clipboard that opens the war room
and scrolls to and briefly highlights that card. "Ask Beacon about this widget" places a reference to the
widget in the chat composer so the responder can type their question after it; nothing is sent. "Hide"
removes the card from this viewer's wall; a "hidden (n)" control in the canvas toolbar lists hidden widgets
and restores any of them. Hiding is private to the viewer and the browser, exactly like layout and the time
window today: no one else's canvas changes, nothing is written to the incident record, and agents cannot hide
or unhide anything.

**Why this priority**: each is a small addition once the menu exists, and each closes a real gap (no way to
point a colleague at a card, no way to ask about a card, no way to declutter a busy canvas). They are last
because the canvas is fully usable without them.

**Independent Test**: copy a link, open it in a fresh tab, confirm the scroll and highlight; choose Ask,
confirm the composer holds the reference and the cursor sits after it with nothing sent; hide two widgets,
reload, confirm they stay hidden for this viewer and not for another user; restore one from the toolbar.

**Acceptance Scenarios**:

1. **Given** a widget, **When** Copy link is chosen, **Then** the clipboard holds a link that, when opened,
   loads the war room's canvas, scrolls to that card and highlights it briefly; if the widget no longer exists
   the canvas loads normally and a short notice says the widget was not found.
2. **Given** a widget, **When** Ask Beacon is chosen, **Then** the chat composer gains focus with a
   reference naming the widget (its title, unambiguously tied to its identity) followed by a space, and no
   message is sent.
3. **Given** a widget, **When** Hide is chosen, **Then** the card leaves this viewer's wall immediately, the
   toolbar shows "hidden (1)", and reloading the page keeps it hidden for this viewer only.
4. **Given** hidden widgets, **When** the "hidden (n)" control is opened, **Then** it lists each hidden
   widget by title with a Show control that restores it in its previous position, and a "Show all".
5. **Given** a hidden widget that is later superseded or removed from the timeline, **When** the canvas is
   projected, **Then** the stale hidden entry is dropped and the count reflects only widgets that exist.
6. **Given** the investigation status card or the remediation card, **When** its menu opens, **Then**
   Hide is not offered.

---

### Edge Cases

- A widget whose menu is open is superseded by a new version (edge widgets) or refreshed: the menu closes
  and the card updates; no stale action fires against the old version.
- Two info requests race (Info on A, then quickly on B): the panel shows B, never a mix.
- The status dot for "no data in this window" (a rendered widget with an empty payload) is shown as the
  snapshot colour with the tooltip "no data in this window"; the body keeps its existing hint.
- A widget with more than 5,000 rows of flattened data: the panel's data table shows the first 500 rows with
  a count, and CSV download still contains every row.
- Signed parameters that contain a secret-looking value: they are shown exactly as recorded, because the
  build already refuses secrets in parameters and the record is the audit source; the panel adds no
  redaction of its own and no new exposure (the same values are already readable on the timeline).
- The expand overlay is open and the viewer chooses Info from the expanded card's menu: the overlay closes
  and the panel opens.
- Keyboard-only use: every menu item, the panel's controls and its close are reachable and operable without
  a pointer; focus returns to the ⋯ button when the menu or panel closes.
- The chat composer is not on screen (narrow layout with the chat collapsed): Ask Beacon opens the chat and
  then places the reference.

## Requirements *(mandatory)*

### Functional Requirements

**Card face**

- **FR-001**: A widget card at rest MUST show only its title, its body, one status dot and one ⋯ menu button
  in the head; a remediation footer where one applies today is unchanged.
- **FR-002**: The drag handle MUST be hidden at rest and visible while the card is hovered or contains focus;
  it MUST remain keyboard-reachable and keyboard-operable at all times.
- **FR-003**: The status dot MUST convey exactly one of: live, snapshot, stale, building, failed, flagged, and
  no data; colour alone MUST NOT be the only carrier: a tooltip and an accessible name carry the word and the
  freshness detail the previous badge printed.
- **FR-004**: The window chip, the source glyph, the pinned chip, the refresh button, the previous-versions
  disclosure and the provenance line MUST NOT appear on the card face.

**Menu**

- **FR-005**: The ⋯ button MUST open an accessible menu: it is announced as a menu, opens with pointer, Enter,
  Space or down arrow, moves focus with arrow keys, activates with Enter or Space, closes on Escape, on outside
  click and after activation, and returns focus to the ⋯ button on close.
- **FR-006**: The menu MUST offer, in this order, only the items that apply to the widget: Info; Refresh
  (query-backed widgets only); Expand; Pin to canvas or Unpin (edge widgets that can be pinned or unpinned
  today); Copy link; Ask Beacon about this widget; Hide (not on protected widgets).
- **FR-007**: Opening the menu MUST NOT start a drag, change the card's size, or reflow the wall.

**Info view**

- **FR-008**: Info MUST open a panel docked to the right of the canvas whenever the canvas area itself
  (not the viewport: the chat panel shares the width) is at least 960px wide, leaving the wall at least
  580px; the wall MUST narrow so no card is covered. When the canvas area is narrower, the same content
  MUST open as a centred overlay; the mode follows the canvas width live (collapsing or resizing the chat
  can switch it) without losing which widget is shown.
- **FR-009**: The panel MUST show these sections when the underlying data exists, and omit a section entirely
  when it does not apply to the widget: What it shows; Resource; Query; Freshness and trust; Data; Versions;
  Build.
- **FR-010**: "What it shows" MUST include the title, the type, the catalogue's purpose line for that type, and
  the agent's rationale when one was recorded.
- **FR-011**: "Query" MUST include the source, operation, connection and account when recorded, the signed
  parameters formatted for reading, the window, the group-by and the resolved step, and a Copy-as-JSON control
  that copies the query as recorded.
- **FR-012**: "Freshness and trust" MUST include the fetch or capture time, the age of the shown data, whether
  the window is sliding or fixed, the quarantine state, the timeline entries the widget depends on (only
  the status and remediation widgets record any) as links that scroll the chat to that entry, or as
  plain text with a "quarantined" note when the entry is no longer in the feed, and the creator (the investigating agent, or the edge contributor's
  attribution as shown elsewhere in the product, never a raw identifier).
- **FR-013**: "Data" MUST show the widget's current payload as a flat table appropriate to its type (series as
  time and value columns, rows as-is, log lines and timeline events as rows, map points as rows, a stat as one
  row) and offer a CSV download of the same rows.
- **FR-014**: "Versions" MUST show the previous versions that the card face showed until now, newest first,
  each with its contributor and a rendering of that version.
- **FR-015**: "Build" MUST show the module identity and hash, where the widget executed, and the last plugin
  calls with their fetch time and partial flag.
- **FR-016**: The panel MUST switch between widgets without closing, MUST update its freshness and data
  sections when the widget refreshes without losing scroll position, and MUST close on Escape or its close
  control, returning focus to the widget's ⋯ button.
- **FR-017**: The build inputs and last render provenance for a widget MUST be readable through one new
  read-only request, available to anyone who can read the incident; it MUST return what was recorded and
  MUST NOT trigger a build, a refresh or a query.
- **FR-018**: When build details cannot be read, the panel MUST render every other section and show a short
  line in the affected sections explaining that the details are unavailable.

**Refresh one widget**

- **FR-019**: Refresh from a widget's menu MUST request data for that widget only; other cards MUST NOT enter
  the in-flight state or be re-fetched, and the canvas-level status line MUST NOT be reset by it.
- **FR-020**: A failed single-widget refresh MUST behave exactly as a failed canvas refresh does for that
  widget today: stale state, error shown, last good data kept.

**Link, ask, hide**

- **FR-021**: Copy link MUST place on the clipboard a link that opens the war room's canvas, scrolls to the
  widget and highlights it briefly, reusing the existing highlight; a link to a widget that no longer exists
  MUST load the canvas normally with a short notice.
- **FR-022**: Ask Beacon MUST focus the chat composer and insert a reference that names the widget and is
  unambiguously tied to its identity, followed by a space, without sending; if the chat is collapsed it MUST
  be opened first.
- **FR-023**: Hide MUST remove the widget from this viewer's wall only, persist in this browser alongside the
  existing per-viewer layout state, write nothing to the incident record, and never be available to agents or
  edge contributions (the existing mutation guard is unchanged and its test still passes).
- **FR-024**: The canvas toolbar MUST show a "hidden (n)" control whenever n > 0 that lists hidden widgets by
  title and restores any one or all; hidden entries for widgets that no longer exist MUST be pruned.
- **FR-025**: The investigation status widget and the remediation widget (identified by their fixed
  ids; nothing marks a widget "protected" on the wall any more) MUST NOT offer Hide.

**Non-functional**

- **FR-026**: Every new surface MUST render correctly in light and dark themes and at 400px width, using the
  existing design tokens; no colour may be defined only for one theme.
- **FR-027**: No widget data contract, timeline event type, agent-facing tool, or edge-contribution shape
  changes; the existing catalogue, drift and mutation-guard tests continue to pass unchanged.
- **FR-028**: The feature MUST be verified by the Playwright tour in both themes with new screenshots of a
  card at rest, an open menu, the docked info panel, the overlay fallback, and the hidden control.

### Key Entities

- **Widget detail**: the read-only record of one widget's build inputs (type, title, rationale, the signed
  query: source, operation, resource, parameters, connection, account, window, group-by) and its last render
  (fetch time, resolved window and step, module identity and hash, executor, plugin calls with partial flags).
  Assembled from events and the last data response already recorded; not a new stored thing.
- **Hidden widget set**: per viewer, per incident, per canvas scope; a list of widget identities the viewer
  chose to hide. Lives beside the existing per-viewer layout; never leaves the browser.
- **Widget reference** (for Ask Beacon): a short human-readable token naming a widget by title and identity,
  understood by the composer as plain text.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A card at rest carries three head elements (title, dot, menu) instead of the current seven or
  more; measured on the tour screenshots.
- **SC-002**: A responder can answer "which source, operation and resource is this widget reading, with what
  parameters, over what window" from the canvas in one click and under 10 seconds, without opening the
  timeline.
- **SC-003**: Every action available on a card before this feature remains reachable from the menu, by mouse
  and by keyboard, with no loss of function (verified by the existing and new UI tests).
- **SC-004**: Refreshing one widget on a 20-widget canvas requests one widget's data, not twenty.
- **SC-005**: Hiding, linking and asking write zero events to the incident record (verified against the
  timeline before and after).
- **SC-006**: All existing catalogue, drift, docs-snapshot and mutation-guard tests pass with no changes to
  their fixtures.

## Assumptions

- The catalogue's per-type purpose line, the agent's rationale, the signed query, the render provenance and
  the plugin calls are all already recorded and readable server-side, as documented in the source review; this
  feature projects them, it does not create new records.
- The overlay used for the narrow fallback and for Expand is the design system's existing modal; the docked
  panel is the design system's first side panel and is built to be reused by later features.
- Widget references in chat are plain text the agent can read; teaching the agent to resolve them is a later
  concern, out of scope here.
- Per-viewer state (hidden set) follows the existing pattern for layout and time window: browser storage,
  keyed by organisation, incident and canvas scope.
- The docked/overlay decision measures the canvas area, not the viewport: with the chat open at its
  default width a 1280px screen leaves about 700px of canvas, too little to dock a 380px panel beside
  cards (verified in design review), so on such a screen Info opens as an overlay until the chat is
  collapsed.
- Copy link relies on the existing highlight-and-scroll path used when chat announces a new widget; the link
  carries the widget identity in the address so it survives reload.
- The Expand action is unchanged in behaviour and only moves into the menu.
