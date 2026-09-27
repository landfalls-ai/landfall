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
| `scope`: 1-120 chars | `z.string().min(1).max(120)` |
| `layout.v === 1` | `z.literal(1)` |
| `layout.order`: ≤ 40 items, each 1-200 chars | `z.array(z.string().min(1).max(200)).max(40)` |
| `layout.size`: ≤ 40 keys | `.refine(...)` on `Object.keys(...).length` |
| `layout.size[id].h`: 160-1200 when present | `z.number().finite().min(160).max(1200).optional()` |
| `layout.size[id].span`: 1, 2, or 3 when present | `z.union([z.literal(1), z.literal(2), z.literal(3)]).optional()` |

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

## Response

The normal `TimelineEventDto` (existing shape): `{ seq, type, occurredAt, payload: { ...stamped
with displayName }, ... }`. A stale `expectedSeq` returns the existing 409, handled by
`useAppendRoomEvent`'s existing single-retry (no new client error handling).

## Read path (existing, unchanged)

`GET /o/:slug/incidents/:id/events` returns this event exactly like every other timeline row — no
new query parameter, no new filter. The client folds it out of the array it already has
(`latestSharedLayout(events, scope)`), the same way `pinnedWidgetSeqs(events)` already folds
`widget.pinned`/`widget.unpinned`.
