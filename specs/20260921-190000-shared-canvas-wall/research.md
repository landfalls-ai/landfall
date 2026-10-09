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

## R1a: A SECOND exhaustive test breaks on addition, found by the senior design review

`apps/core-api/src/incidents/incidents-human-only-events.spec.ts` has its own
`it.each(HUMAN_ONLY_EVENT_TYPES)('%s from a member session passes through', ...)`, built from a
local `validPayload(type)` switch whose `default` returns `{ status: 'resolved' }`. The moment
`canvas.layout.saved` is in the list AND has a payload schema at the controller's lookup site,
that default payload fails validation and this test goes red. Needs its own `case`, alongside the
already-known `libs/contracts/test/human-only-events.spec.ts` update — two files, not one.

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

**Corrected by the senior design review: `MAX_BATCH_WIDGETS` (40) is the WRONG precedent to reuse
here, and reusing it would have shipped a real bug.** `MAX_BATCH_WIDGETS` bounds a REQUEST array
the caller controls (`widgetIds` on the batched-refresh call) — it is not a claim about how many
items a wall can hold. The codebase already anticipates more: `useLiveWidgets.ts`'s
`MAX_LIVE_WIDGETS = 40` caps only the query-backed subset that gets refreshed live, precisely
BECAUSE the wall can hold more than that once pinned, historical and artifact items are counted
(`CanvasWall`'s `WallItem[]` is built from every visible widget **plus** every artifact,
`research.md` R6). Bounding `order`/`size` at 40 would make Share silently useless — a 400,
swallowed by the append hook's fire-and-forget error handling — on any room with more than forty
items, and the failure mode is invisible: the button appears to work.

**Fix: a dedicated `MAX_SHARED_LAYOUT_ITEMS = 150`**, generous enough that a real wall does not
hit it in ordinary use, still a real bound against abuse. Lives in `libs/widget-catalog` (R4 below
explains why that package, not `libs/contracts`, is the right home), so the client can pre-check
against the SAME number before attempting a share (a clear inline refusal beats a round-trip 400).
String ids are bounded at `.max(100)`, not 200 — this repo's actual widget/artifact ids
(`w-5xx`, `edge-widget-<uuid>`, `artifact-<uuid>`) are well under 100 chars; the 200-char figure
in the original draft was carried over from `MAX_BATCH_WIDGETS`'s OWN id bound without checking
whether it fit this payload's actual ids, and a looser bound here is pure downside once this event
also rides into every edge agent's `read_timeline` (R8 below).

## R4: `CARD_MIN_HEIGHT`/`CARD_MAX_HEIGHT` — one source, and `libs/widget-catalog`, not `libs/contracts`

`libs/warroom-ui/src/warroom/state/canvasLayout.ts` currently DEFINES `CARD_MIN_HEIGHT = 160` /
`CARD_MAX_HEIGHT = 1200` locally and exports them for `CanvasWall.tsx`'s resize-grip clamp. The new
payload schema (`libs/contracts`) needs the same two numbers to bound `size[id].h`, so it needs
somewhere both packages can reach without a wrong-direction dependency.

**Corrected by the senior design review**: the original draft said "`libs/contracts` is already a
dependency of `libs/warroom-ui`" and treated that as settling where the constants should live —
true of the CODE (seven files import `@landfall/contracts`), but not of the MANIFEST:
`libs/warroom-ui/package.json` declares no `@landfall/contracts` dependency at all. Not a bug this
feature introduces, but not a foundation to build a NEW cross-package import on either.

**`libs/widget-catalog` is the correct common home**: both `libs/contracts/package.json` and
`libs/warroom-ui/package.json` already declare `@landfall/widget-catalog` as a dependency (checked
directly, not inferred), and it is explicitly documented as "browser-safe, dependency-free" — a
correct fit for two plain numeric constants. `CARD_MIN_HEIGHT`/`CARD_MAX_HEIGHT` (and the new
`MAX_SHARED_LAYOUT_ITEMS`, R3 above) move there (`libs/widget-catalog/src/canvas-layout.ts`, new,
re-exported from its `index.ts`); `canvasLayout.ts` re-exports them rather than re-declaring them,
preserving its existing export surface for `CanvasWall.tsx` and everything else that already
imports them from there — no manifest change needed anywhere, since both consumers already declare
the one dependency this requires.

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
established in the canvas-polish feature.

