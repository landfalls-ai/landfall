# Feature Specification: War-Room Canvas Widgets v3

**Feature Branch**: `20260904-130050-canvas-widgets-v3`
**Created**: 2026-09-04
**Status**: Draft
**Input**: User description: "Deep review the war room widgets. The widgets in the web design are much more beautiful, including the world map. Update all the widgets so they have colours, let them query different time frames, make them live, give the agent a much better widget API over MCP including information on the ability of each widget type, add a geo world map with regions, then run a test incident with load-balancer widgets so the new widgets can be reviewed."

The review that motivates this feature is recorded in [review.md](review.md).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A responder reads the canvas at a glance (Priority: P1)

A responder opens a war room whose canvas the investigator agent has already populated. Every card
is colorful and legible in light and dark mode: a stat tile shows its hero number in a status color
with a delta pill against a baseline and a sparkline; a chart has a time axis with real clock ticks,
a gradient area under each series, a legend, a crosshair tooltip listing every series at the hovered
time, and dashed lines for an alert threshold and for a deploy; a table shows status codes as pills
and a share column as bars; a timeline shows each change with a kind badge and highlights the one
correlated with the incident; a log view colors lines by level. Series colors are assigned in a
fixed order that stays stable when series are added or removed, and are validated for color-vision
deficiency and contrast on both surfaces.

**Why this priority**: the canvas is the product's hero surface, and today every card is gray. This
story is the one the operator will judge the feature by first.

**Independent Test**: open an existing war room with rendered widgets (no new data needed) and
compare each card type against the design: colored series, legend, ticks, tooltip, pills, bars,
badges, in both themes.

**Acceptance Scenarios**:

1. **Given** a chart widget with two series, **When** the canvas renders it, **Then** each series has
   a distinct validated color, a legend names both, the x axis shows at least three clock ticks in
   the viewer's local time, and hovering shows a tooltip with both values at the nearest time.
2. **Given** a stat widget whose data carries a delta and a baseline, **When** it renders, **Then**
   the value is shown in the status color the data declares, a pill shows the delta direction and
   magnitude, and a baseline line reads "baseline <value>".
3. **Given** the viewer switches the app to dark mode, **When** the canvas re-renders, **Then** every
   color comes from the dark palette and no series or status color falls below the contrast floor
   defined for the dark surface.
4. **Given** a chart whose data declares a threshold and a marker, **When** it renders, **Then** a
   labeled dashed threshold line and a labeled dashed vertical marker appear at the right positions.

---

### User Story 2 - A responder changes the time window and keeps widgets live (Priority: P1)

A responder wants to zoom the whole canvas to the last 15 minutes, then out to the incident window,
and trust that what they see is current. A single control row above the cards offers the incident
window (from shortly before the incident opened until now), last 15 minutes, 1 hour, 3 hours, 6
hours, 24 hours, and a custom range. Changing it re-queries every widget that is backed by a data
query. A live toggle with an interval (5s, 15s, 30s, 60s, off) keeps those widgets refreshing; each
card shows when it was last updated and whether it is live, a snapshot, or stale, and never claims
"live" for data that is not being refreshed. While a refresh is in flight the previous render stays
visible at reduced opacity. A refresh button re-queries immediately. An agent may give a widget its
own default window (for example "last 5 minutes") which the card shows in its head, and the canvas
control overrides it while selected.

**Why this priority**: an incident is a time-bounded story; a canvas frozen on a three-hour trailing
window, refreshed by a per-widget poll that lies about being live, cannot tell it.

**Independent Test**: on a war room with at least one query-backed widget, switch the window and
observe the x axis and values change; toggle live off and watch the last-updated time stop
advancing; restart the server and confirm the widgets keep rendering.

**Acceptance Scenarios**:

1. **Given** a query-backed chart showing the incident window, **When** the responder selects "last
   15 minutes", **Then** within one refresh the chart's x axis spans exactly the last 15 minutes and
   the card head names that window.
