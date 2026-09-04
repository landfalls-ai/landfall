# Data Model: Alert Dedup and Recovery

No database schema change. Identity lives on the timeline (Principle IV) in the field the
Alertmanager and PagerDuty paths already use.

## 1. Alert identity (on `incident.triggered.payload.externalRef`)

Existing shape `ExternalTriggerRef { system, id, deliveryId, url? }`, now also produced for:

| system | id | deliveryId | url |
|---|---|---|---|
| `datadog` | `datadog:alert:<alert_id>` or `datadog:title:<sha256(title\|sorted tags)>` | `event_id` or `sha256(alert_type\|alert_transition\|title\|body\|tags)` | `link` |
| `cloudwatch` | `cloudwatch:<AlarmArn>` or `cloudwatch:<AWSAccountId>:<Region>:<AlarmName>` | `<StateChangeTime>\|<NewStateValue>` or `sha256(body)` | none |

Validation: `id` and `deliveryId` are non-empty strings; the `datadog:title:` and `datadog:alert:`
prefixes keep the two identity kinds from colliding.

## 2. Delivery kind (derived at normalization, not stored as such)

`'trigger' | 'recovery' | 'no-data'` on `NormalizedTrigger.kind`. The decision turns a `trigger`
that finds an open room into a `repeat`.

## 3. Repeat entry: `trigger.repeated` (system event)

Payload: `source`, `externalRef`, `occurredAt` (provider time), `message` (provider text, the
normalized `rawSummary`), `kind: 'repeat' | 'no-data'`, `state?` (provider raw state, e.g. Datadog
`alert_transition` or CloudWatch `NewStateValue`). Actor: the provider. Never changes status or
severity.

## 4. Recovery entry: `trigger.recovered` (system event)

Payload: `source`, `externalRef`, `occurredAt`, `message`, `state?`. Actor: the provider. Never
changes status.

## 5. Ingest outcome (response, not stored)

`TriggerResult` gains `outcome: 'opened' | 'attached' | 'recorded' | 'ignored'` and `reason?`
(`'no-open-incident' | 'replay'`). `incidentId`, `entity`, `proposedSeverity` and `workspaceUrl`
are present for opened, attached and recorded; for ignored, `incidentId` is empty and
`workspaceUrl` empty.

## 6. Open-room lookup

`incident.triggered` rows on `timeline_events` for the tenant with `externalRef.system` and
`externalRef.id` equal, joined to `incidents` with `status` not in the resolved set
(`DEFAULT_RESOLVED_STATUSES`) and not `archived`, newest `occurred_at` first. Serialized per
`(tenant, externalRef.id)` by a transaction-scoped advisory lock.

## 7. Cleanup archive entry

`status.changed` with payload `{ status: 'archived', reason: 'duplicate-alert', keptIncidentId }`,
appended by the operator through the human-only append route.
