# Phase 1 Data Model: Manual Declare Appends `incident.opened`

No schema migration. No new Prisma model, column, or table. This feature changes only *when* an
already-existing, already-modeled event gets appended, and reuses the existing append pipeline to
do it — see Revision Note at the end for what changed from the first draft.

## Entities touched (no shape change)

### `Incident` (`libs/persistence/prisma/schema.prisma:678`)

Existing read-model columns `status`/`severity`/`title` are unchanged in shape. What changes:
after this feature, a manually-declared incident's `status` column is populated as `"open"` via
the SAME `refreshProjections()` write every other append already triggers — not a special path.

### `TimelineEvent` (existing table, `timeline_events`)

No schema change. One additional row is written per manually-declared incident, at `seq = 0`, via
`appendEventInTx` (not a bare insert — see Revision Note):

| Column      | Value                                                              |
|-------------|---------------------------------------------------------------------|
| `tenantId`  | the incident's tenant (same as every other append)                  |
| `incidentId`| the just-created incident's id                                      |
| `seq`       | `0`                                                                  |
| `type`      | `'incident.opened'`                                                  |
| `actorType` | `'human'` (the declaring user is a real person, matching `appendEvent`'s convention — not `'system'`) |
| `actorId`   | the declaring user's id (`actor` param already passed into `create()`) |
| `payload`   | `{}` at the call site — `appendEventInTxImpl`'s existing `incident.opened` special-case (`dto.type === 'incident.opened' ? { ...dto.payload, number: existing.number } : dto.payload`) auto-stamps `number` in, exactly as it already does for every other `incident.opened` append. No manual stamping needed in this feature's own code, unlike the first draft assumed. |

### `IncidentMetrics` (`libs/persistence/prisma/schema.prisma:740`)

No schema change. Its `status`/`lastSeq` columns are updated by the SAME `refreshProjections()` →
`writeRollup()` call every other append already triggers (`incidents.service.ts`'s
`refreshProjections`, called from inside `appendEventInTxImpl`). This is the mechanism the first
draft's bare-insert approach would have bypassed, leaving this row's `status` `null` forever
despite the timeline having an event — see Revision Note.

### `IncidentState` (`incident-events.ts`, in-memory projection type)

No shape change. Existing `incident.opened` case in `applyEvent` (already implemented) is what
folds this new event — no new fold logic needed:

```ts
case 'incident.opened':
  return {
    ...state,
    title: readString(event.payload, 'title') ?? state.title,     // stays null (empty payload)
    status: readString(event.payload, 'status') ?? 'open',        // becomes 'open'
    severity: readString(event.payload, 'severity') ?? state.severity, // stays null (empty payload)
    number: readInt(event.payload, 'number') ?? state.number,     // auto-stamped by appendEventInTxImpl
  };
```

## The `IncidentsService.create()` return-value wrinkle

`createIncident(tx)` (the closure inside `create()`) currently returns `created`, the row object
from `tx.incident.create(...)`, captured BEFORE any append runs. If the new append happens inside
that same closure — which it must, to stay in the same transaction (FR-003) — `created` is stale
by the time it's returned: its `status` field is still `null` in memory even though
`refreshProjections` (triggered by the append) already updated the actual DB row.

**Resolution**: when the opt-in signal is set, re-read the incident row
(`tx.incident.findUnique({ where: { id: created.id } })`) after the `appendEventInTx` call
completes, and return that fresh row instead of `created`. `create()`'s existing `return
this.toIncidentView(incident, org.name)` then serializes the actually-refreshed data. This is the
only structural change to `createIncident`'s existing control flow beyond the append call itself.

## State transitions

No new state machine. This feature moves an incident's very first observed state from "no
timeline, implicit undefined status" to "one event, explicit `status: 'open'`," reflected
consistently across every read surface (create response, list, state, metrics) — a strictly
additive change to when the existing `open` state is reached and how faithfully it's reported, not
a new state.

## Validation rules

None new. The existing `TimelineEvent` unique constraint (`(incident_id, seq)`) already guarantees
no two events can occupy the same slot. `appendEventInTxImpl`'s own existence check
(`tx.incident.findUnique` inside the same transaction) already handles the "does this incident
exist" case identically to every other append — no new validation needed for this call site.

## Revision Note (senior design review, 2026-08-31)

The first draft of this document specified a bare `tx.timelineEvent.create()` insert and a manual
`number`-stamping step. Both are superseded: the review found the bare insert cannot satisfy
FR-004/SC-003 (the denormalized `status` column and the metrics rollup are populated only by
`refreshProjections`, which a bare insert never triggers), so the design now reuses
`appendEventInTx` — the same call every other timeline write in this codebase already makes —
which provides the refold/rollup-write AND the `number` auto-stamp for free. See `research.md`
R1/R6 and `spec.md`'s Revision Note for the full reasoning.