2. **Given** live is on at 15 seconds, **When** 15 seconds pass, **Then** every query-backed widget
   has refreshed once, using at most one request for the whole canvas, and each card's "updated"
   time advanced.
3. **Given** a data-only widget (one shared by an edge agent, the investigation status, a code
   finding), **When** it renders, **Then** its badge says snapshot with the time it was captured and
   it is excluded from the refresh cycle.
4. **Given** the server process restarts, **When** the canvas next refreshes, **Then** every widget
   that rendered before the restart renders again with fresh data and none flips to failed.
5. **Given** a refresh fails for one widget, **When** the canvas updates, **Then** that card shows
   its last good data marked stale with the failure reason, and the other cards refresh normally.
6. **Given** a responder picks a custom range longer than the allowed maximum, **When** they apply
   it, **Then** the control refuses with the maximum stated and the previous window stays in force.

---

### User Story 3 - The investigator agent builds any widget it can already read (Priority: P1)

During an investigation the agent reads a metric from a connected source with a specific query
(for example a load balancer's healthy-host count split by availability zone, or an error rate by
region) and then puts exactly that read on the canvas as a widget, choosing the widget type from a
catalog that tells it what each type is for, what data shape it renders, what options it supports
and shows an example. The widget carries the same source, operation, parameters and connection as
the read plus a window, so any resource the agent discovered can back a widget, not only the demo
keys. A read that returns several series becomes one chart with several labeled series. The agent
can ask for the catalog at any time.

**Why this priority**: today the agent can read data it cannot chart. This is the gap that keeps
the canvas thin on real incidents.

**Independent Test**: run the local investigation harness on the CloudFront scenario and confirm
the canvas contains a load-balancer widget and a per-region chart with named series, both with
data; call the catalog tool and confirm every type is described.

**Acceptance Scenarios**:

1. **Given** the agent read a metric with a specific query and window, **When** it adds a widget
   with the same query, **Then** the widget renders that read's data with real timestamps, and the
   provenance names the source, operation and connection.
2. **Given** a read that returns multiple series (for example one per region), **When** the agent
   adds a chart from it, **Then** each series is labeled with the provider's own label and gets its
   own color and legend entry.
3. **Given** the agent asks which widget types exist, **When** the catalog is returned, **Then**
   every type carries a purpose, a best-for list, the data shape, an example and the options it
   supports, and the set matches exactly the types the canvas can render.
4. **Given** the agent names a source or operation outside the incident's scope, **When** it adds a
   widget, **Then** the request is refused before anything is built, with the reason recorded on
   the timeline.

---

### User Story 4 - A region map shows where the incident is (Priority: P2)

A responder asks "is this all regions or just eu-west?" and the canvas gains a world-map card:
a dotted world with a point per region or point of presence, colored by status, a pulsing ring on
the worst one, a label on the notable ones and a per-region legend under the map. The agent (or an
edge agent sharing its own data) only has to name regions the way its provider does (an AWS region
code, an edge location code, a city or country name) and the map places them.

**Why this priority**: the geography card is the design's signature widget and the operator asked
to see regions on a global map; it depends on Story 3's multi-series reads to be fed automatically.

**Independent Test**: create a widget of the geo type with three regions at different statuses and
confirm the map places, colors, labels and pulses them; run the CloudFront test incident and confirm
the map shows the faulting region in red and the healthy ones in green.

**Acceptance Scenarios**:

1. **Given** geo data naming `eu-west-1` critical, `us-east-1` normal and `ap-southeast-1` normal,
   **When** the card renders, **Then** three points appear at Ireland, Virginia and Singapore in
   the status colors, the critical one pulses and carries its label and value, and the legend row
   lists all three with their values.
2. **Given** a region name the map cannot place, **When** the card renders, **Then** the entry
   appears in the legend row marked "unplaced" and nothing is drawn on the map for it.
