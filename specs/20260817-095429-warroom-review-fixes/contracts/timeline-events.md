# Contract: human-authored timeline events (this feature)

Endpoint (existing): `POST /o/:slug/incidents/:id/events` with `{ type, expectedSeq, payload }`.

## Accepted from a member session (human principal)

- `status.changed` `{ status: 'resolved' | 'open', note?: string }`
- `widget.pinned` `{ sourceSeq: number }`
- `widget.unpinned` `{ sourceSeq: number }`
- `remediation.applied-externally` `{ sourceSeq: number, note?: string }`

Server stamps `payload.displayName` from the session user (client value overwritten).

## Refused (403) from an edge/guest-scoped principal

The four types above. Body: `{ "message": "human-only event type" }` (a fixed shape). Every other type keeps today's behaviour.

## Optimistic concurrency

Unchanged: `expectedSeq` must equal the next free seq; a stale value yields 409 and the client re-reads and, for a status change, shows "changed by someone else, refreshed".

## Edge contribution kinds

`POST /o/:slug/incidents/:id/edge/contribute` accepts `kind: 'note'` in addition to `finding | query | hypothesis | action | widget`; a `note` is stored as `edge.finding` with `contributionKind: 'note'`.
