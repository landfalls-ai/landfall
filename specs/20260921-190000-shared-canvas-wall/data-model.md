# Data Model: a wall two responders can both point at

No new database table and no new migration — the "record" this feature adds is a normal timeline
event, which the existing `IncidentEvent` table already stores generically.

## `canvas.layout.saved` (new human-only timeline event type)

Appended via the existing `POST /o/:slug/incidents/:id/events`, added to
`HUMAN_ONLY_EVENT_TYPES` (`libs/contracts/src/dto/incidents.ts`) alongside its fourteen siblings
(corrected — a prior draft said thirteen). Server-stamped with the acting member's `displayName`
at append time (existing mechanism, no new code — `incidents.service.ts`'s `appendEvent` already
stamps every `isHumanOnlyEventType`).

**Payload** (`CanvasLayoutSavedPayload`, validated at the append boundary by the schema below):

| Field | Type | Notes |
|---|---|---|
| `scope` | `'shared' \| ` a `sub:<id>` string | `^sub:[A-Za-z0-9._:-]{1,100}$` when not literally `'shared'` — the exact scope string `CanvasPanel` already computes, bounded so a malformed value can never be persisted (`research.md` R7). Identifies WHICH wall this arrangement is for; does not identify who shared it (that's `displayName`, stamped server-side), and nothing server-side restricts WHO may write which scope (`research.md` R7 — a stated, not newly-introduced, exposure). |
| `layout` | `CanvasLayoutPayload` (below) | The arrangement itself. |
| `displayName` | `string`, optional | Client value ignored; server overwrites it (existing stamping behavior, matching `chat.message`/every sibling human-only-new-type schema). |

**`CanvasLayoutPayload`** — the wire shape of the existing client-side `CanvasLayout`:

| Field | Type | Bound | Rationale |
|---|---|---|---|
| `v` | `1` (literal) | — | Matches the existing client `CanvasLayout.v`; a future shape change bumps this and the old payload is simply never adopted (no migration needed — it is a projection of live client state, replayable to nothing if ignored). |
| `order` | `string[]` | each 1-100 chars, array ≤ 150 | `MAX_SHARED_LAYOUT_ITEMS` (150), a DEDICATED constant — reusing `MAX_BATCH_WIDGETS` (40) was the first draft's mistake, caught by the senior design review: that constant bounds a request array the caller controls, not how many items a wall can hold, and 40 is BELOW what a real wall already anticipates (`useLiveWidgets.ts`'s own `MAX_LIVE_WIDGETS = 40` caps only the live-refreshed subset, precisely because the wall holds more once pinned/historical/artifact items count — `research.md` R3). Bounds the WALL's item count (widgets + artifacts, `research.md` R6), not widgets alone. |
| `size` | `Record<string, CardSize>` | ≤ 150 keys (same bound, `.refine`) | Mirrors `order`'s bound. Not required to be a subset of `order`'s keys — a viewer who only ever resized (never reordered) has a `size` entry with no corresponding `order` (`research.md` R14; a prior draft claimed the opposite invariant, wrongly). |
| `size[id].h` | `number`, optional | 160-1200 | `CARD_MIN_HEIGHT`/`CARD_MAX_HEIGHT`, moved to `libs/widget-catalog` as the single source — NOT `libs/contracts` as first drafted; `libs/widget-catalog` is the package both `libs/contracts` and `libs/warroom-ui` already declare as a manifest dependency (`research.md` R4). |
| `size[id].span` | `1 \| 2 \| 3`, optional | — | Matches the existing client `CardSize.span` exactly. |

No `RAW_ID_KEYS`/secret-shaped fields; nothing here is redacted. **Corrected — this event DOES
reach an agent's read**: `get_brief`/`get_updates`/`read_timeline` read the events endpoint raw,
and the admission-gate filter an edge/agent viewer's read goes through drops only bookkeeping,
quarantined, and un-admitted-claim rows, none of which this is (`research.md` R8, correcting a
prior draft's opposite claim). The tightened id bound (100, not 200) and the dedicated item cap
(150, chosen rather than borrowed) are both sized with that visibility in mind, not just against
abuse of the append route itself.

## `LayoutAdoption` (new client-side record, `localStorage`, not sent to the server)

Kept beside — not inside — the existing per-viewer `CanvasLayout` record, under its own key
(`landfall.warroom.canvasLayoutAdoption.<slug>.<incident>.<scope>`, following the existing
`layoutKey()` naming convention in the same file).

| Field | Type | Meaning |
|---|---|---|
| `v` | `1` | Schema version, same idiom as every other `warroom` state module. |
| `state` | `'unset' \| 'own' \| 'following'` | See `research.md` R5 for the full transition table. `unset`: never arranged, never decided about a share (any deliberate edit to the wall ends it, and a stored layout under an `unset` record reads as `own`, `research.md` R15). `own`: has a deliberate arrangement (made one, or explicitly kept it over an offered share). `following`: mirrors the shared arrangement and keeps mirroring it until diverged. |
| `seq` | `number` | For `following`: the shared seq currently being mirrored. For `own`: the highest shared seq already seen/dismissed, so only a STRICTLY newer share is offered again. For `unset`: unused (`-1`). |

This is the client-side answer to the spec's "three persisted states, not two" requirement — it is
intentionally a record ABOUT the `CanvasLayout` blob (why it holds what it holds), not a
replacement for it; the blob itself still IS what renders, at all times.

## Behavior notes the senior design review made explicit

- **The sharer transitions to `following` locally, immediately, from the seq their OWN append
  returns** — never from re-reading the fold, and never from comparing identity (none is
  available). Otherwise a sharer would be offered their own share back (`research.md` R5, R10).
- **A share's failure — validation, a stale-seq conflict that survived its retry, or a refused
  write — renders as a visible sentence beside the Share control**, not silently. This is not the
  general `useAppendRoomEvent` swallow (right for a reaction); a deliberate, waited-for action
  needs its error surfaced (`research.md` R11).
- **The Share control itself is hidden when `warRoomHost().canWrite === false`**, the same pattern
  `RoomBar`/`RoomPanel` already use — the first `CanvasPanel`-owned control to consult it
  (`research.md` R12). The server-side 403 is the real boundary either way and predates this
  feature.
- **A fresh viewer may not see a share that predates their session**, on a long-running incident
  where 200+ events separate the last share from this viewer's first open — `CanvasPanel`'s
  `events` prop is a paginated window, not the whole timeline. Stated as a known limit rather than
  solved with a new read route (`research.md` R13); the failure mode is the same safe no-op as "no
  share exists yet."

## Relationships

```
IncidentEvent (existing table)
  └─ type: 'canvas.layout.saved'
       └─ payload.scope  ──┐
                            ├─→ keys the SAME "scope" CanvasPanel already computes
       └─ payload.layout   │    (shared / sub:<id>) — no new concept, reused verbatim
            └─ order/size ─┘

localStorage (per browser, per viewer — never synced, never sent)
  ├─ canvasLayout.<slug>.<incident>.<scope>          (existing key; unchanged shape)
  └─ canvasLayoutAdoption.<slug>.<incident>.<scope>  (NEW key; this feature)
```

A viewer's rendered wall is ALWAYS `canvasLayout.<...>`'s current value. The fold over
`IncidentEvent`s (`latestSharedLayout`) and the adoption record together decide only WHEN that
local value gets silently overwritten with the shared one, and when an offer is shown instead —
never render logic of their own.