3. **Given** the viewer is in dark mode, **When** the map renders, **Then** the land dots and
   labels use the dark palette and remain legible.

---

### User Story 5 - An edge agent shares any widget type over MCP and can ask what exists (Priority: P2)

A responder's own coding agent, connected through the local bridge, shares a widget into its
sub-investigation using any catalog type including the map, passing data only, and can first ask
the bridge which widget types exist and what each expects. A manager's assistant on the hosted
connector can ask the same question read-only.

**Why this priority**: "a better API over MCP" was an explicit ask; the bridge is the surface every
external agent uses.

**Independent Test**: from a bridge session, request the catalog and share a geo widget; confirm it
renders in the sub-investigation and can be pinned to the shared canvas.

**Acceptance Scenarios**:

1. **Given** a bridge session, **When** the agent asks for widget types, **Then** it receives the
   same catalog the investigator agent sees.
2. **Given** a shared widget whose data does not match its type's shape, **When** it is submitted,
   **Then** it is refused with the shape error and nothing is added to the room.
3. **Given** a shared geo widget, **When** it is pinned to the shared canvas, **Then** it renders
   identically to an agent-built geo widget, marked as a snapshot shared by that participant.

---

### User Story 6 - The operator reviews the widgets on a test incident (Priority: P2)

The operator runs the CloudFront 5xx scenario locally. The scenario now reports the error rate per
edge region, so the agent's investigation produces a load-balancer widget, a per-region chart and a
region map without anyone hand-authoring data. The harness confirms all three rendered with data.
A docs page explains each widget type, the time-window control and the live badge states.

**Why this priority**: it is how the feature is accepted; it also keeps the scenario a deterministic
regression for the new types.

**Independent Test**: run the harness on `cloudfront-5xx` and read its canvas checks.

**Acceptance Scenarios**:

1. **Given** the scenario materialized locally, **When** the harness runs, **Then** its ledger shows
   a passing check that a load-balancer widget, a per-region chart and a geo widget each rendered
   with data.
2. **Given** the docs site, **When** a reader opens the widgets page, **Then** every catalog type,
   the window presets and the badge states are documented with a picture of each card.

---

### Edge Cases

- A window whose end is "now" and live is on: the window slides; a fixed custom range does not
  slide and the live toggle refreshes data inside the fixed range only.
- A provider returns more series than the palette holds: the first eight keep their colors, the
  rest fold into a single "other" series, and the legend says how many were folded.
- A provider returns no points inside the chosen window: the card says "no data in this window"
  and offers the incident window with one click, without marking the widget failed.
- A custom range in the future or reversed: refused with a message; previous window kept.
- The catalog is asked for by an agent whose room has no connected sources: the catalog is still
  returned in full; type availability does not depend on sources.
- Two viewers choose different windows: each sees their own; the choice is per viewer, not shared.
- A very long-running incident (days): the incident window preset is capped at the maximum window
  and says so.
- The map receives hundreds of points: at most 60 labeled, the rest drawn unlabeled, all in the
  legend row scrollable.
- A shared edge widget names a type the bridge version predates: refused with the catalog's type
  list in the error.

## Requirements *(mandatory)*

### Functional Requirements

**Color and rendering**

- **FR-001**: Every widget type MUST render its data in colors drawn from one shared visualization
  palette: a fixed-order categorical set for series identity, a fixed status set (good, warning,
  serious, critical) for states, and a single-hue sequential ramp for magnitude; each set MUST have
  light and dark values that pass the contrast and color-vision-deficiency checks for its surface.
- **FR-002**: Series color MUST follow series identity in fixed order, never be reassigned when the
  series count changes, and never be derived from the widget title.
- **FR-003**: Chart widgets MUST show a time axis with clock ticks in the viewer's local time, a
  gradient area under the first series, a legend when there is more than one series, a crosshair
  tooltip that lists every series' value at the hovered time, and the data's declared thresholds
  and markers as labeled dashed lines.
