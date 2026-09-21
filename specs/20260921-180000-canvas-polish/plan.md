# Implementation Plan: the canvas answers back

**Branch**: `20260921-180000-canvas-polish` | **Spec**: `spec.md` | **Research**: `research.md`
**Status**: revised after the senior design review, which returned three must-fix findings and
split the feature.
**Input**: §8 of `specs/20260921-widget-review/review.md`, corrected by research R1 to R9.

## Summary

Four closing items: one honesty fix (an outage must not read as silence) and three that finish jobs
phases 1 to 4 started (empty states that lead somewhere, a compact wall, charts that describe
themselves).

**No widget contract, no server route, no timeline event, no API function, no allow-list row.**
Every decision added is a pure function beside its own test, in a runner CI actually runs.

## What the reviews changed

The origin review's §8 was wrong on three points here; my own first plan was then wrong on three
more, two of which the design review caught.

| Claim | What the source says |
|---|---|
| Surface `partial` instead of a truncated series | A truncated series is **never rendered**: `partial` short-circuits before shaping, so it means no data at all, and phase 1 already shows it in the info panel. The real bug is that an outage and an empty window print the same sentence. |
| Charts are `role="img"` with a generic label | Brushable charts are **`role="group"`** with real keyboard instructions since phase 2, and phase 4's topology card already generates a description. |
| Density is one data attribute | True for widths; chart and graph **heights feed the `viewBox`**, so no CSS route exists. Only the body-props hop is new, since the chart's height is already a prop. |
| Markers are drawn but not clickable | The threshold half has **no target at all**, and a marker's contract is closed so a jump target is a validation error. **My first draft's lead reason was false**: an edge agent *can* emit markers. Cut stands on the other two. |
| Listing the event type makes layout human-only | **Insufficient.** It stops a share-link guest and not an API key, the documented headless credential, which can already write every human-only type. A product call, not a line of code. |
| A viewer's own arrangement always wins | **Unimplementable as written.** Storage cannot tell "never arranged" from "deliberately reset". |

The last two are why the shared wall is now its own feature.

## Technical Context

**New dependencies**: none.
**Testing**: Jest per project. `libs/warroom-ui` runs in node with `react-dom/server` and **no
jsdom**, so every new decision is a pure function beside its own test, the shape `status.ts` and
`viz/brush.ts` already use. Playwright does not run in CI on any branch, so nothing here depends on
it for cover; the end-to-end pass is a screenshot record, not a gate.
**Constitution gates**: no new external integration, no new event type, no guardrail touched.

## Phase ordering

Each phase is independent and leaves the tree green.

### Phase 1 — an outage is not silence

`libs/warroom-ui/src/widgets/status.ts` and the card's empty line.

A refinement of the existing `no-data` state's wording when the render's plugin calls report the
source was unavailable, carrying the provider's own message. **Not a second badge**: the file's
header insists on exactly one claim per card.

`statusOf` already takes the whole widget and `lastRender.provenance` is on it, populated even on
the no-data branch, so this really is a pure function there. It degrades honestly: a
timeline-projected card has no plugin calls and keeps today's wording.

**The signal is `pluginCalls[].partial`, not the message text.** The empty-window case carries a
message too, so sniffing the string would be fragile. The message says *what the provider reported*;
the flag decides *which sentence*.

### Phase 2 — the empty state leads somewhere

`libs/warroom-ui`, and one prop through **two** call sites (the web war-room page and the Edge
panel's incident page; the demo wizard is a child passed through, not a caller).

"Ask Beacon" is a store call and costs nothing. "Widen to the incident window" needs the canvas
window setter, which the page owns and the panel has never received.

**The offer is conditional**: the incident window is the default, so on an un-narrowed canvas
widening to it would change nothing and the offer must not appear. A failed card gets what suits a
failure rather than an offer to widen.

### Phase 3 — the compact wall

CSS for widths against the `[data-span]` precedent in the same stylesheet, since the flex basis is
an inline style and a variant needs `!important`.

For heights there is no CSS route, because the value feeds the `viewBox` and scaling would shrink
the text rather than re-lay out the chart. The chart's height is **already a prop**; what is new is
the `WidgetBodyProps` hop and the topology body's hard-coded height.

A card the viewer explicitly resized keeps its size. Persistence copies the sibling state modules
with a single global key, because density belongs to the person rather than the incident.

### Phase 4 — charts that describe themselves

A pure `describeSeries` beside its own test, using the already-exported value formatter. Applied to
the time series and the world map; the topology card already does this.

On a brushable chart the keyboard instructions stay the accessible name. An SVG `<desc>` child is
the simpler mechanism than a generated `aria-describedby` id, and maps to the accessible
description.

### Phase 5 — verification

Unit suites, typecheck, a Playwright screenshot pass in both themes, and the record.

## Risks, and what is done about each

| Risk | Response |
|---|---|
| The outage wording guesses when the record cannot say. | Falls back to today's sentence; asserted for a timeline-projected card. |
| An implementer discriminates on the message string. | The spec names the flag as the discriminator and says why the message is not one. |
| A second badge breaks the one-claim rule. | It is a better label on an existing state. |
| "Widen" offers to change nothing. | Conditional on the window not already being the incident window; asserted. |
| Compact mode overrides a deliberate resize. | The explicit per-card size wins; asserted. |
| A new API function would need an allow-list row. | None is added. |
| Losing the keyboard instructions to a data summary. | The summary is a description, not the name. |

## Constitution check

- **Security first-class**: nothing here writes, and no new surface is exposed. The one item that
  carried a security decision left the feature precisely so it could get its own answer.
- **Human in the loop / suggest only**: untouched. Nothing added approves, executes or changes
  incident state.
- **Event-sourced truth**: untouched. No new event type; every change is presentational or
  per-viewer.
- **Test-backed delivery**: every decision is a pure function with a test in a runner CI runs, which
  is written into the success criteria rather than assumed.
