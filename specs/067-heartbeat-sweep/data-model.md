# Phase 1 Data Model: Heartbeat Sweep — Silence Opens an Incident, Recovery Appends

## No new Prisma model / no new table

Per research.md R1/R7, a silence episode is represented entirely by an ordinary `Incident` plus
two new `TimelineEvent` types on its timeline — the same "zero schema change beyond the event
vocabulary" shape as feature 040. This feature reads (but does not modify the shape of) the
`Heartbeat` table sibling story #224 introduces (`tenant_id`, `name`, `expected_interval_seconds`,
`grace_seconds`, `last_seen_at`, migration `0030_heartbeats` or next-free — see
`specs/066-tenant-heartbeats/data-model.md`).

## New timeline event types (`libs/self-monitoring`-style new lib: `libs/heartbeat-sweep`)

### `heartbeat.silence.marked`

Appended once, immediately after the incident is created (seq 2, mirroring `selfmon.marked`'s
position after `incident.triggered`/`severity.proposed`). The lookup key for "does this heartbeat
already have an open episode."

| Field | Type | Notes |
|---|---|---|
| `heartbeatId` | string (UUID) | The silent heartbeat's id. |
| `heartbeatName` | string | Denormalized for readability without a join — mirrors `selfmon.marked`'s `alarmName` alongside `alarmKey`. |
| `expectedIntervalSeconds` | number | The configured interval at detection time. |
| `graceSeconds` | number | The configured grace at detection time. |
| `lastSeenAt` | string (ISO 8601) \| null | What the heartbeat's last-seen value was at detection time (`null` if never pinged). |

### `heartbeat.silence.recovered`

Appended when a ping lands for a heartbeat with an open episode (reactive path, R3) or when the
sweep's safety net (R6) finds one no longer silent. **Never** accompanied by a `status.changed`
event (Constitution Principle V) — mirrors `selfmon.alert.recovered`'s exact restraint.

| Field | Type | Notes |
|---|---|---|
| `heartbeatId` | string (UUID) | Matches the episode's `heartbeat.silence.marked.heartbeatId`. |
| `recoveredAt` | string (ISO 8601) | When the qualifying ping (or sweep pass) observed recovery. |
| `detectedBy` | `'ping'` \| `'sweep'` | Provenance — did the reactive hook or the safety net record this (research.md R6)? Informational only; does not change behavior. |

## Episode lookup (query shape, no new index required beyond what already exists)

```sql
SELECT i.id AS incident_id, i.status
FROM timeline_events e
JOIN incidents i ON i.id = e.incident_id
WHERE e.type = 'heartbeat.silence.marked'
  AND e.payload->>'heartbeatId' = $1
ORDER BY i.created_at DESC
LIMIT 1
```

An "open" episode is one where this newest row's incident `status` is `NULL` or not in
`{resolved, closed, archived}` — the identical `CLOSED_STATUSES` constant feature 040 already
defines (`selfmon.service.ts`), reused rather than redefined.

## Sweep decision table

| Heartbeat state | Existing open episode? | Sweep action |
|---|---|---|
| Silent (past interval+grace) | No | Open new incident + `heartbeat.silence.marked` (FR-002) |
| Silent | Yes | No-op — same episode continues (FR-003) |
| Not silent | Yes | Append `heartbeat.silence.recovered` if not already recorded since the last silence detection (R6 safety net) |
| Not silent | No | No-op |

## Coverage reporting additions

Extends the existing per-tenant read surface with heartbeat-sweep-specific fields, following the
exact shape of feature 040's `GET /o/:slug/self-monitoring/coverage` (`lastSweepAt`,
`sweepStale`, `sweepIntervalMs`) — see contracts/heartbeat-sweep.md for the exact endpoint.
