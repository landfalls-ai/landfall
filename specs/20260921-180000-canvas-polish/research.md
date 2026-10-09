# Research: the canvas answers back

**Revision, after the senior design review (constitution v1.3.0).** That gate returned three
must-fix findings and eight lesser ones, and two of the three were errors in THIS document. The
security claim below was insufficient rather than wrong: listing the event type protects against a
share-link guest and NOT against the two machine principals that also reach the route. And the cut's
lead justification was simply false: an edge agent can emit chart markers today. Both are corrected
in place and marked. The shared-layout item has been split out of this feature as a result; see R8.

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

**There are four per-viewer keys, not one**: `canvasLayout`, `canvasView` (window and live
interval), `canvasHidden`, `canvasOverrides` (per-widget zoom). **Three of the four** carry a
`scope` segment because layout is per sub-investigation; `canvasView` does not (`canvasView.ts:26`
is `viewKey(slug, incident)`, two segments). The first draft said all four.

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
- **The fold precedent exists**, though not the location: `libs/widget-catalog/src/project.ts:115`'s
  `pinnedWidgetSeqs` is last-writer-wins over the timeline in ten lines, but that package is
  dependency-free and browser-safe and `CanvasLayout` lives in `warroom-ui`, with the dependency
  running warroom-ui → widget-catalog. A shared-layout fold belongs in `warroom-ui` unless the shape
  moves, which is its own decision.
- **And it needs no new threading at all.** `CanvasPanel` has exactly **two** call sites (the web
  war-room page and the Edge panel's incident page; the demo wizard is a child passed through
  `extra`, not a caller), and **both already pass `events`**. The first draft said three pages.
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

**Correction, from the design review: listing the type is NOT sufficient, and the first draft of
this section claimed closure it does not achieve.**

The chain holds as far as it goes. The controller really is default-allow, `HUMAN_ONLY_EVENT_TYPES`
really is six types, and a share-link guest really does carry `edge`, so the check catches that
case. But `req.user?.edge` is not the set of machine principals:

1. **An API key carries no `edge` claim at all.**
   `apps/core-api/src/onboarding/session-auth.guard.ts:128-137` builds the user from `verifyApiKey`,
   and `apps/core-api/src/api-keys/api-key-verifier.ts:69-78` returns `kind: 'member'` with
   `issuer: 'api-key'`. The docs site describes an API key as the credential for "a CI job, a cron
   job, a headless machine" — precisely the thing this check is meant to exclude. **An API key can
   already POST every existing human-only type**, so this is a pre-existing gap that a shared layout
   would widen from "write an event" to "change what every responder sees".
2. **An Edge-proxied append from a signed-in member also carries no `edge` claim.**
   `apps/edge/src/daemon/ipc/protocol.ts:147` attaches the org session when signed in, and
   `POST {incident}/events` is allow-listed with an unvalidated body.

So the honest statement is narrower than the first draft's: listing the type closes the share-link
guest path and leaves the machine-credential path open. Whether to close that too is a product
decision with a blast radius beyond this feature — extending the check would start refusing appends
from any API-key automation that writes a human-only type today.

**Decision**: this is raised rather than assumed, and it is the reason the shared layout is no
longer part of this feature. See R8.

### R1c. The design fork worth naming

A write per drag burns an incident sequence number and contends with chat on `expectedSeq`. The
alternatives are debouncing, or an explicit "share this arrangement" action. The explicit action is
better and not merely cheaper: it matches the offer-not-imposition rule, it makes the timeline entry
attributable to a deliberate act, and it avoids a shared wall that twitches while somebody fiddles.

## R2. Markers and thresholds: **nothing in production emits either**

§8: "Markers (deploys, alerts) are drawn but not clickable."

