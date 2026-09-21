# Feature Specification: the canvas answers back

**Feature Branch**: `20260921-180000-canvas-polish`
**Created**: 2026-09-21
**Status**: Draft
**Source**: `specs/20260921-widget-review/review.md` §8. Phase 6, and the last of the widget review,
after the card menu and info view (#2262), brush to zoom (#2263), resource identity (#2264), the
audit-trail and topology types (#2266) and MCP Apps (#2267).

## Why this exists

The five phases before this gave the canvas a quiet face, a way to zoom into a span, an identity for
every resource, two shapes built for security incidents, and a way to render itself inside somebody
else's tool. What is left is the gap between a card that *shows* a responder something and a card
that lets them *act on it*.

Five gaps remain, and they share a shape. In each, the canvas already knows the thing the responder
needs and declines to say it or to let them use it.

- **Two responders never see the same wall.** Layout lives in each browser, so "look at the third
  card" means nothing in a shared incident.
- **A source outage reads as an absence of data.** The platform knows the difference between "the
  source refused" and "the window was empty" and prints the same sentence for both.
- **"No data in this window" is a dead end.** The two things a responder would do next both already
  exist as mechanisms, and neither is offered.
- **A twenty-card incident is unreadable.** Every card claims full size whether or not anyone is
  looking at it.
- **A chart tells a screen reader nothing.** The generic label survives on exactly the cards that
  phases 2 and 4 did not reach.

None of these is a new capability. Each is the canvas saying out loud something it already knows.

## What was cut, and why it is not a scheduling decision

**Clickable markers and thresholds are cut.** §8 asks for a deploy marker that jumps to its timeline
event and a threshold that opens its alert rule. Research R2 establishes three things against the
source:

1. **Nothing in production emits a marker or a threshold.** The planner's chart arm returns series
   and nothing else; the only marker data anywhere is two end-to-end fixtures. Making them clickable
   would ship nothing a responder could ever see.
2. **There is no alert-rule surface to open.** Searching the whole repository for an alert rule
   returns nothing. The threshold half has no target at all.
3. It is the **only** item of the six that would reopen a closed widget contract, because a marker
   is `{t, label, kind?}` and the validator closes it, so a sequence number to jump to would be a
   validation error rather than an ignored field.

It is two features wearing one bullet point: produce markers from real reads, then make them
interactive. The first has to exist before the second means anything.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Two responders see the same wall (Priority: P1)

An incident commander arranges the canvas so the failing service's cards sit together, and shares
that arrangement. Everyone who has not arranged their own view sees it. A responder who *has*
arranged theirs keeps it, and can take the shared one whenever they choose.

**Why this priority**: it is the only item that changes what a shared incident *is*. The rest
improve a card; this makes the canvas something several people can point at.

**This reverses a stated product decision, deliberately.** Three state modules say in their headers
that a layout is "how one person likes to look at the room, not a fact about the incident". That is
right about a layout somebody chose for themselves, and the design keeps it true: the shared
arrangement is **an offer, never an imposition**. A viewer's own arrangement always wins until they
take the shared one, and nothing overwrites a view somebody is actively using.

**Acceptance Scenarios**:

1. **Given** a responder who has never rearranged their wall, **When** a commander shares an
   arrangement, **Then** that responder's canvas adopts it.
2. **Given** a responder who has rearranged their own wall, **When** an arrangement is shared,
   **Then** their view is unchanged and they are offered the shared one.
3. **Given** a shared arrangement, **When** a responder takes it and then rearranges again, **Then**
   their own view wins again.
4. **Given** two commanders sharing in quick succession, **When** both land, **Then** the later one
   is what the room sees, and neither append fails.
5. **Given** an incident with no shared arrangement, **When** anyone opens it, **Then** nothing
   changes from today.

---

### User Story 2 - An outage does not read as silence (Priority: P1)

A source refuses a read. The card says the source could not be reached, and which one, rather than
reporting that there was no data in the window.

**Why this priority**: it is the only gap of the five where the current wording is actively
misleading. During an incident, "nothing is happening" and "we cannot see" lead to opposite
decisions, and the platform already knows which one is true.

**Acceptance Scenarios**:

1. **Given** a read whose source was unavailable, **When** the card renders, **Then** it says so and
   names what the provider reported.
2. **Given** a read that succeeded and found nothing in the window, **When** the card renders,
   **Then** it says the window was empty, as today.
3. **Given** a card restored from the timeline with no plugin-call record, **When** it renders,
   **Then** it falls back to today's wording rather than guessing which case it is.

---

### User Story 3 - An empty card offers the next step (Priority: P2)

A card reports nothing for the selected window. Instead of a full stop it offers the two things a
responder would actually do: widen to the incident window, or ask Beacon why.

**Acceptance Scenarios**:

1. **Given** an empty card, **When** the responder chooses to widen, **Then** the canvas window
   becomes the incident window and every query-backed card re-reads.
2. **Given** an empty card, **When** the responder asks Beacon, **Then** the composer is prefilled
   with a reference to that card and nothing is sent.
3. **Given** a card that failed rather than came back empty, **When** it renders, **Then** it offers
   what suits a failure, not "widen the window".

---

### User Story 4 - Twenty cards stay readable (Priority: P3)

A long incident has accumulated twenty cards. The responder switches the wall to compact, sees the
shape of all of them at once, and switches back. A card they had explicitly resized keeps its size.

**Acceptance Scenarios**:

1. **Given** a wall in compact mode, **When** it renders, **Then** cards are narrower and shorter
   and the wall fits more of them.
2. **Given** a card the viewer explicitly resized, **When** compact mode is on, **Then** that card
   keeps the size they chose, because an explicit choice outranks a global preference.
3. **Given** a density choice, **When** the responder returns later, **Then** it is remembered for
   them and for nobody else.

---

### User Story 5 - A chart describes itself (Priority: P2)

A responder using a screen reader hears what a chart shows: what it is of, its range, and what it is
doing now. Not "time series chart".

**Acceptance Scenarios**:

1. **Given** a chart with data, **When** it is read, **Then** the description names the series, the
   low and high, and the latest value with its unit.
2. **Given** a brushable chart, **When** it is read, **Then** the instructions that let somebody
   operate the brush by keyboard are still its name, and the data summary is a description rather
   than stacked into that name.
3. **Given** a card with no data, **When** it is read, **Then** it says so rather than describing an
   empty range.

## Requirements *(mandatory)*

- **FR-001**: A responder may share their arrangement of the canvas with the room. It is recorded on
  the incident timeline as a human-authored event, attributable like every other.
- **FR-002**: Sharing is an explicit act, not a consequence of dragging. A shared wall must not
  twitch while somebody is still arranging it, and a per-drag write would burn an incident sequence
  number and contend with chat for it.
- **FR-003**: A viewer's own arrangement always wins. The shared one is offered and never imposed,
  and taking it is a choice the viewer makes.
- **FR-004**: **`canvas.layout.saved` is human-only.** The append route is default-allow for any
  type not on the human-only list, and the widget mutation guard does not watch that route at all,
  so without this an edge agent joined on a share link could rearrange every responder's wall. A
  test asserts an edge principal is refused.
- **FR-005**: A card distinguishes a source that could not be read from a window that was empty, and
  names what the provider reported. Where the record does not say which, it does not guess.
- **FR-006**: The card keeps exactly one freshness claim. This is a better word for a state that
  exists, not a second badge beside it.
- **FR-007**: An empty card offers widening to the incident window and asking Beacon. A failed card
  offers what suits a failure.
- **FR-008**: The wall has a compact mode, remembered per viewer, and a card the viewer explicitly
  resized keeps that size.
- **FR-009**: Every chart and map carries a generated description of its data. On a card whose label
  is keyboard instructions, the summary is a description and does not displace them.
- **FR-010**: No widget contract changes, so no regenerated snapshot and no drift test. No new
  `libs/warroom-ui/src/api` function, so no Edge proxy allow-list row: the shared arrangement reuses
  the already-allow-listed event append.

### Out of scope

- Clickable markers and thresholds, for the three reasons above.
- Producing deploy or alert markers from real reads. That is the feature that would have to come
  first, and it is its own.
- Sharing the time window, the hidden set, or per-widget zoom. Only the arrangement is shared; the
  other three stay per viewer, and the reasons their headers give still hold for them.

## Success Criteria *(mandatory)*

- **SC-001**: Two responders in one incident can be looking at the same wall, and neither had to
  give up their own view to get there.
- **SC-002**: A responder can tell an outage from an empty window without opening the info panel.
- **SC-003**: An empty card leads somewhere.
- **SC-004**: A twenty-card wall fits on a screen.
- **SC-005**: A chart read aloud conveys its shape.
- **SC-006**: An edge principal cannot change what anybody else sees.
