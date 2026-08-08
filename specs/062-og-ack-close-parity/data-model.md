# Data Model: Opsgenie ack/close parity (sunset-aware)

No new Prisma model and no migration. Reuses existing tables/events, plus
one new narrow timeline event type.

## Inputs (existing, unchanged)

### `opsgenie_alert_links` (migration `0029`, story #207)

```
{
  id: uuid,
  tenantId: uuid,
  opsgenieAlertId: string,
  incidentId: uuid,
  createdAt: timestamptz
}
```
Unique on `(tenantId, opsgenieAlertId)`. This feature reads it at propose
time (FR-001/FR-003) and at note time (FR-007) — writes nothing to it.

### `remediation.*` timeline events (existing, feature 007/#214 pattern)

Proposal/approval/send provenance for the two new `actionType` values
(`opsgenie.alert.acknowledge`, `opsgenie.alert.close`) rides the existing
event shape unchanged — no new fields, no new event type.

### `writeApiKey` (new field, this feature)

A new, separately-configured field on the existing Opsgenie provider
config, resolved the same way #214's `writeApiToken` is resolved (feature
041's `SecretsBackend`, tenant-scoped). Never read from the same config key
as any existing Opsgenie read credential.

## Output (new)

### `opsgenie.note.linked`

One new timeline event type, appended once per linked Opsgenie alert.

```
{
  type: 'opsgenie.note.linked',
  actor: 'opsgenie-note',
  ogAlertId: string,
  egressMode: 'simulated' | 'real',
  outcome:
    | { status: 'simulated' }
    | { status: 'approval-pending'; proposalId: string }
    | { status: 'sent'; sentAt: string }
    | { status: 'rejected'; proposalId: string }
    | { status: 'failed'; reason: string }
}
```

**Idempotency key**: `ogAlertId` alone (at most one ever per linked alert,
per spec FR-008) — simpler than `061-pd-writeback-notes`'s compound key
because this feature has only one note kind (`room-link`), not two.

## Key Entities (from spec.md, restated with concrete shape)

- **OG action proposal** → the existing `remediation.*` proposal shape,
  `actionType: 'opsgenie.alert.acknowledge' | 'opsgenie.alert.close'`.
- **OG room-link note** → the `opsgenie.note.linked` event above.
