# Verification: the canvas answers back (2026-09-21)

Branch `20260921-180000-canvas-polish`, worktree `.claude/worktrees/widget-review`, on `dev`
`d7922862` (phases 1 to 5 of the widget review merged).

## Unit and typecheck

| Suite | Result |
|---|---|
| `libs/warroom-ui` | 81 suites, **647 tests** green. New: `emptyState.test.ts` (6), `viz/describe.test.ts` (11), `state/canvasDensity.test.ts` (9), plus 7 cases added to `status.test.ts`. |
| `apps/web` | 83 green. |
| `apps/edge` | 1035 of 1036. The one failure is `us7-persona-embed`, the uninitialised `landfall-buzz-pack` submodule in this worktree; it passes in CI and is unrelated. The proxy allow-list suite passes and this feature adds no API function. |
| `tsc --noEmit` | clean for warroom-ui, web and edge. |

**Every decision added is a pure function beside its own test.** That is a success criterion rather
than a habit: this library runs in node with `react-dom/server` and no jsdom, and
`.github/workflows/ci.yml` runs Playwright on **no branch**. A rule expressed only inside a
component would have had no automated cover at all.

## What the reviews changed

The origin review's §8 was wrong on three of its six remaining items; my own first plan was then
wrong on three more, two caught by the senior design review.

| Claim | What the source says |
|---|---|
| Surface `partial` rather than "silently rendering a truncated series" | A truncated series is **never rendered**: `partial` short-circuits before shaping, so it means no data at all, and phase 1 already shows it in the info panel. The real bug is that an outage and an empty window print the same sentence. |
| Charts are `role="img"` with a generic label | Brushable charts have been **`role="group"`** with real keyboard instructions since phase 2, and phase 4's topology card already generates a description. |
| Density is one data attribute | True for widths only. Heights feed the `viewBox`, so there is no CSS route. |
| Markers are drawn but not clickable | The threshold half has **no target at all** (no alert-rule surface exists), and a marker's closed contract makes a jump target a validation error. **Cut.** |
| Nothing can emit a marker *(my own first draft)* | **False.** `chart` is among the data-only types an edge contributor may share and the validator accepts markers on it. The cut stands on the other two reasons. |
| Listing the event type makes shared layout human-only *(mine)* | **Insufficient.** It stops a share-link guest and not an API key. Split out; see below. |
| A viewer's own arrangement always wins *(mine)* | **Unimplementable** against storage that cannot tell "never arranged" from "deliberately reset". Split out. |

## Defects avoided, and the reasoning that avoided them

1. **Discriminating an outage on the error message.** Both cases carry one, and the empty-window
   case says so in words. A string test would have silently reclassified an outage as silence the
   first time a provider reworded itself. The `partial` flag decides; the message only supplies text.
2. **Guessing when the record cannot say.** A widget restored from the timeline carries a flat
   provenance with no plugin calls, so it keeps the weaker wording rather than inventing a fact
   about a source. Asserted.
3. **Offering an action that would change nothing.** The incident window is the *default*, so on an
   un-narrowed canvas "widen to the incident window" would have been a button that does nothing.
   Suppressed, and asserted.
4. **Offering a widen to a card that failed or whose source refused.** A wider window does not reach
   a source that would not answer. Those cards get a retry instead.
5. **Trading one accessibility win for another.** The brushable chart's keyboard instructions stay
   its accessible name; the data summary is an SVG `<desc>`, which needs no generated id.
6. **Overruling a specific instruction with a general one.** A card the viewer explicitly resized
   keeps its size in compact mode.

## Known limit, recorded rather than hidden

A viewer who drags a card back to span 1 is indistinguishable from one who never resized it: the
stored shape has no way to mean "deliberately default". That card takes the compact size. It is the
same lossy-default class as the split-out shared wall's adoption rule, and it is exactly why that
feature needs three persisted states rather than two.

## Split out and blocked

**`specs/20260921-190000-shared-canvas-wall/`** — a wall two responders can both point at. Specified
in full, **not scheduled**, blocked on one operator decision:

> Should the human-only event check also refuse an API-key principal?

Listing a `canvas.layout.saved` event as human-only stops a share-link guest and does **not** stop
an API key, which the documentation describes as the credential for a headless machine and which can
already write every existing human-only event type. Closing that would start refusing appends from
automation that works today. There is no third option where the feature is safe and nothing else
changes.

Everything already learned is in that spec so none of it is rediscovered: the wrong artifact, the
scope dimension, the unimplementable adoption rule, the size bound, the two call sites, and the
interactions with hidden cards.

## Not run here (owed)

- **A Playwright screenshot pass.** Worth doing for the record, but it is **not a gate**: that suite
  runs on no branch in CI, which is precisely why every rule in this feature is a unit-tested pure
  function instead.
