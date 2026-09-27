# Tasks: a wall two responders can both point at

**Input**: `specs/20260921-190000-shared-canvas-wall/` (spec, plan, research R1-R14 including the
senior design review's five must-fix findings, data-model, contract, quickstart)
**Tests**: included (constitution VII).

Every pure decision added here gets its own test in the node runner: `libs/warroom-ui` has no
jsdom and Playwright runs on no branch in CI, the same success criterion `canvas-polish` and every
phase before it established.

## Phase 1: The shared numeric bounds move to the right package

- [x] T001 `libs/widget-catalog/src/canvas-layout.ts` (NEW): `CARD_MIN_HEIGHT = 160`,
  `CARD_MAX_HEIGHT = 1200` (moved from `libs/warroom-ui`), `MAX_SHARED_LAYOUT_ITEMS = 150` (new —
  NOT `MAX_BATCH_WIDGETS`, `research.md` R3-R4). Export from `libs/widget-catalog/src/index.ts`.
- [x] T002 `libs/warroom-ui/src/warroom/state/canvasLayout.ts`: import + re-export
  `CARD_MIN_HEIGHT`/`CARD_MAX_HEIGHT` from `@landfall/widget-catalog` instead of declaring them;
  every existing consumer (`CanvasWall.tsx`, `canvasLayout.test.ts`) keeps importing from here
  unchanged. Factor `loadLayout`'s inner parsing into an exported `sanitizeLayout(value: unknown):
  CanvasLayout` so T007's event fold can reuse it on an already-parsed payload object (no
  `JSON.parse` needed there).
- [x] T003 `libs/warroom-ui/src/warroom/state/canvasLayout.test.ts`: update for the re-export (the
  values must be unchanged, 160/1200) and add a case for `sanitizeLayout` called directly.

## Phase 2: The wire contract

- [x] T004 `libs/contracts/src/dto/canvas-layout-event.ts` (NEW): `CanvasLayoutSavedPayloadSchema`
  — `scope: z.union([z.literal('shared'), z.string().regex(/^sub:[A-Za-z0-9._:-]{1,100}$/)])`
  (`research.md` R7), `layout: { v: z.literal(1), order: z.array(z.string().min(1).max(100)).max
  (MAX_SHARED_LAYOUT_ITEMS), size: z.record(...) }` with a `.refine` bounding `size`'s key count to
  the same constant, `size[id].h` bounded by `CARD_MIN_HEIGHT`/`CARD_MAX_HEIGHT`, `span` as
  `1|2|3`, plus `displayName: DisplayName` (matching `ChatReactionPayloadSchema`'s shape, plain
  `z.object`, no `.strict()`). Export `CANVAS_LAYOUT_EVENT_PAYLOAD_SCHEMAS: Record<'canvas.layout.
  saved', ZodTypeAny>` — a SEPARATE map from `ROOM_EVENT_PAYLOAD_SCHEMAS`, never added to
  `ROOM_EVENT_TYPES` (`research.md` R2 — that array is scoped to a different, already-shipped
  feature).
- [x] T005 `libs/contracts/src/dto/incidents.ts`: add `'canvas.layout.saved'` to
  `HUMAN_ONLY_EVENT_TYPES` (fifteenth entry).
- [x] T006 `libs/contracts/test/canvas-layout-event.spec.ts` (NEW): valid payload passes; over-
  bound `order`/`size` (151 entries) fails; an `h` outside 160-1200 fails; a malformed `scope`
  (neither `'shared'` nor `sub:...`) fails; `displayName` is accepted but not required.
- [x] T007 `libs/contracts/test/human-only-events.spec.ts`: update the hardcoded array to fifteen
  elements including `'canvas.layout.saved'`.

## Phase 3: The server merge point (senior design review finding 1)

- [x] T008 `apps/core-api/src/incidents/incidents.controller.ts`: merge
  `CANVAS_LAYOUT_EVENT_PAYLOAD_SCHEMAS` into a `Record<string, ZodTypeAny>` alongside
  `ROOM_EVENT_PAYLOAD_SCHEMAS` at `validateRoomEventPayload`'s lookup — no signature change to that
  function, since its lookup is already a bare-string `hasOwnProperty` probe (`research.md` R2).
- [x] T009 `apps/core-api/src/incidents/incidents-human-only-events.spec.ts`: add
  `case 'canvas.layout.saved': return { scope: 'shared', layout: { v: 1, order: [], size: {} } };`
  to `validPayload` — **the second exhaustive test the plan almost missed** (senior design review
  finding 1). Without this, adding the type to `HUMAN_ONLY_EVENT_TYPES` fails this file's own
  `'%s from a member session passes through'` case for the new type.

## Phase 4: The fold (client, pure)

- [x] T010 `libs/warroom-ui/src/warroom/state/sharedLayout.ts` (NEW): `latestSharedLayout(events,
  scope): { seq: number; layout: CanvasLayout; sharedBy?: string } | null` — the
  `pinnedWidgetSeqs`-shaped fold (`research.md` R1), filtering `type === 'canvas.layout.saved'` AND
  `payload.scope === scope`, keeping the highest `seq`, parsing `payload.layout` through T002's
  `sanitizeLayout` (an already-parsed object, no JSON string). An event with an unparseable or
  missing `layout` is skipped, not thrown on — a hostile or corrupt row must not crash the fold.
- [x] T011 `libs/warroom-ui/src/warroom/state/sharedLayout.test.ts`: multiple shares to the same
  scope (latest wins by seq, not by array position), two different scopes (independent), an event
  of a different type (ignored), a malformed payload (skipped, not thrown).

## Phase 5: The adoption state machine (senior design review findings 2 and 4)

- [x] T012 `libs/warroom-ui/src/warroom/state/layoutAdoption.ts` (NEW): `AdoptionState = 'unset' |
  'own' | 'following'`; `LayoutAdoption { v: 1; state: AdoptionState; seq: number }`;
  `DEFAULT_ADOPTION = { v: 1, state: 'unset', seq: -1 }` (seq `0` is a real seq — `incident.opened`
  occupies it — so `-1` is a safe sentinel, confirmed by the senior design review). `adoptionKey
  (slug, incident, scope)`, `loadAdoption`/`saveAdoption` (the `canvasLayout.ts` idiom, its own
  `localStorage` key — `landfall.warroom.canvasLayoutAdoption.<slug>.<incident>.<scope>`, DATA-
  MODEL.md).
  `decideAdoption({ adoption, sharedSeq }): { apply: boolean; offer: boolean; next: LayoutAdoption
  }` — **one guard used identically across every state** (senior design review finding 4):
  `sharedSeq !== null && sharedSeq > adoption.seq` is the ONLY condition that changes anything;
  everything else (`sharedSeq === null`, or `sharedSeq <= adoption.seq`) is a no-op in EVERY state,
  including `following` (a stale read must never "un-follow" a viewer). When the guard fires:
  `unset` → `apply: true, offer: false, next: following(sharedSeq)` (nothing to lose, start from
  what the room agreed on); `following` → `apply: true, offer: false, next: following(sharedSeq)`
  (keep mirroring transparently); `own` → `apply: false, offer: true, next: adoption` (unchanged —
  the offer itself decides nothing; only an explicit action below does).
  `adoptShared(sharedSeq): LayoutAdoption` → `following(sharedSeq)`. `keepMine(sharedSeq):
  LayoutAdoption` → `own(sharedSeq)` (records this share as seen, so it will not be re-offered).
  `markDiverged(adoption): LayoutAdoption` → if `following`, `own` AT THE SAME seq (so this exact
  share isn't re-offered, but a strictly newer one still is); otherwise unchanged. `justShared
  (sharedSeq): LayoutAdoption` → `following(sharedSeq)`, unconditionally — the sharer's own
  transition (senior design review finding 2), called from `seq`, never from a re-fold or an
  identity check.
- [x] T013 `libs/warroom-ui/src/warroom/state/layoutAdoption.test.ts`: the full transition table —
  `unset`+share→silent apply; `following`+newer→silent re-apply; `following`+same→no-op;
  `following`+`sharedSeq===null`→no-op (does NOT un-follow); `own`+newer→offer only; `own`+same-or-
  older→no-op; `own`+`sharedSeq===null`→no-op; `keepMine` then the same seq is never re-offered but
  a newer one is; `markDiverged` on `following` moves to `own` at the SAME seq; `justShared` moves
  straight to `following` regardless of prior state.

## Phase 6: The append hook must stop discarding what it appends (senior design review finding 2)

- [x] T014 `libs/warroom-ui/src/warroom/hooks/useAppendRoomEvent.ts`: `appendWithRetry` resolves
  with the appended `TimelineEvent` (not `void`) on both the happy path and the retry path;
  `useAppendRoomEvent`'s exposed `append` resolves with `TimelineEvent | undefined` (`undefined`
  only on a failure that survived the retry — same shape, wider payload). The one existing
  production caller (`RoomPanel.tsx`'s `void reaction.append(...)`) already discards the resolved
  value with `void`, so this is safe for it as written.
- [x] T015 `libs/warroom-ui/src/warroom/hooks/useAppendRoomEvent.test.ts`: add an assertion that a
  successful append resolves with the appended event (its `seq` in particular); existing assertions
  (the retry-once behavior, the swallow-on-final-failure) stay green unchanged.

## Phase 7: The hook that ties the fold, the adoption machine, and the write together

- [x] T016 `libs/warroom-ui/src/warroom/hooks/useSharedLayout.ts` (NEW). Wraps `useCanvasLayout`
  (unchanged) plus:
  - Loads/saves `LayoutAdoption` from its own key, reloading on `(slug, incident, scope)` change —
    mirroring `useCanvasLayout`'s own `useEffect(() => setLayout(loadLayout(key)), [key])`, since a
    scope switch (shared ↔ a sub-investigation) must not carry the wrong scope's adoption state
    (`research.md` R5's key-change note).
  - On every `events`/`scope` change: folds `latestSharedLayout(events, scope)`, calls
    `decideAdoption`; when `apply` is true, copies the shared `layout` into the underlying
    `CanvasLayoutApi` (order + size, no `ids` pruning — an adopted arrangement is taken as given)
    and persists the `next` adoption record; when `offer` is true, exposes `{ sharedBy, seq }` as
    `pendingShare` without touching the rendered layout.
  - Wraps `cardLayout.move`/`resize`: on ANY call while `state === 'following'`, calls
    `markDiverged` before delegating — the one moment "the viewer's own arrangement wins" actually
    fires.
  - `share(): Promise<void>` — client-side pre-check against `MAX_SHARED_LAYOUT_ITEMS` (a clear
    local refusal beats a round-trip 400); appends `canvas.layout.saved` with `{ scope, layout: {
    v: 1, order: cardLayout.order(ids), size: cardLayout's full size map } }` via the T014-widened
    append; on success, calls `justShared(event.seq)` and persists it (senior design review finding
    2 — no author check, no re-fold, just the returned seq); on failure, leaves `error` set.
  - `adopt(): void` / `keepMine(): void` — the offer's two explicit actions.
  - Exposes the same `CanvasLayoutApi` shape (`order`, `sizeOf`, `move`, `resize`, `reset`) so
    `<CanvasWall layout={...}>` needs no change, plus `share`, `pending` (share in flight), `error`,
    `pendingShare`, `adopt`, `keepMine`.
- [ ] T017 **Revised while implementing**: no dedicated `useSharedLayout.test.ts`. This package's
  own established precedent (`useComposer.test.ts` tests only that module's PURE exports;
  `useCanvasLayout.ts` — the hook `useSharedLayout` itself wraps — has never had a dedicated test
  file) is to test a hook's PURE logic directly and leave the React wiring (state, effects) to the
  pieces that already own it. `useSharedLayout`'s only logic of its own (deciding, transitioning) is
  T012/T013's `decideAdoption`/`layoutAdoption` and T010/T011's `latestSharedLayout` — both already
  exhaustively covered. Its own body is glue: it has no logic that isn't one of those two modules or
  a pass-through to `useCanvasLayout`/`useAppendRoomEvent`, both already covered. `renderToStaticMarkup`
  (this package's only render tool) does not run effects, so a test of the hook itself would exercise
  none of what makes it more than glue. The scope-switch reload, the divergence-on-drag, the
  successful-share-becomes-following, the over-bound refusal and the server-error surfacing all move
  to T023's Playwright record instead, which is the one place this wiring actually runs.

## Phase 8: The UI

- [x] T018 `libs/warroom-ui/src/warroom/CanvasPanel.tsx`: replace the direct `useCanvasLayout(slug,
  incident, scope)` call with `useSharedLayout(slug, incident, scope, events, ids)`; pass its
  `CanvasLayoutApi`-shaped surface to BOTH `<CanvasWall>` call sites unchanged (`layout={
  sharedLayout}`). Add a Share control to `canvasControls` (the existing `.wr-canvas-controlbar`
  row, beside Compact/Comfortable), **hidden when `warRoomHost().canWrite === false`** — the first
  write control `CanvasPanel` owns, and the first to consult `canWrite` there (senior design review
  finding 5; the server-side 403 is the real boundary regardless). Render `sharedLayout.error`
  beside it when non-null (senior design review finding 2's surfacing half). Render the offer
  (`pendingShare`) as a small dismissible row — "`<sharedBy>` shared a new arrangement — **Use it**
  / **Keep mine**" — styled like `.wr-sub-notice`, with `adopt()`/`keepMine()` wired to its buttons.
- [x] T019 A small `CanvasPanel` test: the Share control is present when `canWrite !== false` and
  absent when `canWrite === false` (mirroring `readOnlyRoom.test.tsx`'s convention for the property,
  scoped to `CanvasPanel`'s own suite rather than folded into that shared cross-component file,
  which has no existing widget/layout fixture scaffolding — noted as a reasonable follow-up, not
  this feature's to force).
- [x] T020 `libs/warroom-ui/src/warroom/warroom.css`: `.wr-share-btn` (the `.wr-toolbar-btn` idiom),
  `.wr-layout-offer` + its two buttons (the `.wr-sub-notice` idiom) — both themes, phone width.

## Phase 9: Verification

- [x] T021 Typecheck and unit suites across `widget-catalog`, `contracts`, `core-api`, `warroom-ui`,
  `web`, `edge`.
- [x] T022 `apps/edge/test/proxy-allowlist.spec.ts`: confirm green with no new row needed — no new
  `libs/warroom-ui/src/api` function (`appendIncidentEvent` is reused, already allow-listed;
  `research.md` R1).
- [x] T023 `apps/web/test/e2e/canvas-share.e2e.ts` (NOT a gate — Playwright runs on no branch in
  CI): the quickstart's two-browser story via two stubbed sessions in one Playwright test (post one
  share event via the stub, assert silent adoption; post a second, assert the offer; assert Keep
  mine dismisses without a repeat offer for the same seq). Both themes.
- [x] T024 `verification.md`, PR to `dev`, squash-merge on green (+ automated review PASS, per this
  program's own established gate). Record the senior design review's five findings and their
  fixes, and the two stated-not-solved limits (the pagination gap, R13; no per-scope write
  authorization, R7) exactly as `data-model.md`/`research.md` already state them, so nothing here
  claims a closure the feature does not have.