**Corrected by the senior design review: "Playwright is the only automated cover" is false, and
undersold the test plan.** `libs/warroom-ui/jest.setup.ts` installs a `MemoryStorage` on
`window.localStorage`, and `state/canvasLayout.test.ts` already round-trips through it — this
library's node test runner DOES have working storage. `decideAdoption` is covered as a pure
function regardless (still the right primary test, since it needs no storage or React to run),
but the storage-backed behavior around it — reload keeps `following`, a scope switch reloads the
RIGHT adoption record, a dismissed share does not reappear after a reload — is also unit-testable
and must be covered, not left as an untested assumption.

**One comparison rule, not a per-branch decision, closes three gaps the first draft left open**
(all found by the senior design review): what happens when no share is visible yet
(`sharedSeq === null`, true on first render before events have loaded, and true forever in a room
nobody has shared into), and what happens when the visible share is NO NEWER than what this viewer
has already acted on (`sharedSeq <= adoption.seq`, possible after a cache reset or a scope switch
reloading a shorter history). Both must be safe no-ops in EVERY state, including `following` — a
`following` viewer must not be "un-followed" by a momentarily stale read. The rule collapses to one
guard used identically in all three states: **only `sharedSeq !== null && sharedSeq > adoption.seq`
triggers anything; everything else changes nothing.**

**The sharer must not be offered their own share back — found by the senior design review, and the
obvious local fix does not work with the hook the first draft picked.** `decideAdoption` takes no
author input, so a sharer whose own adoption state is `own` (they just dragged) would see
`sharedSeq > adoption.seq` fire the offer branch about their OWN click: *"<their own name> shared a
new arrangement."* Comparing authorship is not available either — `libs/warroom-ui`'s host carries
no viewer identity at all. The fix does not need identity: **`share()` uses the SEQ the append
call itself returns** to set the adoption record to `following` at that exact seq, immediately,
client-side, the instant the write succeeds — no round trip through the fold, no author check
needed. This requires `useAppendRoomEvent`'s append to actually resolve with the appended event
(today it discards it, R11 below), which is the one change needed to make this possible.

## R6: Interactions already known, verified rather than assumed

- **Dragging prunes hidden cards from a viewer's own order** — confirmed, and narrower than the
  first draft said: only `move` passes `ids` into `update()`'s `pruneLayout(next, ids)`; `resize`
  and `reset` do not. So it is specifically a REORDER that prunes, not "dragging" broadly (a
  resize-only interaction leaves stale hidden ids in `order` until the next reorder). The
  conclusion still holds: a shared arrangement omits whatever the sharer had hidden, because
  sharing happens from a `move`-pruned `order`.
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

**Flagged by the senior design review: this argument settles a READ question, not the WRITE
question it was used to answer.** "Any teammate can already open a sub's canvas" is true and is
why VIEWING is fine; it says nothing about who may PUBLISH an arrangement for a scope, and the
append route has no per-scope authorization at all — `scope` is just a payload string, so any
member can write `canvas.layout.saved` for `sub:<any other member's id>` today, and a silent
`unset`-viewer adoption (R5) would apply it. This is the same class of exposure as the operator's
own API-key decision (a member can already do a lot in someone else's sub-investigation view via
other human-only types, e.g. `widget.pinned`) rather than a new one this feature invents, but it
should be stated rather than left implicit. `scope` is bounded to `'shared'` or a `sub:<id>` shape
(`^sub:[A-Za-z0-9._:-]{1,100}$`) in the payload schema so at minimum a malformed value can never be
persisted; no further restriction is added, matching the "not this feature's job to re-litigate
who may act on whose behalf" boundary the API-key decision already drew.