**Correction, from the design review: the first draft said "nothing in production emits either",
and that is false.** The *planner* does not — `widget-plan.ts:158`'s chart arm returns series and
nothing else. But an edge agent can: `libs/edge-consolidation/src/types.ts:77` sets
`EDGE_WIDGET_TYPES = dataOnlyTypes()`, its own test asserts `chart` is among them, and
`validate.ts:109-118` accepts `markers` on a chart, which `bodies.tsx:116` then renders. A coding
agent working in the responder's own repository is in fact the most natural producer of a deploy
marker.

So the cut does not rest on "nobody can emit one". It rests on the two reasons that do survive:

1. **The threshold half has no target whatsoever.** "Open the alert rule's info" assumes an
   alert-rule surface. Searching `libs` and `apps` for one returns **zero hits** outside a vendored
   fixture string. The nearest thing is SLOs, a different concept, not linked to thresholds
   anywhere.
2. **A marker carries nothing that resolves to a timeline event, and the contract is closed.** A
   marker is `{ t, label, kind? }` and `validate.ts:114` closes it, so a `seq` to jump to is a
   validation **error**, not an ignored field. Adding one means the type, the validator, the
   `dataShape`, the example and both regenerated snapshots — the only contract change of the six.
   And an edge-emitted marker has no seq to carry even if the field existed.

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

## R8. Why the shared layout left this feature (new, from the design review)

The review made the case and the evidence supports it. The shared arrangement carries, alone:

- **the only server surface** in the phase,
- **the only security decision**, and one whose honest answer is "a product call with a blast radius
  beyond this feature" rather than a line of code,
- **a client rule that cannot be implemented as specified.** The spec said a viewer's own
  arrangement always wins. But `canvasLayout.ts:67-87`'s `loadLayout` returns the same empty value
  for a missing key as `useCanvasLayout.ts:46`'s `reset()` persists, so **"never arranged" and
  "deliberately reset" are byte-identical**. A viewer who reset their wall on purpose would be
  silently overwritten by the next share. Making the rule real needs three persisted states rather
  than two, plus the sequence number of the arrangement last adopted or dismissed, so that the offer
  means "there is a newer one" instead of "there is one",
- **and the only acceptance criterion CI cannot run.** `.github/workflows/ci.yml` does not run
  Playwright on any branch, and `libs/warroom-ui` tests in node with no jsdom, where
  `loadLayout`'s storage access is caught and returns empty — so every string-render test sees a
  viewer who never arranged. The riskiest behaviour in the phase would have had no automated cover.

The other four items share none of that: no server surface, no new event, no security decision, no
storage ambiguity, and each is a pure function beside its own test. Holding four ready things behind
one unresolved product question is the wrong trade.

**Decision**: the shared arrangement becomes its own feature, specified separately, opening with the
machine-principal question for the operator. This feature ships the four that are ready.

## R9. Smaller corrections from the review, folded in

- **`human-only-events.spec.ts:9` asserts the list equals a hardcoded six-element array.** Any
  addition fails it. That belongs to the split-out feature, recorded here so it is not a surprise.
- **The incident window is the DEFAULT** (`canvasView.ts:24`). So an empty card on an un-narrowed
  canvas would offer to widen to the window it is already showing. The offer must be conditional.
- **Name which signal decides.** `pluginCalls[].partial` decides *which* sentence the card says;
  `w.error` supplies *what the provider reported*. Without saying so an implementer will sniff the
  message string, which is fragile because the empty-window case carries one too.
- **`statusOf` can do it.** Its signature takes the whole `WidgetVM` and `lastRender.provenance` is
  on it, populated even on the no-data branch, so the refinement really is a pure function there.
- **Density: only the body threading is new.** `TimeSeriesChart`'s `height` is *already* a prop; it
  is `GraphBody`'s hard-coded `280` and the `WidgetBodyProps` hop that are not. And there is no
  CSS-only route, because the height feeds the `viewBox`, so scaling would shrink the text rather
  than re-lay out the chart.
- **Accessibility: an SVG `<desc>` child is simpler than `aria-describedby`** and needs no generated
  id, mapping to the accessible description while leaving the instructional label as the name. The
  brushable chart sets `tabIndex={0}`, so a description is announced either way.
