# Contract: `oncall.schedule.resolved` / `oncall.handoff.occurred` timeline events

Both events are appended to the incident timeline via the existing
`IncidentsService.appendSystemEvent` OCC-retry path (system actor,
mirrors every other `oncall.*` append). Both are additive — no existing
`oncall.*` event's shape changes.

## `oncall.schedule.resolved`

Appended by `OnCallService.resolveSchedule()` (mirrors `resolveOnCall()`/
`appendResolvedEvent()`). One event per resolution attempt (a room view or
explicit resolve call) — the latest wins for the "current" projection, every
earlier one is retained for audit (mirrors `oncall.resolved`).

```json
{
  "type": "oncall.schedule.resolved",
  "payload": {
    "lookupSeq": 12,
    "outcome": "resolved",
    "scheduleRef": "PSCHED123",
    "query": "GET /schedules?schedule_ids[]=PSCHED123&since=...&until=...",
    "current": {
      "responders": [{ "responderId": "PUSER1", "displayName": "Jamie Ortiz", "role": "primary", "escalationPolicyRef": "PPOL1", "slackReachable": "unmatched", "provenance": { "lookupSeq": 12, "query": "..." } }],
      "startsAt": "2026-08-08T00:00:00.000Z",
      "endsAt": "2026-08-08T08:00:00.000Z"
    },
    "next": {
      "responders": [{ "responderId": "PUSER2", "displayName": "Priya Nair", "role": "primary", "escalationPolicyRef": "PPOL1", "slackReachable": "unmatched", "provenance": { "lookupSeq": 12, "query": "..." } }],
      "startsAt": "2026-08-08T08:00:00.000Z",
      "endsAt": "2026-08-08T16:00:00.000Z"
    },
    "at": "2026-08-08T05:12:00.000Z"
  }
}
```

- `outcome: "no-coverage"` → `current`/`next` are `null` where PagerDuty
  reports a gap; the event still appends (an honest gap IS a resolution
  result, spec Story 1 Scenario 2) — never omitted.
- `outcome: "lookup-failed"` → `current`/`next` are both `null`, `detail` is
  present with the honest failure reason (credential missing, transport
  error, etc.) — mirrors `oncall.resolved`'s `lookup-failed` shape exactly.

**Guarantees**:
- Never fabricates a responder for a non-`resolved` outcome (mirrors
  `roster.ts`'s "Honesty guard" comment).
- `current`/`next` responders carry the same `OnCallResponder` shape the
  existing roster event uses — no parallel person-shape is introduced.

## `oncall.handoff.occurred`

Appended by the sweep (`OnCallService.sweepHandoffs()`, invoked by
`OncallHandoffSweepProvider`'s periodic tick) exactly once per shift
boundary crossed while the incident was open (spec FR-004).

```json
{
  "type": "oncall.handoff.occurred",
  "payload": {
    "scheduleRef": "PSCHED123",
    "outgoingResponderId": "PUSER1",
    "outgoingDisplayName": "Jamie Ortiz",
    "incomingResponderId": "PUSER2",
    "incomingDisplayName": "Priya Nair",
    "handoffAt": "2026-08-08T08:00:00.000Z",
    "sourceLookupSeq": 12,
    "idempotencyKey": "inc_abc123:PSCHED123:2026-08-08T08:00:00.000Z"
  }
}
```

**Idempotency contract (spec FR-004, SC-003)**: before appending, the sweep
reads the current timeline and checks for an existing
`oncall.handoff.occurred` event whose payload `idempotencyKey` matches; if
found, it does not append again. This is the same pattern
`pagingIdempotencyKey()`/`existingKeys` already uses in
`OnCallService.pageResponders()` — no new idempotency mechanism is
introduced. Combined with the existing OCC-retry append loop (`appendOcc`),
this is safe under concurrent sweep ticks across replicas: a losing replica
retries, re-reads the timeline, sees the key already present, and no-ops.

**Closed-incident guard (spec FR-005)**: the sweep skips any incident whose
`isOpen()` (existing helper, unchanged) returns `false` at sweep time — a
handoff whose boundary is crossed after the incident closes produces no
event.