## R8: Agent-facing surface — this event DOES reach an agent's read, corrected

**The first draft's central claim here — "this event never reaches an agent tool" — is false, and
the senior design review corrected it against the live source rather than the plan's prose.**
`incidents.controller.ts` states outright that `get_brief`/`get_updates`/`read_timeline` all read
the events endpoint RAW. `agentVisible` (`apps/core-api/src/vetting/context-filter.ts`) is the
admission-gate filter an edge/agent viewer's read actually goes through, and it drops only
bookkeeping rows, quarantined rows, and un-admitted CLAIM rows — none of which a `canvas.layout.
saved` event is. So **every share rides into every edge agent's timeline read**, worst case
`MAX_SHARED_LAYOUT_ITEMS` (150) × 100-char ids ≈ 15KB of opaque strings per share event, repeated
per share. This is the exact bloat/opaque-payload concern the chat-context feature's own review
already bounded `context.attached`'s refs for (`room-events.ts`'s own header comment) — the size
bound in R3 above is tightened specifically because of this (100-char ids, not 200), and this is
recorded as an accepted characteristic of the feature (an agent sees an opaque layout blob it has
no reason to act on, same as it already sees `widget.pinned`/`widget.unpinned`) rather than a new
admission-gate rule, since nothing here is a claim needing gating.

**Also corrected**: `agentVisible`'s bookkeeping exclusion (`excludeBookkeeping`) IS itself
implemented as a hardcoded type set (`BOOKKEEPING_TYPES`/`GOVERNANCE_EVENT_TYPES`) — the first
draft's "not a hardcoded list of event types" overstated the mechanism. The conclusion is
unaffected: `canvas.layout.saved` is not in either excluded set and needs no new entry, since it
is exactly as agent-visible as every other UI-only human-only type already is.

- The Go CLI drift test (`libs/widget-catalog/test/drift.spec.ts`) tracks **widget types**, not
  timeline event types. No CLI follow-up.
- No MCP tool exposes timeline event types individually; `get_brief`/`read_timeline` pass the
  projected timeline through generically, confirmed above rather than assumed. No agent-facing
  TOOL change (no new tool, no new parameter) — the correction above is about VISIBILITY of the
  existing generic read, not about any new surface.

## R9: What the operator's decision (2026-09-27) means for this feature specifically

The blocked decision was answered **no** — an API-key principal is not additionally refused. This
feature therefore inherits the SAME exposure `widget.pinned`/`status.changed`/etc. already carry
today (recorded in `spec.md`'s decision section): a script holding a member's key can write
`canvas.layout.saved`, indistinguishable in the timeline from that member acting at their
keyboard. Nothing in this plan attempts to narrow that — narrowing it would be re-opening a
decision already made, for one event type only, which the spec's own "if no" clause explicitly
rules out as an option ("no third option where the feature is safe and nothing else changes").

## R10: `useAppendRoomEvent` must resolve with the appended event, not discard it

`appendWithRetry` (`libs/warroom-ui/src/warroom/hooks/useAppendRoomEvent.ts`) currently resolves
`Promise<void>`, discarding `appendIncidentEvent`'s own return value (a `TimelineEvent` carrying
the real server-assigned `seq`) at both the happy-path and the retry-path call. `useAppendRoomEvent`
itself further discards it a second time (`mutation.mutateAsync(...).then(() => undefined, () =>
undefined)`).

