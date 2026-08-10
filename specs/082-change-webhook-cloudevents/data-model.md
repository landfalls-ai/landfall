# Data Model: Generic Inbound Change Webhook (CloudEvents)

## `Organization.changeWebhookIngestTokenHash` (new column, not a new table)

A nullable `String? @map("change_webhook_ingest_token_hash")` column added directly to the existing `Organization` model — structurally identical to, and independent from, the existing `triggerIngestTokenHash` column (`schema.prisma:82`). `NULL` until an administrator mints a token (FR-015). This is the credential FR-006 requires; see research.md R2 for why it is a second column rather than a shared table with a "purpose" discriminator.

## `StoredChange` (new table: `stored_changes`)

Tenant-scoped, `FORCE ROW LEVEL SECURITY` staging record for a validated inbound change event — written on every accepted request (FR-013), read by the retroactive-correlation step when an incident opens against the same entity, and swept once it ages past the retention window (research.md R4).

This table is deliberately **not** the `change.detected` timeline event itself. `change.detected` (feature 002, `libs/contracts/src/trigger-events.ts:17`) is appended to a specific *incident's* timeline and is unchanged by this feature (FR-014). `StoredChange` is the tenant-wide, pre-correlation record this feature adds so a change can be seen before any incident exists to attach it to.

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @default(uuid(7)) @db.Uuid` | Internal row id |
| `tenantId` | `String @map("tenant_id") @db.Uuid` | RLS partition key, same convention as every other tenant table since migration 0007 |
| `sourceEventId` | `String @map("source_event_id")` | The CloudEvent's `id` attribute — the idempotency key (FR-007) |
| `source` | `String` | The CloudEvent's `source` attribute (raw, unvalidated beyond CloudEvents' own URI-reference requirement) |
| `changeType` | `String` | `'deploy' \| 'config' \| 'infra'` — same three-value vocabulary as `ChangeDetectedPayload.changeType` (FR-003) |
| `entityKind` | `String` | The Landfall entity kind this change is scoped to (e.g. `cloudfront_distribution`) — resolved via the same entity-lookup #285 introduces, never inferred here |
| `entityId` | `String` | The specific entity identifier within that kind |
| `occurredAt` | `DateTime @map("occurred_at") @db.Timestamptz(6)` | The CloudEvent's `time` attribute if present, else server receipt time |
| `summary` | `String` | Short human-readable summary derived from the CloudEvent (bounded per FR-011) |
| `rawData` | `Json @map("raw_data")` | The CloudEvent's `data` payload, stored verbatim (FR-009) — treated as untrusted display data everywhere it is read (FR-010) |
| `correlatedAt` | `DateTime? @map("correlated_at") @db.Timestamptz(6)` | Set once this row has produced a `change.detected` event on some incident's timeline; `null` means "not yet correlated" |
| `correlatedIncidentId` | `String? @map("correlated_incident_id") @db.Uuid` | Which incident it was correlated into, once correlated |
| `createdAt` | `DateTime @default(now()) @map("created_at") @db.Timestamptz(6)` | Row creation time |

**Constraints**:
- `@@unique([tenantId, sourceEventId])` — the idempotency guarantee (FR-007, research.md R3). A second insert attempt with the same pair is treated as a successful no-op, never a second row.
- `@@index([tenantId, entityKind, entityId, occurredAt])` — supports the retroactive-correlation lookup ("changes for this entity in the last 24h") and the retention sweep.

**Validation rules** (enforced in `ChangeWebhookService`, not the DB schema):
- `rawData` size is bounded before insert (FR-011's documented bound: 64 KB, matching the general order-of-magnitude cap already used for similar free-text/JSON blobs elsewhere in the ingest paths — e.g. feature 040's 512 KB *request*-body cap is for the whole SNS envelope including signature material; this feature's `rawData` field cap is tighter because it is only the `data` payload, not the whole request).
- `summary` is truncated to 500 characters if the derived text exceeds it (documented truncate choice per FR-011, consistent with how short "human-readable summary" fields are capped elsewhere, e.g. `MonitoredChangeSource`-derived summaries).
- `entityKind`/`entityId` resolution failing (the CloudEvent's `subject`/`source` doesn't map to any tracked entity) does **not** reject the request — the row is stored with the best-effort resolved values (or a sentinel `unknown` entity, to be finalized in tasks.md) so FR-013's storage guarantee holds even for changes that will never correlate to anything (see spec.md Edge Cases).

## State transitions

```
[request accepted, envelope valid] → StoredChange row inserted, correlatedAt = null
        │
        ├── an incident is ALREADY open for (tenantId, entityKind, entityId)
        │     → change.detected appended immediately, correlatedAt/correlatedIncidentId set in the same transaction
        │
        └── no incident open yet
              → row stays uncorrelated
              │
              ├── an incident opens against the same entity within the retention window
              │     → retroactiveCorrelate() finds this row, appends change.detected,
              │       sets correlatedAt/correlatedIncidentId
              │
              └── retention window elapses with no incident
                    → row becomes eligible for the retention sweep (deleted; never correlates)
```

A `StoredChange` row is never mutated after `correlatedAt` is set except by the retention sweep's eventual delete — it is not a projection target, just a staging record with one one-way transition (uncorrelated → correlated) plus expiry.

## Relationship to existing entities

- **`change.detected` timeline event** *(feature 002, unchanged)* — the durable, per-incident output this feature ultimately produces, exactly as any other change source registered under #285's `ChangeSourceRead` port already would. `StoredChange.correlatedIncidentId` points at the `Incident` whose timeline received that event.
- **Ingest token** *(feature 002, extended with a new purpose per research.md R2)* — authenticates the request that creates a `StoredChange` row; not itself part of this data model, referenced here only for traceability.
- **`Organization`/tenant** *(base infrastructure)* — `StoredChange.tenantId` scopes every row exactly as `IntegrationConfig.tenantId` does.
