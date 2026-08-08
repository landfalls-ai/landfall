# Data Model: Opsgenie Action Webhook Inbound

## Schema changes (Prisma, additive migration)

### `Organization` (existing model, one new column)

```prisma
model Organization {
  // ...existing fields...

  /// Story #207: SHA-256 hash of the shared secret this organization's Opsgenie
  /// webhook integration presents on every call (custom header), mirroring
  /// `triggerIngestTokenHash`'s hash-at-rest shape. NULL until an admin
  /// (re)issues one. A NULL value must reject every request the same way a
  /// non-matching hash does (fail closed, no distinguishing oracle).
  opsgenieWebhookSecretHash String? @map("opsgenie_webhook_secret_hash")
}
```

### `OpsgenieAlertLink` (new model)

```prisma
/// Derived index (NOT a source of truth — same status as `IncidentMetrics`):
/// which Landfall incident, if any, a given Opsgenie alert id is currently
/// linked to. Reconstructable from the timeline's own `incident.triggered`
/// payloads if ever lost. One row per (tenant, Opsgenie alert), created on the
/// first `Create` action for that alert and RE-POINTED when that alert fires
/// again after its incident is no longer open (T012 requires the re-fire to
/// open a fresh incident, and `@@unique([tenantId, opsgenieAlertId])` permits
/// only one row to point at it). The re-point is a COMPARE-AND-SWAP against the
/// incident id the caller read (`UPDATE ... WHERE incident_id = <expected>`, 0
/// rows affected = conflict): the read and the write are two statements, so two
/// overlapping re-fire deliveries would otherwise both open a room and the
/// second would silently overwrite the first's link, leaving an orphaned open
/// incident no de-dup check can reach — all of them key off this row. The loser
/// rolls back (incident included) and answers 503, which the sender retries into
/// an attach, mirroring what the unique constraint already does on the insert
/// path. Repeat/re-fire de-dup at the trigger-source level remains story #229's
/// job, not this one's.
model OpsgenieAlertLink {
  id             String   @id @default(uuid(7)) @db.Uuid
  tenantId       String   @map("tenant_id") @db.Uuid
  opsgenieAlertId String  @map("opsgenie_alert_id")
  incidentId     String   @map("incident_id") @db.Uuid
  createdAt      DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

  organization Organization @relation(fields: [tenantId], references: [id])
  incident     Incident     @relation(fields: [incidentId], references: [id])

  @@unique([tenantId, opsgenieAlertId])
  @@index([tenantId])
  @@map("opsgenie_alert_links")
}
```

RLS: this table follows the same tenant-isolation posture as every other tenant-scoped table in
the schema (`FORCE ROW LEVEL SECURITY`, policy on `tenant_id`, accessed only through `withTenant`)
— no new isolation mechanism, reusing the existing convention wholesale.

## Event contracts (`libs/contracts/src/trigger-events.ts`)

### `TriggerSourceSchema` — one new enum member

```ts
export const TriggerSourceSchema = z.enum([
  'datadog',
  'cloudwatch',
  'manual',
  'edge-investigation',
  'opsgenie', // NEW — story #207
]);
```

### `IncidentTriggeredPayloadSchema.ingest` — one new enum member

```ts
ingest: z.enum(['token', 'session', 'sns', 'opsgenie']), // 'opsgenie' NEW — story #207
```

A `Create` action that opens or attaches an incident emits the **existing**
`INCIDENT_TRIGGERED` / `SEVERITY_PROPOSED` pair, with `source: 'opsgenie'`, `ingest: 'opsgenie'`.
No new payload shape for the open/attach path.

### Two new timeline event types

```ts
export const TRIGGER_EVENT_TYPES = {
  // ...existing entries...
  OPSGENIE_ALERT_ACKNOWLEDGED: 'opsgenie.alert.acknowledged',
  OPSGENIE_ALERT_CLOSED: 'opsgenie.alert.closed',
} as const;

export const OpsgenieAlertActionPayloadSchema = z.object({
  /** The Opsgenie alert id the action applies to (matches OpsgenieAlertLink.opsgenieAlertId). */
  opsgenieAlertId: z.string(),
  /** When Opsgenie says the action occurred (Opsgenie's own timestamp, not receipt time). */
  actionAt: z.string(),
});
export type OpsgenieAlertActionPayload = z.infer<typeof OpsgenieAlertActionPayloadSchema>;
```

Both `opsgenie.alert.acknowledged` and `opsgenie.alert.closed` use this same payload shape,
appended as a system actor (mirrors `selfmon.alert.raised`/`recovered`'s system-actor convention).

## Normalized trigger shape (`apps/core-api/src/triggers/normalize.ts`)

`normalizeOpsgenie(payload, receivedAt): NormalizedTrigger` extracts:

| Canonical field | Opsgenie payload source | Notes |
|---|---|---|
| `action` | `payload.action` (`"Create" \| "Acknowledge" \| "Close" \| ...`) | Anything not in `{Create, Acknowledge, Close}` is normalized but dispatched to a no-op accept (edge case in spec.md) |
| `opsgenieAlertId` | `payload.alert.alertId` | The stable Opsgenie-side identifier used as the `OpsgenieAlertLink` key |
| `title` | `payload.alert.message` | |
| `entity` | `payload.alert.tags` / `payload.alert.source`, first-match heuristic mirroring `normalizeDatadog`'s `scope \|\| host \|\| aggregation_key` fallback chain | |
| `severity` | `payload.alert.priority` (`P1`..`P5`) mapped `P1→SEV-1, P2→SEV-2, P3/P4/P5→SEV-3`, mirroring the existing Datadog/Coralogix priority-bucketing convention | |
| `signal` | `payload.alert.source` | |
| `raw` | the full untrusted payload | preserved verbatim, never interpreted beyond the fields above (constitution IV provenance) |

This is a **new** function alongside `normalizeDatadog`/`normalizeCoralogix`/`normalizeGrafana` in
the same file, following the same "map, never interpret" convention; it is dispatched from the new
`opsgenie-webhook.controller.ts`, not from the existing `normalizeTrigger(source, ...)` dispatcher
(which is wired to the session-authenticated preview endpoint and, per research.md Decision 6, is
deliberately left untouched by this feature).
