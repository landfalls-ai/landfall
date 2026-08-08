# Data Model: Writeback — Landfall room link + status into PD incident notes

No new Prisma model and no migration. This feature is entirely event-sourced
on top of the existing incident timeline, reusing two existing event types
as inputs and adding exactly one new, narrow event type as its own output.

## Inputs (existing, unchanged)

### `pagerduty.incident.linked` (story #206)

Already appended by `PagerDutyWebhookService` whenever a PagerDuty incident
becomes linked to a Landfall incident (inbound trigger path) or by story
#214's write-action flow (outbound create path). This feature reads it —
adds no field to it.

Relevant existing shape (unchanged):
```
{
  type: 'pagerduty.incident.linked',
  incidentId: string,      // Landfall incident id
  pdIncidentId: string,    // PagerDuty incident id
  ... (existing fields, untouched)
}
```

### Allow-listed status-affecting events (existing, unchanged)

A fixed subset of already-existing timeline event types (see research.md
R4) — `status.changed`, `incident.resolved`, `incident.closed`. This
feature subscribes to them; it does not modify their shape or emitters.
(`oncall.resolved` is deliberately excluded — it records an on-call roster
lookup outcome, not an incident-status change; see research.md R4.)

### `writeApiToken` (story #214, `060-pd-write-actions`)

The PagerDuty write credential, resolved the same way story #214's
`PagerDutyWriteAdapter` resolves it (feature 041's `SecretsBackend`,
tenant-scoped). This feature reads the same resolved credential; it
introduces no new credential field.

## Output (new)

### `pagerduty.note.mirrored`

One new timeline event type, appended once per note-draft outcome. Mirrors
the shape of feature 028's `oncall.channel.mirrored` event
(`libs/oncall/src/events.ts`).

```
{
  type: 'pagerduty.note.mirrored',
  actor: 'pd-note-mirror',               // system actor, like MIRROR_ACTOR
  pdIncidentId: string,                   // target PD incident id
  kind: 'room-link' | 'status-mirror',    // which story produced this draft
  sourceEventType?: string,               // for 'status-mirror': the
                                           // allow-listed event that
                                           // triggered this draft
  egressMode: 'simulated' | 'real',
  outcome:
    | { status: 'simulated' }
    | { status: 'approval-pending'; proposalId: string }
    | { status: 'sent'; sentAt: string }
    | { status: 'rejected'; proposalId: string }
    | { status: 'failed'; reason: string }   // e.g. 'not-configured',
                                              // 'pd-api-error'
}
```

**Idempotency key**: `(pdIncidentId, kind)` for `room-link` (at most one
ever, per spec FR-002); `(pdIncidentId, kind, sourceEventType, sourceEventSeq)`
for `status-mirror` (at most one per triggering event, per spec FR-003).
Folding the timeline for existing `pagerduty.note.mirrored` events with a
matching key is how the service decides "already drafted" without new
storage — the same pattern `channel-mirror.ts`'s `shouldRefresh` uses.

**No state transitions beyond what `CommsService`'s existing proposal
lifecycle already models** — `approval-pending` → `sent`/`rejected` is the
existing feature-009 draft→approve→send state machine, referenced by
`proposalId`, not re-implemented here.

## Key Entities (from spec.md, restated with concrete shape)

- **PD writeback note** → the `pagerduty.note.mirrored` event above, one
  per draft.
- **Writeback outcome** → the event's `outcome` field.