- **FR-004**: Stat widgets MUST show a hero value with unit, an optional delta pill with direction
  and magnitude, an optional baseline line and an optional sparkline, in the status tone the data
  declares.
- **FR-005**: Table widgets MUST render columns typed as status as pills, columns typed as share as
  bars with the percentage, numbers right-aligned in tabular figures, and MUST allow the viewer to
  reveal all rows rather than silently truncating.
- **FR-006**: Timeline widgets MUST show a kind badge per event and highlight events the data marks
  as correlated; log widgets MUST color lines by level and show timestamps when present.
- **FR-007**: The map (geo) widget MUST draw a dotted world, place each point by coordinates in its
  status color, pulse the points marked critical, label points that carry a label, and list every
  point with its value in a legend row under the map, marking any it could not place.
- **FR-008**: Every widget MUST remain legible with no series color carrying meaning alone: legends,
  labels and pills always accompany color.

**Time windows**

- **FR-009**: The canvas MUST offer one window control above the cards with presets: incident
  window, last 15 minutes, 1 hour, 3 hours, 6 hours, 24 hours, and a custom absolute range; the
  selection is per viewer and persists for that viewer on that room.
- **FR-010**: Every query-backed widget MUST be re-queried against the selected window; the card
  head MUST name the window in force.
- **FR-011**: A widget MAY carry its own default window given by its author; it applies when the
  canvas control is on "incident window" and is shown in the card head.
- **FR-012**: The system MUST bound any requested window to a maximum of 7 days and refuse reversed
  or future ranges with a stated reason.

**Live data**

- **FR-013**: The canvas MUST refresh all query-backed widgets with a single request per refresh
  cycle, on a viewer-chosen interval (5, 15, 30, 60 seconds, or off), defaulting to 15 seconds.
- **FR-014**: Each card MUST show its last-updated time and exactly one of: live (in the refresh
  cycle), snapshot (data-only, with capture time), stale (last refresh failed, with reason), or
  building; the live state MUST only be shown for widgets actually in the cycle.
- **FR-015**: While a refresh is in flight the previous render MUST stay visible at reduced opacity;
  a manual refresh control MUST re-query immediately.
- **FR-016**: Data shared across viewers of the same organization for the same widget and window
  MAY be served from a short-lived server cache (at most 5 seconds) to keep the refresh cycle
  cheap; the cache MUST never cross organizations.
- **FR-017**: A widget built before a server restart MUST render after it: the durable record of a
  widget MUST contain everything needed to rebuild it, and the system MUST rebuild on demand rather
  than reporting the widget as failed.

**Agent widget API**

- **FR-018**: The investigator agent's widget tool MUST accept the same source, operation, resource,
  parameters and connection as its read tool, plus an optional window and an optional series
  grouping hint, and MUST refuse, before building, anything outside the incident's scope.
- **FR-019**: Chart points MUST carry the provider's real timestamps; a payload with several series
  MUST become several labeled series (up to eight, the rest folded into "other").
- **FR-020**: One widget-type catalog MUST be the single source of truth for the set of types, each
  with purpose, best-for, data shape, example and supported options; the engine contract, the
  agent tools, the web renderer, the edge contribution path and every MCP surface MUST derive from
  it, and a test MUST fail if any surface drifts.
- **FR-021**: The investigator agent MUST be able to request the catalog with a tool, and the
  catalog summary MUST be part of its opening guidance.
- **FR-022**: The code-finding type MUST be a first-class catalog member validated like every other
  type.

**MCP and edge**

- **FR-023**: The catalog MUST be available to bridge sessions (in the context frame and by request)
  and to the hosted connector as a read-only tool.
- **FR-024**: Edge-shared widgets MUST accept every catalog type, MUST validate their data against
  the type's shape and refuse mismatches, and MUST remain data-only (never resolved server-side).
