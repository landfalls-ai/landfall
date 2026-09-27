# Data Model: a wall two responders can both point at

No new database table and no new migration — the "record" this feature adds is a normal timeline
event, which the existing `IncidentEvent` table already stores generically.

## `canvas.layout.saved` (new human-only timeline event type)

Appended via the existing `POST /o/:slug/incidents/:id/events`, added to
`HUMAN_ONLY_EVENT_TYPES` (`libs/contracts/src/dto/incidents.ts`) alongside its thirteen siblings.
Server-stamped with the acting member's `displayName` at append time (existing mechanism, no new
code — `incidents.service.ts`'s `appendEvent` already stamps every `isHumanOnlyEventType`).

**Payload** (`CanvasLayoutSavedPayload`, validated at the append boundary by the schema below):

| Field | Type | Notes |
|---|---|---|
| `scope` | `string`, 1-120 chars | `'shared'` or `` `sub:${humanActorId}` `` — the exact scope string `CanvasPanel` already computes. Identifies WHICH wall this arrangement is for; does not identify who shared it (that's `displayName`, stamped server-side). |
| `layout` | `CanvasLayoutPayload` (below) | The arrangement itself. |
| `displayName` | `string`, optional | Client value ignored; server overwrites it (existing stamping behavior, matching `chat.message`/every sibling human-only-new-type schema). |

**`CanvasLayoutPayload`** — the wire shape of the existing client-side `CanvasLayout`:

| Field | Type | Bound | Rationale |
|---|---|---|---|
| `v` | `1` (literal) | — | Matches the existing client `CanvasLayout.v`; a future shape change bumps this and the old payload is simply never adopted (no migration needed — it is a projection of live client state, replayable to nothing if ignored). |
| `order` | `string[]` | each 1-200 chars, array ≤ 40 | `MAX_BATCH_WIDGETS` (40) reused from `libs/contracts/src/dto/dashboards.ts` — the existing, board-tested answer to "how many wall items can plausibly exist at once" (`research.md` R3). Bounds the WALL's item count (widgets + artifacts, `research.md` R6), not widgets alone. |
| `size` | `Record<string, CardSize>` | ≤ 40 keys (same bound, `.refine`) | Mirrors `order`'s bound; a size entry only exists for an item also nameable in `order`. |
| `size[id].h` | `number`, optional | 160-1200 | `CARD_MIN_HEIGHT`/`CARD_MAX_HEIGHT`, moved to `libs/contracts` as the single source (`research.md` R4) so the schema and the client clamp cannot drift. |
| `size[id].span` | `1 \| 2 \| 3`, optional | — | Matches the existing client `CardSize.span` exactly. |

No `RAW_ID_KEYS`/secret-shaped fields; nothing here is redacted or MCP-gateway-relevant (this event
never reaches an agent tool — `research.md` R8).

## `LayoutAdoption` (new client-side record, `localStorage`, not sent to the server)

Kept beside — not inside — the existing per-viewer `CanvasLayout` record, under its own key
(`landfall.warroom.canvasLayoutAdoption.<slug>.<incident>.<scope>`, following the existing
`layoutKey()` naming convention in the same file).

| Field | Type | Meaning |
|---|---|---|
| `v` | `1` | Schema version, same idiom as every other `warroom` state module. |
| `state` | `'unset' \| 'own' \| 'following'` | See `research.md` R5 for the full transition table. `unset`: never arranged, never decided about a share. `own`: has a deliberate arrangement (made one, or explicitly kept it over an offered share). `following`: mirrors the shared arrangement and keeps mirroring it until diverged. |
| `seq` | `number` | For `following`: the shared seq currently being mirrored. For `own`: the highest shared seq already seen/dismissed, so only a STRICTLY newer share is offered again. For `unset`: unused (`-1`). |

This is the client-side answer to the spec's "three persisted states, not two" requirement — it is
intentionally a record ABOUT the `CanvasLayout` blob (why it holds what it holds), not a
replacement for it; the blob itself still IS what renders, at all times.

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
