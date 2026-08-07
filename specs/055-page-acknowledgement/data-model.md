# Data Model: Page Acknowledgement

This story adds **no new database table and no migration**. It adds one new timeline event
type and extends one existing pure projection.

## New timeline event: `oncall.page.acknowledged`

Appended to the existing incident event log (the same store every `oncall.*`/`comms.*`/etc.
event lives in). Fields:

| Field | Type | Notes |
|---|---|---|
| `responderId` | string | The paged responder who acknowledged — also the event's `actor`. |
| `resolutionSeq` | number | The paging round this acknowledgement applies to (matches feature 028's `pagingIdempotencyKey` shape). |
| `channel` | `'slack' \| 'room'` | Which surface the acknowledgement came through — informational, does not affect idempotency (FR-009/FR-010: both surfaces produce the *same* event type and are mutually idempotent). |
| `at` | ISO timestamp | When the acknowledgement was recorded. |

**Idempotency key** (not a stored field, a query shape): `(incidentId, type='oncall.page.acknowledged', responderId, resolutionSeq)` — existence of a matching event is the single-use guard (research.md R2).

## Extended: `JoinStatus` (`libs/oncall/src/types.ts`)

```
- 'not-joined' | 'joined-present' | 'joined-left'
+ 'not-joined' | 'acknowledged' | 'joined-present' | 'joined-left'
```

`'acknowledged'` is reported only when the responder has an `oncall.page.acknowledged` event for
the *current* `resolutionSeq` AND has no presence-derived join state (i.e., it never overrides
`'joined-present'`/`'joined-left'` — research.md R3). An older round's acknowledgement does not
contribute to this state once the round has advanced (research.md R4).

## Extended: `joinStates()` (`libs/oncall/src/join-state.ts`)

Signature grows from `joinStates(roster, presence)` to `joinStates(roster, presence, acks)` where
`acks` is a small, pre-filtered set (already scoped to the current `resolutionSeq` by the caller)
of responder ids who have acknowledged — kept as plain data input so the function stays pure
(no I/O), matching its existing design.

## New (ephemeral, not persisted): Ack ticket claims

The signed JWT minted for the Slack link (research.md R1) is not a database entity — it is a
bearer credential whose claims are: audience (a dedicated ack-ticket audience string),
`incidentId`, `responderId`, `resolutionSeq`, `exp`. It carries no state of its own; the
timeline event it produces on redemption is the only durable record.