- **FR-025**: The local CLI's widget-sharing tool MUST be widened to every catalog type and gain a
  describe-widget-types tool; because the CLI lives in its own repository, that change ships as a
  follow-up in that repository after this feature lands, and this feature MUST keep the older CLI
  working (its four legacy types stay valid).

**Region resolution and test incident**

- **FR-026**: A server-side gazetteer MUST resolve AWS region codes, CloudFront and Datadog edge
  location codes, and common city and country names to coordinates, so authors name places the way
  their provider does.
- **FR-027**: The CloudFront 5xx scenario MUST report the 5xx error rate per edge region, with the
  fault concentrated in one region, so a local test incident shows regions on the map.
- **FR-028**: The local investigation harness MUST check that an investigation of the CloudFront
  scenario produced a load-balancer widget, a per-region chart and a geo widget, each with data.
- **FR-029**: The docs site MUST gain a page describing every catalog type, the window presets and
  the badge states, with a picture of each card.

### Key Entities

- **Widget catalog entry**: one widget type; purpose, best-for, data shape, example, supported
  options (window, series limit, grouping), and whether it can be query-backed or data-only.
- **Widget query**: what a query-backed widget reads; source, operation, resource, parameters,
  connection, optional account, optional default window, optional grouping hint. Signed with the
  widget so it cannot change after a human has seen it.
- **Time window**: either relative (a lookback ending now) or absolute (from, to); bounded.
- **Widget data (per type)**: the validated shape a card renders; series with timestamps for
  charts, points with coordinates and status for the map, columns with semantic types for tables.
- **Refresh state**: per card, per viewer; last-updated time, live/snapshot/stale/building, last
  error.
- **Region gazetteer entry**: a place code or name, its coordinates, and its display label.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: On the CloudFront test incident, the canvas shows a load-balancer widget, a per-region
  chart and a region map, all with data, produced by the agent alone, in 100% of harness runs.
- **SC-002**: Every series and status color used by the canvas passes the palette validator in both
  light and dark mode with zero failures.
- **SC-003**: A viewer changing the window sees every query-backed widget re-rendered against it
  within one refresh interval, and the canvas issues one request per cycle regardless of widget
  count (up to 40 widgets).
- **SC-004**: After a server restart, 100% of previously rendered query-backed widgets render again
  on the next refresh without human action.
- **SC-005**: No card ever displays "live" while outside the refresh cycle; the badge state is
  verified by tests for all four states.
- **SC-006**: The catalog reaches the investigator agent, the bridge and the hosted connector, and a
  drift test proves all surfaces enumerate the same set of types.
- **SC-007**: The agent can back a widget with any resource it can read: a harness check builds a
  widget from a generic discovered query (not a demo key) and it renders with data.
- **SC-008**: Reviewer walk-through: the operator can compare each card type against the design in
  both themes on the test incident.

## Assumptions

- The visualization palette starts from the validated reference palette in the dataviz method
  (eight categorical hues, four status colors, blue sequential ramp); the app's monochrome chrome
  stays as it is, only data marks and status pills gain color. A brand palette can be swapped in
  later by editing one token file and re-running the validator.
- The maximum window is 7 days; the default is the incident window, defined as 30 minutes before
  the incident opened until now, capped at the maximum.
- Live defaults to on at 15 seconds; the shared server cache is 5 seconds.
- Window and live choices are per viewer (like layout), stored in the browser, not on the timeline.
- Widget modules are rebuilt from the durable timeline record on demand; no new database tables.
- The CLI change (widened share tool, describe tool) is a separate pull request in the CLI
  repository, sequenced after this feature merges, following the established two-PR rhythm.
- Regions on the map are placed by a bundled gazetteer; no external map tiles or services are used.
- The world outline is a simplified, bundled shape adequate for region-level placement, not a
  navigational map.
- The test incident runs locally against the simulation harness; the deployed environment is
  production and receives the change through the normal merge-and-deploy path.
- Existing timelines keep rendering: old widget events without a window or query render with the
  legacy behavior (trailing window, single series) and are marked accordingly.
