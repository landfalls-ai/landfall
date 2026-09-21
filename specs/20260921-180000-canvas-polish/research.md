# Research: the canvas answers back

Every claim checked against the live source. The origin review's §8 is a list of eleven
improvements written before any of them was attempted; five have since shipped in phases 1 to 5,
and of the six that remain **two rest on a premise that is false** and **one has no target in the
product at all**. Those are recorded here rather than discovered during implementation.

## R1. Shared layout: right idea, wrong artifact, and a real security hole on the way in

§8 says: "reusing the dormant `LayoutCell` artifact in `libs/dashboard-engine/src/artifact`".

**`LayoutCell` is not dormant.** `apps/core-api/src/dashboards/dashboards.service.ts:43` declares
its own copy and `:144` writes one on every dashboard version, which rides
`dashboard.version.created` onto the timeline and is read back by `projectVersion`. It is ignored by
the *renderer*, which is a different thing. Reusing it would mean redefining the meaning of a field
already on the timeline of every existing incident.

**And its shape does not fit.** `LayoutCell` is an absolute grid:

```ts
export interface LayoutCell { widgetId: string; x: number; y: number; w: number; h: number }
```

The wall is not a grid. `libs/warroom-ui/src/warroom/CanvasWall.tsx:182` is a `flex-wrap` div and
the saved shape is already versioned and validated
(`libs/warroom-ui/src/warroom/state/canvasLayout.ts:16`):

```ts
export interface CanvasLayout { v: 1; order: string[]; size: Record<string, CardSize> }
// CardSize = { h?: number; span?: 1 | 2 | 3 }
```

Nothing in the app can consume an `x`/`y`. **Decision**: put `CanvasLayout` on the wire as it is.

**There are four per-viewer keys, not one**, and each carries a `scope` segment because layout is
per sub-investigation, not merely per incident: `canvasLayout`, `canvasView` (window and live
interval), `canvasHidden`, `canvasOverrides` (per-widget zoom).

**This feature reverses a decision three file headers state explicitly.** `canvasLayout.ts:4`:

> "Never sent to the server and never shared: a layout is how one person likes to look at the room,
> not a fact about the incident."

`canvasHidden.ts:3` says the same of a hidden set. That is a product position, not an oversight, and
a spec that quietly contradicts it is worse than one that argues with it. The argument: a layout
one person chose is indeed not a fact about the incident, but *the commander's arrangement of the
wall* is a fact about how the room is looking at it, and "look at the third card" currently means
nothing. So the shared record is **an offer, never an imposition**: a viewer's own arrangement
always wins until they take the shared one.

### R1a. The plumbing is easier than it sounds

- **No event schema to add.** `libs/contracts/src/dto/incidents.ts:12`'s `AppendEventSchema` has
  `type: z.string()` and an unvalidated payload; its own comment says the documented shapes are
  "not a schema actually invoked at the append boundary".
- **The append path exists.** `libs/warroom-ui/src/api/incidents.ts:212`'s `pinWidget` is a
  one-line precedent for a human-authored canvas event.
- **Conflict handling exists.** `hooks/useHumanEvent.ts:29-52` reads the tail seq, appends, and
  retries once on a seq conflict.
- **The fold precedent exists.** `libs/widget-catalog/src/project.ts:115`'s `pinnedWidgetSeqs` is
  last-writer-wins over the timeline in ten lines.
- **No new proxy allow-list row**, because `POST {incident}/events` is already allow-listed
  (`apps/edge/src/daemon/ipc/proxy-allowlist.ts:78`). This is the trap that bit phases 1 and 3, and
  it bites again only if someone invents a dedicated layout route. **Do not.**

### R1b. The mutation guard does NOT cover this route, and that is a hole to close

`libs/contracts/test/agent-no-widget-mutation.spec.ts:14` forbids `reorder`, `order`, `hide`,
`position` and friends — but it asserts over exactly two surfaces, the agent tool input schemas and
the edge contribution builder. **It never looks at the human REST append path.**

And that path is **default-allow**. `apps/core-api/src/incidents/incidents.controller.ts:115`:

```ts
if (req.user?.edge && isHumanOnlyEventType(body.type)) throw new ForbiddenException('human-only event type');
```

Anything not listed in `HUMAN_ONLY_EVENT_TYPES` is permitted to an edge principal — that is,
somebody's coding agent joined on a share link. So a naive implementation lets an agent rewrite
every responder's wall **without tripping the mutation guard at all**, because the guard is not
watching that door.

**Decision, and it is the load-bearing one in this feature**: `canvas.layout.saved` goes into
`HUMAN_ONLY_EVENT_TYPES` in the same change that introduces it, and a test asserts an edge
principal is refused. The guard's spirit is that only a human arranges the wall; this is where that
spirit has to be spelled out for a route the guard cannot see.

### R1c. The design fork worth naming

A write per drag burns an incident sequence number and contends with chat on `expectedSeq`. The
alternatives are debouncing, or an explicit "share this arrangement" action. The explicit action is
better and not merely cheaper: it matches the offer-not-imposition rule, it makes the timeline entry
attributable to a deliberate act, and it avoids a shared wall that twitches while somebody fiddles.

## R2. Markers and thresholds: **nothing in production emits either**

§8: "Markers (deploys, alerts) are drawn but not clickable."

They are drawn *in fixtures*. `libs/dashboard-engine/src/widget-plan/widget-plan.ts:158`'s chart arm
returns series and nothing else. Repo-wide, `markers` appears in exactly four places: the contract,
the validator, the catalogue's illustrative `example`, and the renderer. The only data is two
end-to-end fixtures.

So making markers clickable ships nothing a responder would ever see. It is two features: produce
deploy and alert markers from real reads, then make them interactive.

