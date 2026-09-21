# Feature Specification: Resource identity on every widget

**Feature Branch**: `20260921-112107-widget-resource-identity`
**Created**: 2026-09-21
**Status**: Implemented (PR #2264) <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. -->
**Input**: "The widget should have ... info selectable that will show all widget info (on resource)". Phase 3 of `specs/20260921-widget-review/review.md` (Proposal C): one entity vocabulary, an entity on every widget, a resource page, and cross-highlight.

**Source**: the widget review; phases 1 and 2 (`specs/20260921-092354-widget-menu-info-view/`, `specs/20260921-102919-widget-brush-zoom/`) shipped the card menu, info view and zoom this builds on.

## Why

A widget says what it looked at only as a string, and on a real organisation that string is
usually just the source's generic slot (`cloudwatch/query`); the thing it actually read (a
distribution, a log group, a service) sits inside the query parameters where nobody can see it.
Incidents are triggered "about" an entity, the architecture map has elements with keys, and
organisational memory files facts by subject key, yet none of these agree on what an entity is:
three different shapes exist in the code and the widest one loses information at the wire. So a
responder cannot ask "what else have we looked at on this distribution?", the info view cannot
link a widget to anything, and a card cannot show its neighbours that share a resource.

This feature gives every widget an entity it can be asked about, one page per entity that lists
every incident and widget that referenced it, and a hover that shows which cards on a canvas share
one.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Every widget knows its entity (Priority: P1)

When the agent builds a widget, the platform derives the entity the read is about (the
distribution, log group, service, target group, and so on) from the read itself, records it with
the widget, and shows it in the info view as a chip: kind and identifier. A widget whose read
cannot be pinned to one entity says so rather than guessing.

**Why this priority**: everything else (the page, the highlight) hangs on the entity being there.
It is independently useful: the info view finally answers "what is this looking at" precisely.

**Independent Test**: build widgets against a CloudFront metric, an ALB target group, a log
group and a generic query; open Info on each; the Resource section shows the right kind and id, or
"no single entity" for the generic query; the recorded build event carries the same entity.

**Acceptance Scenarios**:

1. **Given** a widget whose read names a CloudFront distribution (by ARN, id or dimension),
   **When** it is built, **Then** its entity is `cloudfront_distribution` with the distribution id,
   recorded on the build record and shown in the info view.
2. **Given** a widget reading a log group, **Then** its entity is `log_group` with the group name.
3. **Given** a widget reading a service metric (a service name dimension or a catalogue key that
   names a service), **Then** its entity is `service` with that name.
4. **Given** a widget whose read cannot be pinned to one entity, **Then** no entity is recorded and
   the info view says "No single entity for this read".
5. **Given** an existing widget built before this feature, **When** its info view opens, **Then**
   the Resource section shows what was recorded (the resource string) and no entity, without error.

---

### User Story 2 - One entity vocabulary (Priority: P1)

Triggers, widgets, the architecture map and organisational memory refer to entities with one
shape: a kind from an open but named vocabulary, an identifier, an optional human label, and an
optional list of related entities. The incident record keeps the full entity a trigger resolved,
including its related entities (today the relation chain is dropped at the wire), and the
signal-scoping read no longer flattens unfamiliar kinds to "unknown". A trigger that only knows the
incident title keeps today's placeholder for display but that placeholder never becomes an entity
key, so it can never appear on a resource page.

**Why this priority**: without it the resource page would join on three incompatible shapes.

**Independent Test**: a trigger resolved as `external_dependency` or `heartbeat` is read back with
that kind by the signal scope; a trigger whose resolver found a distribution with an upstream service
records both; a simulation scenario that names a database no longer files it as unknown; the
per-provider contract tests keep passing; a title-only trigger records no entity key.

**Acceptance Scenarios**:

1. **Given** a trigger whose provider resolves an entity of any kind, **When** the incident is
   opened, **Then** the record carries that kind, id and relations, and every read returns them
   unchanged.
