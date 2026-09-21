# Feature Specification: Brush to zoom and per-widget time windows

**Feature Branch**: `20260921-102919-widget-brush-zoom`
**Created**: 2026-09-21
**Status**: Implemented (PR #2263) <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. -->
**Input**: User description: "Make the widgets clickable, meaning having the ability to zoom down in to a timeframe selected by marking a time on the widget." Phase 2 of `specs/20260921-widget-review/review.md` (Proposal A, plus improvement items 3, 4 and 8: legend toggle, cross-widget hover, deep links with a range).

**Source**: the widget review; phase 1 (`specs/20260921-092354-widget-menu-info-view/`, PR #2262) shipped the card menu and info view this feature builds on.

## Why

A responder finds a spike on a chart and wants to look closer: the minutes around it, at finer
resolution, on this chart and then on every other chart. Today the only way to change time is the
canvas toolbar, which changes every widget at once and offers six presets or a typed range. There is
no way to select a range on the chart itself, no way to narrow one widget while the others keep the
incident window, and no way to hand a colleague a link that opens the same widget at the same range.
The chart already maps pointer position to time for its tooltip; this feature turns that into a
selection.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Drag on a chart to zoom that widget (Priority: P1)

A responder drags across a chart (or a timeline) to mark a span. When they release, that widget
re-queries for exactly that span at a finer resolution. The card's head shows the chosen range and a
"back" control. Other widgets are unchanged. Escape, the back control, or "Zoom out" in the menu
restore the canvas window for that widget. A tiny drag (a click, or a jitter) is not a zoom: the
hover tooltip keeps working as before.

**Why this priority**: it is the request itself. It is complete on its own: one widget, one range,
one way back.

**Independent Test**: on a chart, drag from 14:02 to 14:19; the card re-queries once with that range
(one request naming one widget), its axis now spans those 17 minutes with more points, its head shows
`14:02–14:19` and a back control; the neighbouring cards did not re-query; back restores the canvas
window.

**Acceptance Scenarios**:

1. **Given** a chart with a time axis, **When** the pointer is pressed at one time and released at
   another at least 6px and at least 30 seconds apart, **Then** a translucent selection is drawn
   between them while dragging, and on release the widget's window becomes that span.
2. **Given** a selection under 6px or under 30 seconds, **When** released, **Then** nothing changes
   and the crosshair tooltip behaves as before.
3. **Given** a zoomed widget, **When** its data is requested, **Then** the request carries that
   widget's own window and the step follows the existing rule for the narrower span (more points, not
   the same points stretched); other widgets in the same request keep the canvas window.
4. **Given** a zoomed widget, **When** the head is read, **Then** it shows the range (start–end clock
   times, with the date when it is not today) and a back control; the status dot says
   `zoomed · 14:02 → 14:19 · updated Ns ago`.
5. **Given** a zoomed widget, **When** Escape is pressed while the card has focus, or the back
   control is activated, or "Zoom out" is chosen in the menu, **Then** the widget returns to the
   canvas window and re-queries.
6. **Given** a zoomed widget and a change of the canvas window in the toolbar, **When** the change
   applies, **Then** the zoomed widget keeps its own range (the override wins until it is cleared).
7. **Given** a timeline widget, **When** the responder drags across its event rows, **Then** the
   same selection applies (its events carry times).
8. **Given** the zoomed range would be longer than the platform's window cap or reach into the
   future, **When** released, **Then** it is clamped by the same rules the toolbar applies and the
   head shows the clamped range.

---

### User Story 2 - Apply the range to the whole canvas (Priority: P1)

Having found the interesting minutes on one widget, the responder applies that range to every widget
with one action. The canvas toolbar shows the range as a custom window; every widget re-queries for
it; the widget that started it is no longer marked as zoomed (its range is now the canvas's).

**Why this priority**: it is the common SRE gesture the review named: find the spike, then look at
everything else inside it. Small once US1 exists.

**Independent Test**: zoom a chart, choose "Apply this range to canvas"; the toolbar's window
becomes the custom range, all query-backed cards re-query in one batched request, and the origin card
loses its zoomed chip.

**Acceptance Scenarios**:

1. **Given** a zoomed widget, **When** "Apply this range to canvas" is chosen from its menu or the
   head control, **Then** the canvas window becomes that range, the widget's override is cleared, and
   every query-backed widget re-queries for it in one request.
2. **Given** the canvas window was applied from a widget, **When** the toolbar is read, **Then** it
   shows the range as a custom window and the existing preset control still works to leave it.

---

### User Story 3 - Legend toggles and cross-widget hover (Priority: P2)

Clicking a series in a chart's legend hides or shows that series (shift-click shows only that one;
clicking again restores all). Hovering a time on one chart draws the crosshair at the same time on
every other time-axis chart on the canvas, so a responder can read several charts at one instant.
Both are per viewer and per session; nothing is stored or sent.

**Why this priority**: both are cheap once the chart has pointer state, and both are the most-asked
comparison gestures. They are independent of the zoom.

**Independent Test**: with a two-series chart, click one legend entry: its line disappears and the
entry reads as off; shift-click the other: only it remains; click again: all return. Hover a chart at
14:10: the other charts show a crosshair at 14:10 with their own values in a tooltip.

**Acceptance Scenarios**:

1. **Given** a chart with two or more series, **When** a legend entry is clicked, **Then** that
   series is hidden, the entry is shown as off, and the y-axis rescales to the visible series.
2. **Given** a hidden series, **When** its legend entry is clicked again, **Then** it returns.
3. **Given** a chart, **When** a legend entry is shift-clicked, **Then** only that series is visible;
   a further plain click on it restores all.
4. **Given** two time-axis charts, **When** the pointer hovers a time on one, **Then** the other
   shows its crosshair and tooltip at the nearest point to that time; when the pointer leaves, both
   clear.
5. **Given** a chart whose window does not include the hovered time, **When** the shared hover
   updates, **Then** that chart shows nothing.

---

### User Story 4 - Links carry the range (Priority: P3)

Copy link on a zoomed widget produces a link that opens the war room, highlights the widget, and
applies the same range to it. A link that names a widget and a range for a widget that no longer
exists behaves as today (a notice, nothing applied).

**Why this priority**: it completes the "look at 14:02–14:19" hand-off the review described; it is
small and rides on phase 1's link.

**Independent Test**: zoom a chart, Copy link, open it in a fresh tab: the card is highlighted and
already zoomed to the same range.

**Acceptance Scenarios**:

1. **Given** a zoomed widget, **When** Copy link is chosen, **Then** the link carries the widget and
   its range.
2. **Given** such a link, **When** opened, **Then** after the events load the widget is highlighted
   and its override is set to the range; the parameters are removed from the address as today.
3. **Given** such a link with a range that fails the window rules, **When** opened, **Then** the
   widget is highlighted without an override and the canvas shows a one-line notice explaining why.

---

### Edge Cases

- A widget with an index axis (no timestamps): no brush, no shared hover. A timeline row whose time
  is a bare index is not part of any selection.
- A data-only widget (shared edge widget, older snapshot): no brush; its chart still shows the
  shared crosshair when its axis contains the hovered time.
- Zooming one widget MUST NOT re-fetch the others: the brush issues one request naming one widget,
  and the next live cycle carries every widget's own window in the one batched request.
- Two quick brushes: the later selection wins; an earlier request that lands afterwards is dropped.
- The toolbar's custom-range inputs show the applied range after "Apply this range to canvas", not
  whatever was typed before.
- The range chip shows local time like the chart's axis; the toolbar label keeps its existing form.
- A widget whose refresh failed while zoomed keeps its last good data for the zoomed range, marked
  stale, exactly as today for the canvas window.
- The zoomed widget is refreshed by the live cycle: it is requested with its own window each cycle;
  the range does not slide.
- The viewer zooms a widget, reloads the page: the override is remembered for that viewer, like the
  layout and the canvas window, and pruned when the widget leaves the canvas.
- Two quick brushes: the second replaces the first; the in-flight request for the first is
  superseded, never merged.
- Keyboard: with the plot focused, Left/Right move the crosshair by one step, Shift+Left/Right extend
  a selection from the crosshair, Enter applies it, Escape clears the selection or, if none, zooms
  out.
- Touch: a one-finger drag brushes; the wall's drag-to-reorder starts only from the handle, so the
  two do not fight.
- The stat tile's sparkline has no timestamps: it is not brushable in this feature.

## Requirements *(mandatory)*

### Functional Requirements

**Brush and zoom**

- **FR-001**: A query-backed (re-queryable) time-axis chart or timeline widget MUST let the viewer
  select a time span by dragging (pointer or one-finger touch), drawing the selection while dragging.
  A data-only widget (a shared edge widget, an older snapshot) has nothing to re-query and MUST NOT
  offer a selection.
- **FR-002**: A selection narrower than 6px or 30 seconds MUST be ignored; the hover tooltip MUST
  keep working during and after such an attempt.
- **FR-003**: On release, the widget's own window MUST become the selection, clamped to the chart's
  own axis and to now (start no earlier than the axis start, end no later than the axis end or now);
  a clamped selection under 30 seconds is ignored. The result always satisfies the canvas window
  rules (maximum span, no future, start before end).
- **FR-004**: A widget with its own window MUST be requested with that window; the step MUST follow
  the existing step rule for that span; other widgets in the same request MUST keep the canvas window.
- **FR-005**: The card head MUST show the range and a back control while an override is active; the
  status dot MUST read `zoomed · <start> → <end>` plus the freshness detail; the range MUST NOT slide.
- **FR-006**: Escape on a focused card, the back control, and "Zoom out" in the menu MUST clear the
  override and re-query for the canvas window.
- **FR-007**: Changing the canvas window MUST NOT clear an active override.
- **FR-008**: Overrides MUST be per viewer, per incident, per canvas scope, remembered in the browser
  beside the existing canvas view state, and pruned when the widget leaves the canvas; nothing is
  written to the incident record.
- **FR-009**: Keyboard use MUST be possible: a focusable plot, arrow keys to move the crosshair,
  Shift+arrows to extend a selection, Enter to apply, Escape to clear or zoom out.

**Apply to canvas**

- **FR-010**: "Apply this range to canvas" (menu item and head control on a zoomed widget) MUST set
  the canvas window to the override's range as a custom window, clear that widget's override, and
  re-query every query-backed widget in one request.

**Legend and hover**

- **FR-011**: Clicking a legend entry MUST toggle that series; shift-click MUST show only that series;
  a plain click on the sole visible series MUST restore all. The y-axis MUST rescale to the visible
  series and every series MUST keep its colour while others are hidden. State is per viewer and per
  session.
- **FR-012**: Hovering a time on one time-axis chart MUST show the crosshair and tooltip at the
  nearest point on every other time-axis chart on the canvas whose window contains that time; leaving
  MUST clear all.

**Links**

- **FR-013**: Copy link on a zoomed widget MUST include the range (in both hosts); opening such a
  link in the web app MUST, after the events load, highlight the widget and set its override, then
  strip the parameters from the address. An invalid range MUST produce a one-line notice and no
  override. (The Edge panel has no address bar and mints links only.)

**Non-functional**

- **FR-014**: No widget data contract, timeline event type, agent-facing tool or mutation-guard
  change. The batched data request gains an optional per-widget window map; the single-widget request
  is unchanged.
- **FR-015**: Light and dark themes, 400px width, reduced-motion respected.
- **FR-016**: Verified by the Playwright walkthrough in both themes with screenshots of a selection
  in progress, a zoomed card, the applied canvas range, a legend toggle and the shared crosshair.

### Key Entities

- **Widget window override**: per viewer, per incident, per scope: a map from widget id to an
  absolute `{from, to}` window. Lives beside the canvas view state.
- **Selection**: transient, per chart: `{fromMs, toMs}` while dragging or built by keyboard.
- **Shared hover**: transient, canvas-wide: the hovered time in ms, or none.
- **Series visibility**: transient, per chart: the set of hidden series labels.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Zooming one widget on a 20-widget canvas issues one request naming one widget; the
  other 19 are not re-fetched.
- **SC-002**: For a source whose operation lets the platform choose the resolution (CloudWatch
  metric statistics, Prometheus range queries, and the catalogued CloudWatch metrics once their fixed
  60-second period follows the span), a zoom from a 3-hour window to a 17-minute span returns at least
  three times as many points per series for that widget; verified in the walkthrough against a stub
  that mirrors the server's step rule, and by a unit test of the server rule itself.
- **SC-003**: Zooming, applying, toggling a legend entry and hovering write zero events to the
  incident record.
- **SC-004**: Every zoom gesture has a keyboard equivalent; the walkthrough performs one zoom by
  keyboard alone.
- **SC-005**: A link copied from a zoomed widget reproduces the same widget and range in a fresh
  session.

## Assumptions

- The window rules (7-day cap, no future, step by span) already exist and are reused unchanged.
- The batched data request is the place to carry per-widget windows; the server already renders each
  widget separately inside it, so a per-widget window is a small extension of the existing resolve
  path.
- Overrides persist for the viewer like the layout and hidden set; a fresh browser sees none.
- Shared hover is in-memory only and never leaves the page.
- Markers and thresholds stay non-interactive in this feature (a later item in the review).
