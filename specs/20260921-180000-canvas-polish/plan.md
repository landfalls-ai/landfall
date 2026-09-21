# Implementation Plan: the canvas answers back

**Branch**: `20260921-180000-canvas-polish` | **Spec**: `spec.md` | **Research**: `research.md`
**Input**: §8 of `specs/20260921-widget-review/review.md`, corrected by research R1 to R7.

## Summary

Five closing items. One shared thing (an arrangement of the wall that a room can point at), one
honesty fix (an outage must not read as silence), and three that finish jobs phases 1 to 4 started:
empty states that lead somewhere, a compact wall, and charts that describe themselves.

No widget contract changes. No new API function, so no Edge proxy allow-list row. One new timeline
event type, which is the only part of this feature with a security dimension.

## What the research changed

| §8 said | What the source says |
|---|---|
| Reuse the dormant `LayoutCell` artifact | It is **not dormant** (written on every dashboard version) and it is an absolute grid, while the wall is a flex wrap ordered by id. Put the existing `CanvasLayout` on the wire instead. |
| Layout is one per-viewer store | **Four** of them, each carrying a sub-investigation scope. Only the arrangement is shared. |
| — | Three state modules **explicitly state** that a layout is not a fact about the incident. This feature argues with that on purpose and keeps it true by making the shared wall an offer. |
| — | **The mutation guard does not watch the human append route, and that route is default-allow.** Without a human-only listing, an edge agent on a share link could rearrange everyone's wall. |
| Markers are drawn but not clickable | **Nothing in production emits one.** No alert-rule surface exists at all. It is also the only item that would reopen a closed contract. Cut. |
| Surface `partial` instead of a truncated series | A truncated series is **never rendered**; `partial` short-circuits to no-data, and phase 1 already shows it in the info panel. The real bug is that an outage and an empty window print the same sentence. |
| Charts are `role="img"` with a generic label | Brushable charts are **`role="group"`** with real instructions since phase 2, and phase 4's topology card already generates a description. This finishes that. |
| Density is one data attribute | True for widths (with `!important`, precedent exists); chart and graph **heights are baked into the SVG** and need a prop threaded. |

## Technical Context

**New dependencies**: none.
**Testing**: Jest per project; `libs/warroom-ui` runs in node with `react-dom/server` and no jsdom,
so every new piece of logic is a pure function beside its own test, the shape `status.ts` and
`viz/brush.ts` already use. Playwright for the shared-wall walkthrough.
**Constitution gates**: no new external integration. The event-sourced principle applies directly:
the arrangement is a projection over an additive, human-authored event, exactly as pins are.

## Phase ordering

### Phase 1 — the shared arrangement, and the door it opens

`libs/contracts`, `apps/core-api`, `libs/widget-catalog`, `libs/warroom-ui`, plus the three pages.

Order matters here: **the human-only listing lands in the same change as the event type**, never
after. A merge that introduces the type without it is a window in which an edge principal can
rewrite every responder's wall.

- `canvas.layout.saved` added to `HUMAN_ONLY_EVENT_TYPES`, with a test asserting an edge principal
  is refused at the controller.
- The payload is the existing `CanvasLayout` (`v`, `order`, `size`), plus the scope it belongs to.
  Not `LayoutCell`.
- A pure `projectSharedLayout(events)` beside `pinnedWidgetSeqs`, last-writer-wins.
- Sharing is an explicit action in the canvas toolbar, reusing `appendIncidentEvent` and the
  existing single-retry conflict hook. No dedicated route, so no allow-list row.
- Adoption rule: a viewer with no saved arrangement of their own follows the shared one; a viewer
  who has arranged their wall is offered it and keeps theirs until they accept.

### Phase 2 — an outage is not silence

`libs/warroom-ui/src/widgets/status.ts`, and the card's empty line.

A refinement of the existing `no-data` state's wording when the render's plugin calls report the
source was unavailable, plus the provider's own message. **Not a second badge**: that file's header
insists on exactly one claim per card and it is right.

Degrades honestly: a timeline-projected card carries no plugin calls, so it keeps today's wording
rather than guessing.

### Phase 3 — the empty state leads somewhere

`libs/warroom-ui`, and one prop through three pages.

"Ask Beacon" is a store call and costs nothing. "Widen to the incident window" needs the canvas
window setter, which the page owns and the panel has never received, so it threads through the web
war-room page, the Edge panel's incident page and the demo wizard. A failed card gets what suits a
failure rather than an offer to widen.

### Phase 4 — the compact wall

CSS for widths, against the `[data-span]` precedent in the same stylesheet, since the flex basis is
an inline style and a variant needs `!important`. A density prop for heights, threaded the way
`onBrush` and `slug` already are.

A card the viewer explicitly resized keeps its size: an explicit choice outranks a global
preference. Persistence copies the sibling state modules with a single global key, because density
belongs to the person rather than the incident.

### Phase 5 — charts that describe themselves

A pure `describeSeries` beside its own test, using the already-exported `fmtValue`. Applied to the
time series and the world map; the topology card already does this.

On a brushable chart the keyboard instructions stay the accessible name and the summary becomes a
description, because displacing those instructions would trade one accessibility win for another.

### Phase 6 — verification

Unit suites, typecheck, the Playwright walkthrough for the shared wall, and the record.

## Risks, and what is done about each

| Risk | Response |
|---|---|
| An edge agent rearranges everyone's wall. | The human-only listing ships in the same change as the event type, with a test at the controller. This is the feature's one real security surface. |
| A shared wall twitches while somebody arranges it. | Sharing is an explicit act, not a drag side effect. |
| Sharing burns incident sequence numbers and contends with chat. | Same answer: one append per deliberate share, not one per drag. |
| A shared arrangement overwrites a view somebody is using. | It is an offer. A viewer's own arrangement always wins until they take it. |
| The outage wording guesses when the record cannot say. | It falls back to today's sentence, asserted by a test for a timeline-projected card. |
| A second badge breaks the one-claim rule. | It is a better label on an existing state, not a new one. |
| Compact mode overrides a deliberate resize. | The explicit per-card size wins, asserted. |
| A new API function would need an allow-list row. | None is added; the arrangement reuses the already-allow-listed event append. The trap that caught phases 1 and 3 stays shut. |

## Constitution check

- **Event-sourced truth**: the arrangement is a projection over an additive human-authored event,
  the same shape as pins. No state is mutated in place.
- **Human in the loop**: strengthened rather than weakened. The one new event type is human-only and
  tested as such, closing a default-allow gap the mutation guard cannot see.
- **Security first-class**: the only new write is human-only, attributable, and carries no data a
  producer supplies; everything else is per-viewer and local.
- **Suggest only**: untouched. Nothing here approves, executes or changes an incident's state.
- **Test-backed delivery**: every new decision is a pure function beside its own test; the shared
  wall gets an end-to-end walkthrough.