2. **Given** a trigger with no usable entity hint, **Then** no entity key is recorded and the
   incident never appears on any resource page.
3. **Given** the six simulation scenarios, **Then** each names its subject with a kind from the
   vocabulary rather than "unknown".
4. **Given** an entity, **Then** it has one canonical key (kind and id, normalised) that every
   surface computes the same way.

---

### User Story 3 - The resource page (Priority: P2)

From an entity chip (in the info view, or on an incident's alert line), a responder opens the
organisation's page for that entity: what it is (and the architecture element it corresponds to,
when one exists), every incident that was triggered about it, every incident in which a widget
read it (with those widgets, each linking straight to its card), and a pointer into organisational
memory for it.

**Why this priority**: it is the review's "all widget info on the resource"; it depends on 1 and 2.

**Independent Test**: with two incidents that both built widgets on the same distribution and one
incident triggered about it, open the resource page: all three incidents are listed with their
roles; each widget row opens the war room scrolled to that card; the architecture element shows
when its key matches.

**Acceptance Scenarios**:

1. **Given** an entity referenced by widgets in several incidents, **When** its page opens,
   **Then** each incident is listed once with its title, when it opened, its status, and the
   widgets that read the entity (title and type), each a link to that card.
2. **Given** an incident triggered about the entity, **Then** it is listed with the role
   "triggered" even if no widget read it.
3. **Given** an architecture element whose key matches the entity, **Then** the page shows the
   element (type, summary, confidence) with a link to the architecture map.
4. **Given** an entity nobody has referenced, **Then** the page says so and still shows the entity.
5. **Given** the page is reached from the Edge panel, **Then** the same page renders there.

---

### User Story 4 - Cross-highlight on the canvas (Priority: P3)

Hovering an entity chip (in the info view) highlights every card on the canvas that shares the
entity and dims the others; leaving restores. Cards carry their entity so the canvas can do this
without a fetch.

**Why this priority**: cheap once cards carry an entity, and it is what "topology" feels like
before a graph exists.

**Independent Test**: two charts on one distribution and one on a log group; open Info on the
first, hover its entity chip: the two distribution cards stay bright, the log-group card dims;
leave: all bright.

**Acceptance Scenarios**:

1. **Given** the info view's entity chip is hovered, **Then** every card whose entity differs is
   dimmed and every card that shares it is not.
2. **Given** the pointer leaves the chip, **Then** nothing is dimmed.
3. **Given** a card with no entity, **Then** it is dimmed like a non-matching card.

---

### Edge Cases

- Two identifiers for one thing (an ARN and a bare id): the same canonical key.
- Kind and id case: kinds are lower-case; ids keep their case except where the provider's own
  identifier is case-insensitive (DNS names, log group names are case-sensitive and kept).
- An edge (shared) widget carries no entity unless its contributor's payload names one; its
  "shared by" line is unchanged.
- A very common entity (hundreds of incidents): the page shows the most recent fifty and says how
  many more.
- An entity id that is not safe for a URL is encoded in the link and decoded on the page.
- The organisation has no architecture map: the page omits that section.
- **Two things in one organisation with the same name.** The vocabulary is `kind:id`, and nothing
  above the id distinguishes a cluster, an account or a region. Two services both called
  `payments`, in two ECS clusters of the same tenant, canonicalise to one key and share one
  resource page. This is deliberate for now: the derivation reads the identifier the source
  actually returned, and a CloudWatch dimension set that names only `ServiceName` genuinely does
  not say which cluster it came from. ARNs are unaffected, because an ARN already carries the
  account and region and is parsed whole. The fix, when an organisation needs it, is a qualified
  id (`cluster/payments`) at derivation time, not a schema change — the key format already
  carries it. Recorded so that a merged page is read as a known simplification rather than a bug.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: One entity shape MUST be used by triggers, widgets, incident records, the
  architecture bridge and memory: `kind` (lower-case, from a named vocabulary that stays open),
  `id`, optional `label`, optional `relations` (kind and id pairs). Kinds MUST NOT be flattened at
  any boundary.
