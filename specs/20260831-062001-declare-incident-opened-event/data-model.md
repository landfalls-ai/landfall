# Phase 1 Data Model: Manual Declare Appends `incident.opened`

No schema migration. No new Prisma model, column, or table. This feature changes only *when* an
already-existing, already-modeled event gets appended.

## Entities touched (no shape change)

### `Incident` (`libs/persistence/prisma/schema.prisma:678`)

Existing read-model columns `status`/`severity`/`title` are unchanged in shape. What changes:
after this feature, a `source: 'manual'`-created incident's `status` column is populated as
`"open"` at creation time (via the read-model refresh that already runs on every timeline append)
instead of staying `null` until some later, unrelated event happens to set it.

### `TimelineEvent` (existing table, `timeline_events`)

No schema change. One additional row is written per manually-declared incident, at `seq = 0`:

| Column      | Value                                                              |
|-------------|---------------------------------------------------------------------|
| `tenantId`  | the incident's tenant (same as every other append)                  |
| `incidentId`| the just-created incident's id                                      |
| `seq`       | `0`                                                                  |
| `type`      | `'incident.opened'`                                                  |
| `actorType` | `'human'` (the declaring user is a real person, matching `appendEvent`'s convention — not `'system'`) |
| `actorId`   | the declaring user's id (`actor` param already passed into `create()`) |
| `payload`   | `{}` (empty — no `title`/`status`/`severity` fabricated; see spec FR-005 and Edge Cases) |

### `IncidentState` (`incident-events.ts`, in-memory projection type)

No shape change. Existing `incident.opened` case in `applyEvent` (already implemented, lines
219-226) is what folds this new event — no new fold logic needed:

```ts
case 'incident.opened':
  return {
    ...state,
    title: readString(event.payload, 'title') ?? state.title,     // stays null (empty payload)
    status: readString(event.payload, 'status') ?? 'open',        // becomes 'open'
    severity: readString(event.payload, 'severity') ?? state.severity, // stays null (empty payload)
    number: readInt(event.payload, 'number') ?? state.number,     // unaffected — stamped separately
  };
```

Note: the `number` stamping that already happens for `incident.opened` appends
(`appendEventInTxImpl`, `incidents.service.ts:358-364`: `dto.type === 'incident.opened' ? {
...dto.payload, number: existing.number } : dto.payload`) only applies to appends going through
`appendEventInTxImpl`/`appendEvent`. Since this feature's append happens directly via
`tx.timelineEvent.create()` inside `create()`'s own transaction (see research.md R1), the
implementation MUST stamp `number` into the payload itself at that point (the value is already in
scope as `created.number` from the `tx.incident.create()` call immediately above) — otherwise a
manually-declared incident's `incident.opened` event would carry no `number`, an inconsistency
with every other `incident.opened` append path. This is an implementation detail for `tasks.md`,
not a new requirement — it keeps existing behavior (every `incident.opened` event carries the
incident's number) rather than introducing a new gap.

## State transitions

No new state machine. This feature moves an incident's very first observed state from "no
timeline, implicit undefined status" to "one event, explicit `status: 'open'`" — a strictly
additive change to when the existing `open` state is reached, not a new state.

## Validation rules

None new. The existing `TimelineEvent` unique constraint (`(incident_id, seq)`) already guarantees
no two events can occupy the same slot; appending at `seq: 0` inside the same transaction that
just created the incident is guaranteed to be the first and only write to that incident's
timeline at that point (no concurrent writer can exist for an incident that isn't visible outside
the transaction yet).
