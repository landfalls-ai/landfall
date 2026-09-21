# Feature Specification: audit-trail and topology widget types

**Feature Branch**: `20260921-140000-widget-security-types`
**Created**: 2026-09-21
**Status**: Draft, revised after the senior design review
**Source**: `specs/20260921-widget-review/review.md` Proposal D. Phase 4 of the widget review,
after the card menu and info view (#2262), brush to zoom (#2263) and resource identity (#2264).

## Why this exists

The canvas has seven widget types and none of them is shaped like a security incident. The review
found three consequences. This feature addresses two of them and records why the third is deferred.

- **A control-plane event has an actor and a target.** Landfall reads CloudTrail today and throws
  almost all of it away: every event collapses to a timestamp and an operation name, and the
  principal who acted, the thing they acted on, whether it succeeded and the address it came from
  are dropped before reaching the canvas. "Who changed this, and had they touched it before" is a
  question the platform fetches the answer to and then discards.
- **Nothing on the canvas shows how things connect.** The operator asked for network topology by
  name. Blast radius, the dependency chain of a failing service and lateral movement are the same
  shape, and that shape is a graph. Landfall has held that graph since 2026-08-25 and has never
  drawn it: the architecture map's only view renders its elements and relationships as two flat
  lists of text rows.
- **Security findings** from GuardDuty, Security Hub and Cortex XDR still have to be squeezed into
  `table`. That is real, and it is **deferred to its own phase**. See "Why `findings` is not here".

Phase 3 gave every widget an entity. This phase gives the canvas two of the three shapes that
entity belongs in.

## Why `findings` is not here

The senior design review and research R4 agree, and the reason is not scheduling:

1. **There is not one captured vendor finding payload in this repository.** Every fixture is a
   hand-written stub of four or five fields inside a conformance spec. GuardDuty's has no title and
   no status field at all; Security Hub has three competing status fields; Cortex XDR has no
   response fixture whatsoever. A contract designed against those stubs is a contract designed
   against a guess, and the mapping is the entire user-visible value.
2. **GuardDuty has no single operation that returns findings.** It requires `listDetectors`, then
   `listFindings`, then `getFindings`. The catalog's default-read table holds exactly one operation
   per query-backed type, so a query-backed `findings` type would carry either a Security-Hub-only
   default silently aimed at GuardDuty, or a lie.
3. **A findings item wants a link out**, and that link would be the first renderer-followed external
   URL sourced from a payload an edge agent can post. That is a new trust surface and it deserves
   its own decision, not a line in a table.

It becomes its own feature once one real GuardDuty response and one real Security Hub response have
been captured, in the way this repository captured a real Grafana MCP response before building
against it. Nothing in this feature blocks it; the catalog grows by appending.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A responder reads an audit trail as actors and targets (Priority: P1)

A configuration changed and nobody says they changed it. The agent reads CloudTrail for the window
and puts the events on the canvas. Each row names who did it, what they did, to what, and whether it
succeeded. The responder groups by actor and sees one principal responsible for every failed call,
then clicks the target to open that resource's page.

**Why this priority**: it closes a live data loss, the data already arrives, and no new integration,
capture or vendor guess is involved.

**Independent Test**: a fixture events payload renders actor, action, target, outcome and time;
grouping by actor collapses rows; an actor appearing once is marked.

**Acceptance Scenarios**:

1. **Given** an events widget, **When** it renders, **Then** every row shows actor, action, target
   and outcome, and a failed or denied outcome is toned.
2. **Given** two events by the same actor, **When** the responder groups by actor, **Then** the rows
   collapse under one actor heading with a count.
3. **Given** an actor that appears exactly once in the payload, **When** the card renders, **Then**
   that row is marked as the actor's only appearance in this window, worded as what it is rather
   than as a claim about the actor's history.
4. **Given** an event whose target is an entity another card is looking at, **When** the responder
   hovers that target's chip, **Then** the canvas cross-highlight from phase 3 responds, and this
   card stays bright because it contains the entity.

---

### User Story 2 - A responder sees what connects to the failing thing (Priority: P1)

A service is failing. The agent puts a topology card on the canvas centred on it: what it depends
on and what depends on it, each node toned by whether the incident has touched it, each drawn so a
responder can tell an inferred relationship from a confirmed one. The responder sees that the two
services also reading the same table are the ones alerting, and clicks a node to open its page.

**Why this priority**: the operator named it, it makes the entity work of phase 3 visible, and it
is the first time an organisation's dependency graph is drawn at all.

**Where the data comes from**: not a telemetry source. Landfall's own architecture map.

**Independent Test**: a fixture graph payload lays out and renders deterministically, nodes are
entity chips that cross-highlight and link, an inferred edge is visibly distinct from a confirmed
one, and a payload over the render cap degrades honestly.

**Acceptance Scenarios**:

1. **Given** a graph payload with nodes and edges, **When** the card renders, **Then** every node is
   placed, every edge is drawn between its two nodes, and nothing is drawn outside the card.
2. **Given** the same payload twice, **When** it renders twice, **Then** the layout is identical,
   including when the input arrays are in a different order.
3. **Given** a relationship the architecture map inferred and never had confirmed, **When** it is
   drawn, **Then** it is visibly distinguished from a human-corrected one, and the card says what
   the distinction means.
4. **Given** a payload above the render cap, **When** the card renders, **Then** it draws the cap's
   worth of nodes nearest the focus and states how many are not shown, with a link to the full map.
5. **Given** an organisation with no architecture map, **When** a topology widget is requested,
   **Then** the build is refused with that reason rather than producing an empty card.

---

### Edge Cases

- A graph edge naming a node that is not in `nodes`: rejected by the validator, because a renderer
  that has to invent an endpoint would be drawing a claim the data did not make.
- A graph with no edges: renders the nodes, which is a truthful answer to "what is involved".
- A dependency cycle: the layout is still deterministic, with the tie rule stated in the data model.
- An events payload whose actor is a service principal rather than a person: the actor kind says so,
  using an open vocabulary rather than one invented here.
- An event whose target cannot be determined: rendered without a target rather than with a guess.
- Both types can be posted data-only by an edge agent, so every string in every payload is rendered
  as text and the validators stay closed, exactly as the seven existing types.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The catalog gains two types, `events` and `graph`, each one `WidgetTypePlugin` with a
  closed validator, a catalog entry, a renderer and a regenerated snapshot row, so that every
  surface enumerating widget types keeps deriving from the catalog.
- **FR-002**: Each contract is closed: unknown keys rejected, every string rendered as text, caps
  enforced by the validator rather than trusted from the producer.
- **FR-003**: `events` carries events with time, actor, action, target, outcome, and optional source
  address, error code and user agent. Actor and target are structured, not strings.
- **FR-004**: `graph` carries nodes and edges. A node carries an entity reference so it participates
  in the phase-3 cross-highlight and links to the resource page. An edge names two nodes that exist
  and states whether it was confirmed by a person or inferred.
- **FR-005**: The `graph` renderer lays out as a pure function of its inputs and an explicit width,
  with no randomness and no dependence on input order, so the card renders identically in a
  string-rendered test and in the browser. The width has a fallback, so an unmeasured card still
  draws a correct picture.
- **FR-006**: A widget body can raise an entity hover and can link an entity to its resource page.
  The canvas cross-highlight treats a card as matching when it **contains** the highlighted entity,
  rather than when its single card-level entity equals it, so a card holding many entities
  participates correctly.
- **FR-007**: The Info view's data table and CSV export render both new types as their real columns,
  not as one opaque JSON cell.
- **FR-008**: A CloudTrail read produces an `events` card carrying the actor, target, outcome and
  source address that are fetched and discarded today, and the agent's default read for an `events`
  widget resolves to a change-feed operation rather than a metrics operation.
- **FR-009**: A `graph` widget is built by Landfall from the organisation's architecture map,
  centred on a named entity. The request path for a platform-built widget is explicit: it names a
  subject rather than a query, and is refused if the subject is missing or unparseable.
- **FR-010**: The investigator agent discovers both types through the existing catalog mechanism.
  **No new agent tool is added**; `add_widget` gains one optional field so a platform-built widget
  can name its subject. This is stated as an agent-facing change rather than hidden, because without
  it a `graph` widget is unreachable.
- **FR-011**: The graph payload is bounded before it is stored or sent, and again when drawn.
- **FR-012**: Both types render in light and dark themes and at phone width, each with a Playwright
  screenshot in both themes.
- **FR-013**: The docs site's canvas widget page describes both new types from the snapshot it
  already renders, so the page cannot drift.
- **FR-014**: The mutation guard is unchanged: no agent or edge contribution can remove, hide or
  reorder a widget.

### Out of scope

- `findings`, for the three reasons above. Its own feature, after a capture.
- `heatmap`, `distribution`, `flow`, `markdown` and `gauge` from the review's table.
- Any new telemetry integration. Both types are fed by things already connected.
- **Any change to `SourceKind`.** The review proposed adding members. Research R1 establishes that
  `changes` is already the right kind for CloudTrail and that adding members would re-label existing
  operations for no gain.
- **Any change to the shape-adapter registry.** Research R2: the planner's structural path already
  handles this case.
- A backfill. Widgets built before this feature keep the type they were built with.

### Assumptions, stated because they are load-bearing

- **The architecture map is an LLM-extracted artefact of mixed confidence.** Its elements and
  relationships carry a confidence and a human-corrected flag, and an inferred dependency from an
  uploaded document currently reads exactly like a confirmed one. A topology card drawn during an
  incident must not flatten that distinction, so the contract carries it and the renderer shows it.
- **The graph read is whole-tenant.** The existing architecture-map read returns every active
  element and relationship; nothing in that stack has a size cap. This feature bounds what is drawn
  and what is stored, **not** what is read. A focus-seeded bounded store read is the follow-up if an
  organisation's map outgrows one read, and is recorded rather than implied.
- **No real CloudTrail event body exists in this repository either.** The conformance fixture is an
  empty array and the planner fixture has two fields. The extraction reads what is present and omits
  what is not, in the house style, and a capture against a real account is owed. Unlike `findings`,
  the fields involved are a documented, stable, single-call shape and the current code already reads
  two of them, so the risk is mapping breadth rather than mapping existence.

### Two decisions the automated review asked to have made explicitly

Both were raised as questions rather than defects, and both are now settled in code.

**A topology subject is not checked against the incident's scope resources, and that is
deliberate.** The scope guard exists to stop an agent reading telemetry it was not given, and it
checks a `(source, operation, resource)` triple. A topology card reads no telemetry: it reads this
organisation's own architecture map, which every member can already open in full from the
organisation pages, through a tenant-scoped store call. There is also no such thing as an
incident-scoped architecture map, so there is no narrower vocabulary to check against. What the
review's concern reduces to in practice is an agent drawing a card about the wrong part of the
organisation, and that is now impossible for a different reason: **a subject that matches no
element in the map is refused**, rather than silently substituting the whole map. So an agent can
only draw a topology centred on an element that really exists, and can never put the entire map on
an incident canvas by naming something that does not.

**An edge contributor cannot assert `trust: 'confirmed'`.** Both new types are data-only, so both
join the edge-shareable set, and the structural contract has no opinion about who may claim what.
But `confirmed` means "confirmed in this organisation's architecture map", which is a claim only
Landfall's own builder is in a position to make. A contributor's asserted trust is therefore
demoted to `inferred` when the payload is accepted, so a contributed link draws dashed like any
other unconfirmed one. Without this, a prompt-injected local agent could plant a fabricated
dependency that a teammate pins to the shared canvas, visually indistinguishable from the
architecture map's own confirmed edges.

## Success Criteria *(mandatory)*

- **SC-001**: A CloudTrail read puts actor and target on the canvas as structured values rather than
  discarding them, and the agent's default read for that widget is a change feed.
- **SC-002**: A responder can group an audit trail by actor without leaving the card.
- **SC-003**: A responder can see, on one card, what the failing resource connects to, and can tell
  an inferred relationship from a confirmed one.
- **SC-004**: Both new types show their real columns in the Info view and its CSV export.
- **SC-005**: Every existing widget type renders exactly as before; no existing payload changes.