- **FR-002**: Every entity MUST have one canonical key computed the same way everywhere.
- **FR-003**: A trigger with no usable entity hint MUST record no entity key; the title-derived
  placeholder it records today for display MUST never be indexable or reachable as a resource.
- **FR-004**: When a widget is built, the platform MUST derive its entity from the read (source,
  operation, resource, parameters) using published rules: ARNs, provider dimensions naming a
  distribution, target group or service, log group parameters, and the organisation's catalogue
  keys; when no single entity can be derived, none is recorded.
- **FR-005**: The derived entity MUST be recorded on the widget's build record and render
  provenance and returned by the widget detail read; the info view MUST show it as a chip with
  kind and id, or the "no single entity" line.
- **FR-006**: An organisation-level resource page MUST exist per entity, reachable from entity
  chips and from an incident's alert entity, listing: the entity; the matching architecture element
  when one exists (with a link); incidents triggered about the entity; incidents in which a widget
  read the entity with those widgets, each linking to its card; a link to organisational memory
  for the entity. Fifty most recent incidents, with a count of the rest.
- **FR-007**: The resource page MUST be available in the web app and the Edge panel through the
  shared organisation pages.
- **FR-008**: The resource page's reads MUST be tenant-scoped like every other organisation read
  and MUST be a bounded number of indexed queries (rows and a count per section, one title lookup),
  never a per-incident fan-out.
- **FR-009**: Widget cards MUST carry their entity key so that hovering an entity chip in the info
  view dims every card without that key; leaving restores; the effect is viewer-local and per
  session.
- **FR-010**: No widget data contract change, no new timeline event type, no agent-facing tool
  change; the build record and render provenance gain an optional entity field only.
- **FR-011**: The per-provider trigger contract tests, the incident-events fold tests and the
  simulation scenarios MUST pass, updated only where a kind was previously flattened.
- **FR-012**: Light and dark themes, 400px width; verified by a Playwright walkthrough of the info
  view chip, the resource page and the cross-highlight.

### Key Entities

- **EntityRef**: `{ kind, id, label?, relations?: [{kind, id}] }`; canonical key `kind:id`.
- **Entity vocabulary** (named, open): `service`, `host`, `pod`, `container`, `cloudfront_distribution`,
  `alb_target_group`, `load_balancer`, `log_group`, `metric_namespace`, `database`, `cache`, `queue`,
  `table`, `bucket`, `function`, `repo`, `external_dependency`, `heartbeat`, `vendor`, `unknown`.
- **Widget entity**: the EntityRef derived at build; recorded, never re-derived on read.
- **Resource page view**: entity, architecture element or null, triggered incidents, widget
  references grouped by incident, memory link.

## Success Criteria *(mandatory)*

- **SC-001**: On the demo scenario, every widget the agent builds against a catalogued read
  carries an entity; on a generic `<source>/query` read with a distribution dimension, the same.
- **SC-002**: The resource page for the demo distribution lists every incident that built a widget
  on it, from one request, in under two seconds for fifty incidents.
- **SC-003**: No kind or relation is lost between a trigger's resolver and what the signal scope
  and the incident list read back (a test per previously-flattened kind, and one for relations).
- **SC-004**: Hovering an entity chip dims non-matching cards with no network request.
- **SC-005**: All existing trigger, incident-events, widget and mutation-guard suites pass.

## Assumptions

- The derivation rules cover AWS-shaped reads first (ARNs, CloudWatch dimensions, log groups) and
  the demo catalogue; other providers get an entity when their parameters carry a recognisable
  service or host field, else none. Widening the rules is a later, per-source item.
- The resource page's incident list is built from timeline records already written (the build
  record's entity and the trigger's entity), so older widgets appear only if their build record can
  be matched by the resource string; no backfill.
- Organisational memory is linked by subject key, not queried live on the page.
