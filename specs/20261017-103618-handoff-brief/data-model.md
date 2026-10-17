# Data Model: Handoff Brief

No migration and no new table. Everything is a projection of `timeline_events`, plus one new event type.

## CatchUpView (derived, never stored as truth)

| Field | Type | Notes |
|---|---|---|
| `incidentLabel` | string | `{organization} {number}`, never a raw id (FR-007) |
| `title` | string \| null | incident title from the frame |
| `asOf` | ISO string | the newest event time the frame reflects |
| `asOfSeq` | number | the frame's `asOfSeq` |
| `audience` | `'room' \| 'external'` | `external` drops working theories entirely (FR-005) |
| `known` | CatchUpSection | from `brief.established` |
| `tried` | CatchUpSection | `brief.disproved` + `brief.open[basis=remediation-applied-externally]` |
| `pending` | CatchUpSection | the rest of `brief.open` + `brief.awaitingDecision` + unacknowledged pages + (room only) `brief.workingTheory` marked `unconfirmed` |
| `pagesIncluded` | boolean | false for the agent copy, which cannot see join states |
| `empty` | boolean | true when all three sections have zero items |

**CatchUpSection**: `{ items: CatchUpItem[]; more: number }`. Items are sorted newest first and bounded to 5. `more` is the count that was cut (FR-006).

**CatchUpItem**:

| Field | Type | Notes |
|---|---|---|
| `seq` | number \| null | source event; null for page items |
| `text` | string | one line, max 240 characters, whitespace collapsed |
| `by` | string? | display name |
| `kind` | string | one of `established`, `ruled-out`, `applied`, `suggested`, `decision`, `awaiting-corroboration`, `unacked-page`, `unconfirmed` |

**Determinism**: identical frame input and pages produce an identical view. There are no clock reads; `asOf` comes from the frame.

## `catchup.sent` (new timeline event, server-only)

Written by `oncall-service` through `appendSystemEvent`. The payload:

| Field | Type | Notes |
|---|---|---|
| `moment` | `'handoff' \| 'resolve'` | |
| `triggerKey` | string | `handoff:<handoff idempotencyKey>` or `resolve:<status.changed seq>`; the at-most-once key together with `destination.kind` |
| `destination` | `{kind: 'responder', displayName, responderRef}` \| `{kind: 'room'}` \| `{kind: 'channel', channelLabel}` | `responderRef` is the PagerDuty responder id. That is an external reference, not a Landfall user id, and it is never rendered. |
| `channel` | `'slack' \| 'email' \| 'room' \| 'channel-mirror'` | |
| `outcome` | `'delivered' \| 'simulated' \| 'unreachable' \| 'skipped-synthetic' \| 'failed'` | `delivered` only when comms reported a real send |
| `messageId` | string? | the comms message, when a send was attempted |
| `reason` | string? | for `failed` and `unreachable` |
| `view` | CatchUpView? | present on `destination.kind === 'room'`; this is the room post |
| `reResolution` | boolean? | resolve only (FR-017) |

**Uniqueness**: at most one event per `(triggerKey, destination.kind)`. This is enforced by re-reading the timeline inside the `(incidentId, seq)` conflict loop (research R4 and R5).

## Card dismissal (client-local)

`localStorage["landfall.warroom.catchUpDismissed.<incidentId>"] = "<asOfSeq at dismissal>"`. The card stays dismissed until the member reopens it. Access is wrapped in try/catch; on failure the card simply shows.

## State transitions

```
handoff recorded ─┬─ incoming == outgoing ───────────────────────────────── (nothing)
                  ├─ incident synthetic ──────────────────── catchup.sent{skipped-synthetic}
                  ├─ incident resolved before send ───────────────────────── (nothing)
                  ├─ no reachable channel ─────────────────── catchup.sent{unreachable}
                  └─ draft → approve(rule exception) → send
                         ├─ sent, real ─────────────────────── catchup.sent{delivered}
                         ├─ sent, simulated ────────────────── catchup.sent{simulated}
                         └─ failed ×3 ──────────────────────── catchup.sent{failed}

status.changed → resolved transition (not synthetic)
   ├─ catchup.sent{destination: room, view, reResolution?}
   └─ mirrored channel bound? → draft → approve → send → catchup.sent{destination: channel, outcome}
```
