# Research: a wall two responders can both point at

Every claim below is verified against the live source on `dev` (2026-09-27), not carried forward
from the split-out spec's prose without a re-check.

## R1: What already exists to reuse

**The append route, the conflict-retry hooks, and a fold precedent all exist; nothing new needs
threading.**

- `POST /o/:slug/incidents/:id/events` (`apps/core-api/src/incidents/incidents.controller.ts:106`)
  already refuses a human-only type from an `edge`-claimed principal, stamps the acting member's
  `displayName` at append time for any human-only type (`incidents.service.ts:322`, the same
  mechanism `chat.message` uses, #1305), and validates payload shape by type through
  `ROOM_EVENT_PAYLOAD_SCHEMAS` (`validateRoomEventPayload`, controller:309).
- `libs/warroom-ui/src/warroom/hooks/useAppendRoomEvent.ts` is the right hook for the "Share this
  arrangement" action: cheap, cached-tail `expectedSeq`, one retry on a real 409
  (`isSeqConflict`), re-exports the exact function already used for `chat.reaction`. Its sibling
  `useHumanEvent.ts` GETs the whole timeline before every append and is right for a rare, must-not-
  race action (resolve) — wrong here, since sharing is closer to a reaction in frequency.
- `libs/widget-catalog/src/project.ts`'s `pinnedWidgetSeqs(events)` is the fold precedent: a pure
  function over the raw `events` array, called directly in the PAGE components
  (`WarRoomPage.tsx:347`, `IncidentPage.tsx:211`) and handed down as a prop. `CanvasPanel` already
  receives `events: IncidentEvent[]` as a prop (`CanvasPanel.tsx`'s `CanvasPanelProps`), so a
  `latestSharedLayout(events, scope)` fold needs **no new prop threading at either call site** —
  it can live and run entirely inside `CanvasPanel`.
- `appendIncidentEvent` (`libs/warroom-ui/src/api/incidents.ts:203`) is an EXISTING function.
  Reusing the append route means **no new `libs/warroom-ui/src/api` function, so no new
  `apps/edge/src/daemon/ipc/proxy-allowlist.ts` row** — the standing check phases 1 and 3 caught
  twice.

## R2: The payload schema — where it plugs in without touching the chat feature's own registry

`ROOM_EVENT_PAYLOAD_SCHEMAS` (`libs/contracts/src/dto/room-events.ts:331`) is typed
`satisfies Record<RoomEventType, ZodTypeAny>`, and its own header says `ROOM_EVENT_TYPES` is
"the twelve NEW timeline event types **this feature** adds" (`specs/20260921-101054-...`) — adding
`canvas.layout.saved` to that array would misattribute it to a feature that didn't add it, purely
to get the exhaustiveness check to compile.

**Decision:** a second, small schema map (`CANVAS_LAYOUT_EVENT_PAYLOAD_SCHEMAS`, one entry),
merged into a plain `Record<string, ZodTypeAny>` at the controller's lookup site alongside
`ROOM_EVENT_PAYLOAD_SCHEMAS`. `validateRoomEventPayload`'s own lookup
(`Object.prototype.hasOwnProperty.call(...)`, controller:310) is already keyed by a bare string, so
merging two maps into one lookup object is the only change that function needs — no signature
change, and no risk to the existing feature's own closed union. Established precedent for this
shape (a general `z.object` without `.strict()`, an optional `displayName: DisplayName` field
matching every sibling schema) taken directly from `ContextAttachedPayloadSchema` and
`ChatReactionPayloadSchema` at `room-events.ts:71-126`.

## R3: The size bound

No generic byte-length guard exists anywhere in the append path (`AppendEventSchema.payload` is
`z.record(z.string(), z.unknown())` — deliberately unvalidated at the envelope level, per that
file's own comment). The bound has to come from the payload's own schema, the same way
`libs/widget-catalog/src/validate.ts` bounds `MAX_AUDIT_EVENTS`/`MAX_GRAPH_NODES` — except this is
a zod schema (`libs/contracts`), not a hand-written validator (`libs/widget-catalog`), so the bound
is `z.array(...).max(N)` / a `.refine` on `Object.keys(...).length`, not a hand-rolled `if`.

**N chosen: `MAX_BATCH_WIDGETS` (40)**, re-imported rather than re-picked — it is the existing,
board-tested answer to "how many widgets/cards can plausibly be on one canvas at once"
(`libs/contracts/src/dto/dashboards.ts:26`, the batched-refresh cap). The wall's `order` also
carries artifact ids (confirmed below, R6), so 40 bounds the WALL's item count, not the widget
count specifically — reusing the constant is a size bound, not a claim that every item is a
widget. String ids get the same `.min(1).max(200)` the batch-widgets schema already uses for a
widget id, since a wall's `order` and that route's `widgetIds` are the same kind of string.

## R4: `CARD_MIN_HEIGHT`/`CARD_MAX_HEIGHT` — one source, not two copies

`libs/warroom-ui/src/warroom/state/canvasLayout.ts` currently DEFINES `CARD_MIN_HEIGHT = 160` /
`CARD_MAX_HEIGHT = 1200` locally and exports them for `CanvasWall.tsx`'s resize-grip clamp. The new
payload schema (`libs/contracts`) needs the same two numbers to bound `size[id].h`. `libs/contracts`
is already a dependency of `libs/warroom-ui` (confirmed: `libs/warroom-ui/src/api/warroom.ts` and
four other files already import from `@landfall/contracts`) — the reverse is not true and must not
become true (contracts is the low-level shared lib; warroom-ui is UI). So the constants move to
`libs/contracts`, and `canvasLayout.ts` re-exports them rather than re-declaring them, preserving
its existing export surface for `CanvasWall.tsx` and everything else that already imports them from
there unchanged.

## R5: The adoption rule — three states, as a pure function

The split-out spec named the defect precisely: "a viewer's own arrangement always wins" cannot be
built as first written, because `loadLayout` returns the same empty value for a key that was never
written and one that `reset()` wrote on purpose. Two states (own storage vs. nothing) cannot carry
the fact "I looked at the share and chose to keep my own" — a third, EXPLICIT state is required,
tracked in a record separate from the raw `CanvasLayout` blob itself (the blob stays exactly what
renders; the new record is metadata about *why* it holds what it holds):

```
type AdoptionState = 'unset' | 'own' | 'following'
{ v: 1, state: AdoptionState, seq: number }   // seq: the shared seq this state was set against
```

- **`unset`** (never arranged, never decided about a share): a fresh share is adopted SILENTLY —
  there is nothing of the viewer's own to lose, so this is "starting from what the room already
  agreed on," not an interruption. Transitions to `following`.
- **`following`**: the local layout mirrors the shared one and keeps mirroring it transparently as
  newer shares land, until the viewer manually drags or resizes a card — the one moment "their own
  arrangement always wins" actually has to fire — which transitions to `own` at the currently-
  followed seq (so that exact share is not re-offered, but a future newer one still is).
- **`own`** (arranged their own, or explicitly kept it once already): a share newer than the
  recorded `seq` is **offered**, never auto-applied; taking it copies the shared layout in and sets
  `following`; dismissing it sets `own` at that share's `seq` so the SAME share does not reappear.

Expressed as `decideAdoption({ adoption, sharedSeq }) → { apply, offer, next }`, a pure function
with no storage or React dependency, the same shape `emptyStateActions`/`keepsOwnSize` already
established in the canvas-polish feature — verifiable in the node test runner, which is the only
automated cover this gets (Playwright runs on no branch in CI).

## R6: Interactions already known, verified rather than assumed

- **Dragging prunes hidden cards from a viewer's own order** — confirmed:
  `useCanvasLayout`'s `update()` calls `pruneLayout(next, ids)` only when `ids` is passed
  (`move`/on-save paths do), and `ids` is the currently-VISIBLE set. So a shared arrangement
  omits whatever the sharer had hidden; a receiver who has that card visible keeps it at
  whatever position the fold's "unknown ids append at the end" rule gives it (below).
- **Unknown ids append at the end, identically for everyone**: `applyLayout(ids, layout)`
  (`canvasLayout.ts`) filters `layout.order` to ids present, then appends anything not in that
  order — this is the SAME function the shared layout will be fed through once adopted, so a card
  added to the incident after a share was taken lands last for every viewer who adopts it, with no
  special-casing needed.
- **The wall's order contains artifacts as well as widgets**: `CanvasWall`'s `WallItem[]` is built
  from `[...visible(widgets).map(widgetItem), ...artifacts.map(artifactItem)]` — an `id` is an `id`
  regardless of kind. Sharing the order shares the whole wall's arrangement, not a widget-only one.

## R7: Sub-investigations are shareable too, by not special-casing them

The spec left open "whether a personal sub-investigation's arrangement is shareable at all."
`CanvasPanel`'s `scope` is `sub ? \`sub:${sub.humanActorId}\` : 'shared'` — the scope key already
names WHICH investigation, not WHO is looking at it, and any teammate can already open a sub's
canvas by `?sub=<id>` (confirmed live in `widget-menu.e2e.ts`'s own fixture). So multiple people
already CAN look at the same sub-investigation's wall today; keeping the sharing mechanism scope-
generic (reusing the exact same `scope` string both call sites already compute) costs nothing and
avoids a second, narrower code path. Both `CanvasWall` call sites in `CanvasPanel` get the feature
uniformly, the same way `density` and `cardLayout` were wired into both in canvas-polish.

## R8: Agent-facing surface — confirmed unchanged

- `visibleTo` (`incidents.controller.ts:242`) filters an edge/agent viewer's timeline through
  `agentVisible`/the admission gate, keyed on claim CONTENT (`policy`, quarantine, corroboration) —
  not a hardcoded list of event types. Every existing UI-only human-only type (`widget.pinned`,
  `chat.reaction`, …) already passes through unfiltered by type; `canvas.layout.saved` carries no
  claim/hypothesis content and needs no new admission-gate wiring, matching how those types are
  handled today.
- The Go CLI drift test (`libs/widget-catalog/test/drift.spec.ts`) tracks **widget types**, not
  timeline event types. No CLI follow-up.
- No MCP tool exposes timeline event types individually; `get_brief`/`read_timeline` pass the
  projected timeline through generically. No agent-facing tool change.

## R9: What the operator's decision (2026-09-27) means for this feature specifically

The blocked decision was answered **no** — an API-key principal is not additionally refused. This
feature therefore inherits the SAME exposure `widget.pinned`/`status.changed`/etc. already carry
today (recorded in `spec.md`'s decision section): a script holding a member's key can write
`canvas.layout.saved`, indistinguishable in the timeline from that member acting at their
keyboard. Nothing in this plan attempts to narrow that — narrowing it would be re-opening a
decision already made, for one event type only, which the spec's own "if no" clause explicitly
rules out as an option ("no third option where the feature is safe and nothing else changes").