This has exactly one production caller today: `RoomPanel.tsx`'s reaction handler,
`void reaction.append('chat.reaction', payload)` — the resolved value is already discarded with
`void` at the call site, so widening the resolved type is safe for it. **Fix**: `appendWithRetry`
resolves with the appended `TimelineEvent`; `useAppendRoomEvent`'s exposed `append` resolves with
`TimelineEvent | undefined` (`undefined` only on a failure that survived the retry, matching its
existing error-swallowing shape for callers that don't care). This is the one change R5's self-
share fix depends on — `share()` reads `.seq` off the resolved value to set `following` locally,
with no need for viewer identity.

## R11: The append error must actually reach the UI for a deliberate write like Share

`useAppendRoomEvent` already exposes a reactive `error: string | null` — the swallow is only on
the RESOLVED PROMISE from `append()`, which fire-and-forget callers (a reaction) rightly ignore.
Sharing is not fire-and-forget: it is a deliberate, waited-for action, and finding 3's silent-
truncation trap becomes a REAL problem specifically because nothing renders that `error` string
today. **Fix, in `CanvasPanel`'s new UI**: render `sharedLayout.error` next to the Share control
whenever it is non-null (the same shape `useHumanEvent`'s callers already use for a resolve/reopen
failure), so a validation 400 (over the size bound), a stale-seq 409 that failed its retry, or a
403 (a guest whose principal changed mid-session) all surface as a visible sentence rather than a
button that appears to have done nothing.

## R12: `canWrite` — a real gap this feature's own control would be the first to hit

`libs/warroom-ui/src/host.ts` exposes `WarRoomHost.canWrite?: boolean`; `RoomPanel.tsx` and
`RoomBar.tsx` both gate their state-changing controls on `warRoomHost().canWrite === false`
(`FR-034`, covered by the cross-component `readOnlyRoom.test.tsx`, "a viewer who cannot write to
the room sees every row, chip and card, and not one control that would change the room's state").
`CanvasPanel` consults `canWrite` NOWHERE today — confirmed by grep, not assumed — so it has
shipped zero write controls of its own so far (pin/unpin, resize, hide are all pre-existing and
apparently never audited against this either, a pre-existing gap this feature does not need to
fix, only not repeat). The new Share button is the first `CanvasPanel`-owned control that writes,
so it is the one that has to consult `canWrite` — hidden when `canWrite === false`, matching the
established pattern exactly.

**The SERVER-side boundary is intact regardless**: `incidents.controller.ts`'s existing
`req.user?.edge && isHumanOnlyEventType(...)` 403 already refuses a share-link guest's write
unconditionally, before this feature exists and unchanged by it. `canWrite` gating is a UI
politeness fix (no doomed button), not a security boundary — the 403 plus R11's visible error are
what make a guest's blocked attempt legible even without it. **Noted, not fixed here**: Edge's own
panel (`apps/edge/src/panel/ui/main.tsx`) never sets `canWrite` at all, so it renders as
`true` for every principal including a guest — a pre-existing gap in Edge's OWN host wiring,
affecting every write control that already exists there, not something this feature introduces or
is scoped to fix.

## R13: A known limit on WHICH shares a fresh viewer can see, stated rather than solved with a new route

`CanvasPanel`'s `events` prop is not the whole timeline: `useIncidentEvents` first-fetches
`EVENTS_PAGE_LIMIT` (200) rows and, from then on, incrementally appends via `sinceSeq` polling.
`latestSharedLayout` can only fold over what is actually in that array. Consequence: a share whose
seq falls OUTSIDE a fresh viewer's first 200-row page — possible only on a long-running incident
that has accumulated 200+ intervening events between the last share and this viewer's first-ever
open of the canvas — is invisible to them until shared again, even though the event genuinely
exists in the log.

Building a dedicated read endpoint to close this would add a server route this feature otherwise
has no need for, widening scope beyond the operator's decision (which addressed the principal
question, not "also add a new read path"). **Decision: state the limit rather than solve it with
new server surface.** The failure mode is exactly the safe no-op R5's comparison rule already
produces for "no share visible" — nothing corrupts, nothing silently overwrites, the viewer simply
does not get an offer for a share that predates their session. Once a viewer's session is open,
every NEW share reaches them reliably via the incremental `sinceSeq` poll. Recorded plainly in
`data-model.md` rather than hidden, the same practice `canvas-polish`'s own known-limit section
established.

Edge does not share this limit — `apps/edge/src/daemon/main.ts`'s mirror handler ignores
`limit`/`beforeSeq` and returns every entry since `sinceSeq` — so web and Edge genuinely differ
here; stated as a fact, not treated as something to unify in this feature.

## R14: Two more corrections from the senior design review, neither changing the design

- **`spec.md`'s motivating story for the three-state adoption rule — "a viewer who reset their
  wall on purpose would be silently overwritten" — is unreachable today.** `CanvasLayoutApi.reset()`
  has no caller anywhere in the repo (confirmed by grep). The three-state design is still correct
  (it is what makes "offer only a NEWER share" and "dismiss without repeat-offering" work at all),
  but its justification is R5's actual mechanism — sharing a room's arrangement without clobbering
  someone who has already diverged — not a Reset button that does not yet exist. If a Reset control
  is ever added, it must set `state: 'own'`, the same as any other divergence.
- **`data-model.md`'s claim "a size entry only exists for an item also nameable in order" is
  false.** `withSize` never touches `order`, and `resize` never prunes (R6 above) — a viewer who
  has only ever resized a card (never reordered) has a `size` entry with an empty `order`. Harmless
  against the schema as written (nothing requires `size`'s keys to be a subset of `order`), but the
  stated invariant was wrong and is removed rather than left to mislead a future reader.

## R15: Two ways a viewer's own wall was still overwritten after shipping (fixed 2026-09-28)

R5 says `unset` means "never arranged", but nothing moved a viewer out of `unset` when they
arranged. Only a `following` viewer's drag or resize changed the record, so a viewer who arranged
their wall before ever following a share stayed `unset`, and the next share replaced their
arrangement with no offer. Walls arranged before #2273 shipped had the same problem, since every
one of them started with no record at all.

- **Every deliberate edit now goes through `afterWallEdit(adoption, edit)`.** An `unset` viewer
  becomes `own` (at seq `-1`, so the next share is offered) on any edit: drag, resize, reset, hide,
  show, pin, unpin. A `following` viewer still becomes `own` only on a drag or resize (the edits a
  share would overwrite); hiding or pinning leaves them following, since a share never touches the
  hidden set or the pins. That asymmetry is deliberate: `unset` is the only state whose silent
  adoption rests on "they have nothing of their own", and any edit ends that.
- **`resolveAdoption(stored, layout)` runs on every load.** A stored layout with an order or a size
  under an `unset` record is a wall the viewer arranged, and is read as `own`. Nothing else writes
  the layout while `unset` (adopting a share moves the record to `following` in the same step), so
  the layout is the proof. The inferred `own` is written down once. A wall where the viewer only
  hid cards, on a build before this fix, is not inferred: a share leaves the hidden set alone, so
  nothing of theirs is lost.
- **A scope switch let one scope's record decide for another.** `useSharedLayout` reloaded the
  record in an effect after `scope` changed, so the render right after the switch held the old
  scope's record while the fold already read the new scope's share, and the decision effect ran on
  that pair. Coming back from a sub-investigation nobody had shared into (`unset`, `-1`) to the
  shared wall, the shared wall's share read as news and was applied over an `own` viewer's wall.
  The record now carries the key it was read for and is re-read during render when the key changes.

Cover: `layoutAdoption.test.ts` (the transition table, both paths through the same storage the
hook uses), `useSharedLayout.test.tsx` (the hook's own `move`, `resize`, `reset` and `noteCurated`
writing the record, for an `unset`, a `following` and an `own` viewer, and the next share then
offered), `CanvasPanel.wallEdits.test.tsx` (the panel's hide, show, show all, pin and unpin
handlers, each selected from the real menu), `CanvasPanel.test.tsx` (first render offers rather
than applies over a stored arrangement, the load-time inference), and five `canvas-share.e2e.ts`
walkthroughs (drag then a share arrives while the room is open; hide through the card's menu then a
share arrives; an untouched wall follows silently; a layout from an older build; a
sub-investigation round trip). Removing any one `claim` from the hook or any one `noteCurated` call
from the panel fails at least one node test; the Playwright file is a record, not a CI gate. Run
against the code before these fixes, the overwrite walkthroughs fail and the untouched-wall case
passes, as it should on both.
