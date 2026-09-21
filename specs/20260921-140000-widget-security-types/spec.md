# Feature Specification: security and topology widget types

**Feature Branch**: `20260921-140000-widget-security-types`
**Created**: 2026-09-21
**Status**: Draft
**Source**: `specs/20260921-widget-review/review.md` Proposal D. Phase 4 of the widget review,
after the card menu and info view (#2262), brush to zoom (#2263) and resource identity (#2264).

## Why this exists

The canvas has seven widget types and none of them is shaped like a security incident. The review
found three concrete consequences:

- A security finding from GuardDuty, Security Hub or Cortex XDR has a severity, a resource, a
  first-seen and a status. The only type that can hold it is `table`, so the agent flattens it into
  strings and the renderer loses every property worth sorting, colouring or counting by. Whether a
  finding is new since the incident opened is a question the canvas cannot answer.
- A control-plane event has an actor and a target. `logView` renders it as a line of text and
  `timeline` as a label, so "who changed this, and had they ever touched it before" is not a
  question the canvas can answer either, even though CloudTrail returns exactly that.
- Nothing on the canvas shows how things connect. The operator asked for network topology by name.
  Blast radius, the dependency chain of a failing service and lateral movement are all the same
  shape, and that shape is a graph.

Phase 3 gave every widget an entity. This phase gives the canvas the three shapes that entity
belongs in.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A responder reads security findings as findings (Priority: P1)

An account is compromised. The investigator agent reads GuardDuty for the account and puts the
findings on the canvas. The card shows them worst first, each with its severity, the resource it is
about, and when it was first seen. Findings that appeared after the incident opened are marked as
new. The responder sorts by resource instead of severity and sees that four of the seven findings
are about one role.

**Why this priority**: it is the most common security-incident read, it has three sources that
already return the shape, and today it is actively lossy.

**Independent Test**: a fixture findings payload renders with severity order, the counts row, the
new-since marker and the resource chips, and sorting by resource regroups the rows, without any
other new type existing.

**Acceptance Scenarios**:

1. **Given** a findings widget with items of mixed severity, **When** the card renders, **Then**
   items are ordered critical, high, medium, low and the counts row states how many of each.
2. **Given** a findings widget whose incident opened at a known time, **When** an item's `firstSeen`
   is after that time, **Then** that row is marked new and the others are not.
3. **Given** a finding whose resource is an entity the canvas already knows, **When** the responder
   hovers its chip, **Then** the cross-highlight from phase 3 dims the unrelated cards.
4. **Given** more findings than the render cap, **When** the card renders, **Then** it shows the cap
   and says how many more there are, in the manner the world map already uses.

---

### User Story 2 - A responder reads an audit trail as actors and targets (Priority: P2)

A configuration changed and nobody says they changed it. The agent reads CloudTrail for the window
and puts the events on the canvas. Each row names who did it, what they did, to what, and whether it
succeeded. A principal that has not acted on this resource before in the window is flagged. The
responder groups by actor and sees one principal responsible for every failed call.

**Why this priority**: it closes a real data loss (the events are fetched and their actor and
target discarded today), but it serves fewer incidents than findings.

**Independent Test**: a fixture events payload renders actor, action, target, outcome and time;
grouping by actor collapses rows; a first-seen principal is flagged.

**Acceptance Scenarios**:

1. **Given** an events widget, **When** it renders, **Then** every row shows actor, action, target
   and outcome, and a failed outcome is toned.
2. **Given** two events by the same actor, **When** the responder groups by actor, **Then** the rows
   collapse under one actor heading with a count.
3. **Given** an actor appearing once in the payload, **When** the card renders, **Then** that row
   carries a first-seen marker.

---

### User Story 3 - A responder sees what connects to the failing thing (Priority: P1)

A service is failing. The canvas shows a topology card: the failing service at the centre, what it
depends on and what depends on it, each node toned by whether the incident has touched it. The
responder sees that the two services also reading the same table are the ones alerting. Clicking a
node opens that resource's page.

**Why this priority**: the operator named it. It is also the widget that makes the entity work of
phase 3 visible, and it is the first time an organisation's dependency graph is drawn at all. The
architecture map has been collecting elements and relationships since 2026-08-25 and its only
existing view renders them as two flat lists of text rows.

**Where the data comes from**: not a telemetry source. Landfall's own architecture map, through the
whole-graph read that already exists, folded around the widget's entity by a builder that never asks
for more nodes than it will draw.

**Independent Test**: a fixture graph payload lays out and renders deterministically, nodes are
entity chips that cross-highlight and link, and a payload over the render cap degrades honestly.

**Acceptance Scenarios**:

1. **Given** a graph payload with nodes and edges, **When** the card renders, **Then** every node is
   placed, every edge is drawn between its two nodes, and nothing is drawn outside the card.
2. **Given** the same payload twice, **When** it renders twice, **Then** the layout is identical.
   (No animation, no randomness, no measurement: the card renders the same in a test as on screen.)
3. **Given** a node whose entity matches another card's, **When** the responder hovers it, **Then**
   the cross-highlight behaves as it does for the Info view's chip.
4. **Given** a payload above the render cap, **When** the card renders, **Then** it draws the cap's
   worth of most-connected nodes and states how many are not shown.

---

### Edge Cases

- A findings payload with no items: the card says the source returned no findings for the window,
  not "no data" (the distinction matters: the read succeeded).
- An events payload whose actor is a service principal rather than a person: the actor kind says so.
- A graph edge naming a node that is not in `nodes`: rejected by the validator, because a renderer
  that has to invent a node would be drawing something the data does not say.
- A graph with no edges: renders the nodes, which is a truthful answer to "what is involved".
- A finding with no resource: allowed (some findings are account-wide) and rendered without a chip.
- Every one of these three types can be posted data-only by an edge agent, so every string in every
  payload is rendered as text and the validators stay closed, exactly as the seven existing types.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The catalog gains three types, `findings`, `events` and `graph`, each one
  `WidgetTypePlugin` with a closed validator, a catalog entry, a renderer and a generated-snapshot
  row, so that every surface that enumerates widget types keeps deriving from the catalog.
- **FR-002**: Each type's data contract is closed: unknown top-level keys are rejected, every
  string is rendered as text, and caps are enforced by the validator rather than trusted from the
  producer.
- **FR-003**: `findings` carries items with id, severity, title, resource, firstSeen, lastSeen,
  status and source, plus a counts summary. Severity is a closed vocabulary.
- **FR-004**: `events` carries events with time, actor, action, target, outcome, and optional source
  address and user agent. Actor and target are structured, not strings.
- **FR-005**: `graph` carries nodes and edges. A node carries an entity reference so it participates
  in the phase-3 cross-highlight and links to the resource page. An edge names two nodes that exist.
- **FR-006**: The `graph` renderer lays out deterministically and synchronously, with no dependency
  added and no measurement of the DOM, so the card renders identically in a string-rendered test and
  in the browser.
- **FR-007**: Nodes and findings resources reuse the phase-3 entity chip and its hover contract; no
  second entity vocabulary is introduced.
- **FR-008**: Every new type renders in light and dark themes and at phone width, and each has a
  Playwright screenshot in both themes.
- **FR-009**: The investigator agent can discover and build the new types through the existing
  catalog mechanism (`describe_widget_types`, the generated type table, the system prompt's
  guidance). No new agent-facing tool is added.
- **FR-009a**: A CloudTrail read produces an `events` card rather than a `timeline` card, carrying
  the actor, target, outcome and source address that are fetched and discarded today.
- **FR-009b**: A GuardDuty or Security Hub read produces a `findings` card rather than a `table` of
  flattened strings, preserving severity, resource and first-seen where the response carries them
  and omitting them where it does not.
- **FR-009c**: A `graph` widget is built from the organisation's architecture map, centred on the
  widget's entity, bounded by a cap the builder applies before reading rather than after.
- **FR-010**: An edge agent can share a widget of any of the three types through the existing
  data-only path, subject to the same validator.
- **FR-011**: The docs site's canvas widget page describes the three new types from the same
  snapshot it already renders, so the page cannot drift.
- **FR-012**: The mutation guard is unchanged: no agent or edge contribution can remove, hide or
  reorder a widget.

### Out of scope

- `heatmap`, `distribution`, `flow`, `markdown` and `gauge` from the review's table. Each is a
  separate, smaller feature; none is blocked by this one.
- Any new telemetry integration. This feature adds types and shaping for sources that are already
  connected; it does not connect a new one.
- **Any change to `SourceKind`.** The review proposed adding `findings` and `graph` to it. Research
  R1 establishes that this would re-label existing operations, move the marketplace's kinds column
  and break a drift test, while buying nothing: a widget type has never required a kind of its own.
- **Any change to the shape-adapter registry.** Research R2: the planner's structural path already
  handles this case, and a third adapter slot would cost nine touch points for no behaviour the
  structural path does not give.
- Replacing the status and remediation widgets' `logView` markup hack with a real `markdown` type.
- A backfill. Widgets built before this feature keep the type they were built with.

### Assumptions, stated because they are load-bearing

- **The vendor field mappings are written from documented API shapes, not from captured responses.**
  There is not one real GuardDuty, Security Hub or CloudTrail payload in this repository; every
  fixture is a hand-written stub of four or five fields (research R4). The extraction arms are
  therefore written to read what is present and omit what is not, and the card renders an absence
  rather than a placeholder. A capture against a real account is owed and is recorded as such; the
  contract does not depend on it, the accuracy of the mapping does.
- **`graph` is fed by the architecture map, which has no size cap anywhere in its own stack**
  (research R5). This feature adds one, in the contract and again in the renderer, and the builder
  never asks for more than it will draw.
- Routing a CloudTrail response to `events` instead of `timeline` is a deliberate behaviour change
  with an existing test asserting the old routing. That test is updated on purpose.

## Success Criteria *(mandatory)*

- **SC-001**: A GuardDuty read that today produces a `table` of flattened strings produces a
  `findings` card with severity, resource and first-seen preserved.
- **SC-002**: A responder can tell, without leaving the card, which findings are new since the
  incident opened.
- **SC-003**: A CloudTrail read puts actor and target on the canvas as structured values rather than
  discarding them.
- **SC-004**: A responder can see, on one card, what the failing resource connects to.
- **SC-005**: Every existing widget type renders exactly as before; no existing payload changes.
