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

Four gaps remain here, and they share a shape. In each, the canvas already knows the thing the
responder needs and declines to say it or to let them use it.

- **A source outage reads as an absence of data.** The platform knows the difference between "the
  source refused" and "the window was empty" and prints the same sentence for both.
- **"No data in this window" is a dead end.** The two things a responder would do next both already
  exist as mechanisms, and neither is offered.
- **A twenty-card incident is unreadable.** Every card claims full size whether or not anyone is
  looking at it.
- **A chart tells a screen reader nothing.** The generic label survives on exactly the cards that
  phases 2 and 4 did not reach.

None of these is a new capability. Each is the canvas saying out loud something it already knows.
None touches a widget contract, a server route, or an event type; each is a pure function beside its
own test.

A fifth gap, **a wall two responders can both point at**, was specified here and has been split into
its own feature. See "What moved out".

## What moved out, and why

**The shared wall is now its own feature.** It was specified here and the design review made the
case for separating it, which the evidence supports. Alone among the five it carries the only server
surface, the only security decision, and the only acceptance criterion this repository's CI cannot
run. It also carried a rule that could not be built as written: the spec said a viewer's own
arrangement always wins, but the storage cannot tell "never arranged" from "deliberately reset to
default", so a viewer who reset their wall on purpose would have been silently overwritten.

And its security question is a product call rather than a line of code. Listing the event type as
human-only stops a share-link guest, and does **not** stop an API key, which the documentation
describes as the credential for a headless machine and which can already write every existing
human-only event type. Closing that would start refusing appends from automation that works today.
That deserves an answer before code, not during it.

The four items here share none of it. Holding them behind one unresolved question is the wrong
trade.

**Clickable markers and thresholds are cut outright.** §8 asks for a deploy marker that jumps to its
timeline event and a threshold that opens its alert rule. Two reasons, both verified:

1. **There is no alert-rule surface to open.** Searching the whole repository returns nothing
   outside a vendored fixture string. The threshold half has no target at all.
2. **A marker carries nothing that resolves to a timeline event, and its contract is closed.** A
   marker is `{t, label, kind?}`, and the validator rejects an unknown key rather than ignoring it,
   so a sequence number to jump to is a validation error. It is the only item of the six that would
   have reopened a widget contract, and an emitted marker would have no sequence to carry even if
   the field existed.

A third reason was offered in the first draft and is **false**, recorded so nobody rests on it: it
is not true that nothing can emit a marker. An edge agent can, because `chart` is among the
data-only types an edge contributor may share and the validator accepts markers on it. A coding
agent in the responder's own repository is in fact the most natural producer of a deploy marker.
The cut stands on the two reasons above.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An outage does not read as silence (Priority: P1)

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

### User Story 2 - An empty card offers the next step (Priority: P2)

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

### User Story 3 - Twenty cards stay readable (Priority: P3)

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

### User Story 4 - A chart describes itself (Priority: P2)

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

- **FR-001**: A card distinguishes a source that could not be read from a window that was empty, and
  names what the provider reported. **`pluginCalls[].partial` decides which sentence; the provider's
  own message supplies what it said.** Stated because the message alone is not a discriminator: the
  empty-window case carries one too, so an implementation that sniffs the string is fragile.
- **FR-002**: Where the record cannot say which case it is, the card does not guess. A widget
  restored from the timeline carries no plugin-call record, so it keeps today's wording.
- **FR-003**: The card keeps exactly one freshness claim. This is a better word for a state that
  already exists, not a second badge beside it, because the file that owns those states insists on
  one claim per card and is right to.
- **FR-004**: An empty card offers widening to the incident window and asking Beacon. A failed card
  offers what suits a failure.
- **FR-005**: The widen offer appears only when it would do something. The incident window is the
  default, so on a canvas nobody has narrowed, offering to widen to it would be offering to change
  nothing.
- **FR-006**: The wall has a compact mode, remembered per viewer and for that viewer only.
- **FR-007**: A card the viewer explicitly resized keeps that size in compact mode. An explicit
  choice outranks a global preference.
- **FR-008**: Every chart and map carries a generated description of its data. On a card whose
  accessible name is keyboard instructions, the summary is a description and does not displace them,
  because trading one accessibility win for another is not a win.
- **FR-009**: No widget contract changes, so no regenerated snapshot and no drift test. No new
  timeline event type and no server route. No new `libs/warroom-ui/src/api` function, so no Edge
  proxy allow-list row: the trap that caught phases 1 and 3 stays shut.

### Out of scope

- The shared wall, now its own feature, opening with the machine-principal question.
- Clickable markers and thresholds, for the two verified reasons above.
- Producing deploy or alert markers from real reads. That is the feature that would have to come
  first, and it is its own.

## Success Criteria *(mandatory)*

- **SC-001**: A responder can tell an outage from an empty window without opening the info panel.
- **SC-002**: An empty card leads somewhere, and never offers an action that would change nothing.
- **SC-003**: A twenty-card wall fits on a screen, without undoing a size anybody chose.
- **SC-004**: A chart read aloud conveys its shape.
- **SC-005**: Every decision added here is a pure function with its own test, so all of it is
  covered by a runner that CI actually runs. This is a criterion because the split-out feature's
  riskiest behaviour is one CI cannot see, and that asymmetry is the reason for the split.