**And the threshold half has no target whatsoever.** "Open the alert rule's info" assumes an
alert-rule surface. `grep -rn "alertRule|alert_rule|AlertRule"` across `libs` and `apps` returns
**zero hits**. The nearest thing is SLOs, a different concept, not linked to chart thresholds
anywhere.

**It is also the only one of the six that would reopen a closed contract.** A marker is
`{ t, label, kind? }` and `validate.ts:114` closes it, so a `seq` to jump to is a validation error,
not an ignored field: it would mean the type, the validator, the `dataShape`, the example, and both
regenerated snapshots.

**Decision: cut item 5.** Recorded with the evidence so nobody re-proposes it as a small change.
(One thing to keep: `jumpToSeq` is reusable with no prop threading at all, via the zustand store, if
markers ever do get produced.)

## R3. The "partial data" badge: the premise is false, and the real bug is better

§8: "Surface the `partial` flag from `pluginCalls[]` as a 'partial data' badge rather than silently
rendering a truncated series."

**A truncated series is never rendered.** `libs/dashboard-engine/src/host/host.ts:173-176`
short-circuits *before any shaping*:

```ts
if (raw.partial) return fail({ kind: 'partial-data', message: raw.error ?? 'source unavailable' }, provenance);
```

So `partial: true` means no data at all. **And the info panel already shows it** — phase 1 shipped
`⚠ partial` per plugin call (`WidgetInfoPanel.tsx:310`, asserted in its test). §8 predates that.

**The real gap is named in the code's own comment**, `dashboards.service.ts:297`:

> "A refused/unavailable source and an empty window both arrive as `partial-data`; the provider's
> own message rides along so the card can say which."

It does not currently say which. Both render "No data in this window", so **a source outage reads to
a responder as an absence of data** — during an incident, that is the difference between "nothing is
happening" and "we cannot see". That is worth fixing and it is a smaller change than the one
proposed: a refinement inside `statusOf` (`libs/warroom-ui/src/widgets/status.ts:45-83`), whose
header insists on "exactly one state per widget", so this is a better *label*, not a second badge.

Worth recording for the implementation: `pluginCalls` reaches the browser only on the live batched
read. A timeline-projected widget carries a flat provenance with no plugin calls
(`widget-build.service.ts:146`), so the refinement must degrade to today's wording rather than
assume the flag is present.

## R4. Empty states: half free, and the other half is one prop through three pages

The current strings, `libs/warroom-ui/src/widgets/WidgetCard.tsx:92-97`, already carry the advice as
prose: "No data in this window… Try the incident window."

- **"Ask Beacon" is free.** `WidgetMenu.tsx:103-110` is `prefillComposer(widgetReference(widget))`
  plus a room toggle, both store calls reachable from anywhere.
- **"Widen to incident window" is not.** The setter is `canvasView.setWindow`, owned by the *page*;
  `CanvasPanel` never receives it. It needs a prop through three call sites: the web war-room page,
  the Edge panel's incident page, and the demo wizard. `onApplyRange` is the wrong direction (it
  promotes a widget's range to the canvas).

No contract change, no API function, no allow-list row.

## R5. Density: CSS covers widths, heights need threading

Flex basis is an **inline style** (`WidgetCard.tsx` `style={{ flex: flexFor(widget.type) }}`), so a
CSS variant needs `!important` — for which there is precedent in the same stylesheet
(`warroom.css:1596-1603`'s `[data-span]` rules). So widths really are close to "one data attribute".

**Heights are not.** `TimeSeriesChart.tsx:119`'s `height = 220` and `bodies.tsx:566`'s `height = 280`
are baked into the SVG's `height` and `viewBox`; CSS cannot shrink those. A density prop threads
`CanvasWall` → `WidgetCard` → `WidgetBodyProps` → the bodies, which is the same threading
`onBrush`, `slug` and `onEntityHover` each needed in phases 2 and 3: known and bounded, but not free.

One interaction the spec must settle: a viewer who has explicitly resized a card
(`canvasLayout`'s `span`/`h`) should keep that size in compact mode. An explicit choice outranks a
global preference.

Persistence should copy the four sibling state modules, but with a single global key, since density
is a property of the person rather than the incident.

## R6. Chart descriptions: easier than §8 implies, and partly done

§8: "Charts are `role=\"img\"` with a generic label… make the brush keyboard-operable."

The keyboard brush **shipped in phase 2**, and a brushable chart is **no longer `role="img"`** — it
is `role="group"` with a real instructional label (`TimeSeriesChart.tsx:305-306`). The generic label
survives only on the non-brushable case (`'time series chart'`) and on the world map
(`'world map with N placed points'`).

Phase 4 already set the better pattern: the topology card generates
`` `Topology: ${n} resources and ${m} links.` ``. This item is finishing that job.

`fmtValue` is already exported from `TimeSeriesChart.tsx:87`, and the established home for pure
per-card prose is a module beside its own test, as `status.ts`/`status.test.ts` and
`viz/brush.ts`/`viz/brush.test.ts` both do.

One caveat: on the brushable `role="group"` element the instructional label is the accessible
*name* and is load-bearing, so the data summary belongs in a description rather than stacked into
that string.

## R7. Cross-cutting

- **Closed-contract changes**: only the cut item 5 would have needed one. The other five touch no
  widget contract, so no regenerated snapshot and no drift test.
- **New `libs/warroom-ui/src/api` function**: none, provided shared layout reuses
  `appendIncidentEvent`. The allow-list trap that caught phases 1 and 3 stays shut.
- **Already done and not reflected in §8**: the info panel's partial marker, the keyboard brush, the
  graph card's generated label, and the "Try the incident window" prose.
