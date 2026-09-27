# Contract: `canvas.layout.saved`

**Route**: `POST /o/:slug/incidents/:id/events` (existing — no new route)
**Envelope**: `AppendEventSchema` (existing, unchanged — `libs/contracts/src/dto/incidents.ts`)

## Request (payload, validated by `CanvasLayoutSavedPayloadSchema`)

```jsonc
{
  "type": "canvas.layout.saved",
  "expectedSeq": 42,
  "payload": {
    "scope": "shared",                 // or "sub:h-dana"
    "layout": {
      "v": 1,
      "order": ["w-5xx", "w-top", "artifact-a1"],
      "size": {
        "w-5xx": { "span": 2 },
        "w-top": { "h": 320 }
      }
    }
    // "displayName" is accepted but ALWAYS overwritten server-side; omit it.
  }
}
```

## Validation (`libs/contracts`, zod)

| Rule | Enforced by |
|---|---|
| `scope`: `'shared'` or `sub:<id>` | `z.union([z.literal('shared'), z.string().regex(/^sub:[A-Za-z0-9._:-]{1,100}$/)])` |
| `layout.v === 1` | `z.literal(1)` |
| `layout.order`: ≤ 150 items, each 1-100 chars | `z.array(z.string().min(1).max(100)).max(MAX_SHARED_LAYOUT_ITEMS)` |
| `layout.size`: ≤ 150 keys | `.refine(...)` on `Object.keys(...).length` |
| `layout.size[id].h`: 160-1200 when present | `z.number().finite().min(CARD_MIN_HEIGHT).max(CARD_MAX_HEIGHT).optional()` |
| `layout.size[id].span`: 1, 2, or 3 when present | `z.union([z.literal(1), z.literal(2), z.literal(3)]).optional()` |

`MAX_SHARED_LAYOUT_ITEMS`/`CARD_MIN_HEIGHT`/`CARD_MAX_HEIGHT` all come from `libs/widget-catalog`
(not `libs/contracts` or a re-picked number) — corrected by the senior design review,
`research.md` R3-R4: reusing `MAX_BATCH_WIDGETS` (40) would have made Share silently fail on any
room with more than forty widgets and artifacts combined, since the wall already anticipates more
than that (`MAX_LIVE_WIDGETS` is a narrower, separate cap on the live-refreshed subset only).

A validation failure returns the existing 400 shape (`{ message, issues }`), same as every other
`ROOM_EVENT_PAYLOAD_SCHEMAS`-validated type.

## Authorization (existing, unchanged)

- Refused with 403 (`human-only event type`) from any principal carrying an `edge` claim
  (share-link guest, edge-joined agent) — the existing check at
  `incidents.controller.ts`'s `appendEvent`, no code change.
- **Allowed** from a plain member session AND from an API-key principal (`kind: 'member'`, no
  `edge` claim) — the operator decision recorded in `spec.md`. Not a new allowance this feature
  introduces; the existing check already allows every human-only type for these two principals,
  and this event type gets no exception.
- **No per-`scope` authorization**: any member may write for any `scope`, including another
  member's `sub:<id>` — an existing property of the append route (`scope` is just a payload
  field), stated rather than newly restricted (`research.md` R7).
- **The Share control is hidden client-side when `canWrite === false`** (a UI politeness match to
  `RoomBar`/`RoomPanel`'s existing pattern, `research.md` R12) — this is NOT the security boundary;
  the server 403 above is, and applies regardless of what the client renders.

## Response

The normal `TimelineEventDto` (existing shape): `{ seq, type, occurredAt, payload: { ...stamped
with displayName }, ... }`. A stale `expectedSeq` returns the existing 409, handled by
`useAppendRoomEvent`'s existing single-retry.

**The client uses this response's `seq` directly** to move its own adoption state to `following`
the instant a share succeeds — not from re-folding the timeline, and not from any authorship
comparison (none is available; `research.md` R5/R10). This is the one place `useAppendRoomEvent`
needed a change: it discarded the appended event before this feature (`research.md` R10);
resolving with it is now load-bearing, not incidental.

**Any failure — a 400 over the size bound, a 403 from a refused principal, or a 409 that failed
its retry — must reach the sharer as a visible sentence**, corrected from the original "no new
client error handling" claim: that was true of the retry MECHANISM, not of whether the result is
rendered. `research.md` R11.

## Read path (existing, unchanged)

`GET /o/:slug/incidents/:id/events` returns this event exactly like every other timeline row — no
new query parameter, no new filter. The client folds it out of the array it already has
(`latestSharedLayout(events, scope)`), the same way `pinnedWidgetSeqs(events)` already folds
`widget.pinned`/`widget.unpinned`.
