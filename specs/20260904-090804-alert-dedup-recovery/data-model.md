# Data Model: Alert Dedup and Recovery

No database schema change. Identity lives on the timeline (Principle IV) in the field the
Alertmanager and PagerDuty paths already use.

## 1. Alert identity (on `incident.triggered.payload.externalRef`)

Existing shape `ExternalTriggerRef { system, id, deliveryId, url? }`, now also produced for:

| system | id | deliveryId | url |
|---|---|---|---|
| `datadog` | `datadog:alert:<alert_id>` or `datadog:title:<sha256(title\|sorted tags)>` | `event_id` (`provider`) or `sha256(alert_type\|alert_transition\|title\|body\|tags)` (`derived`) | `link` |
| `cloudwatch` | `cloudwatch:<AlarmArn>` or `cloudwatch:<AWSAccountId>:<Region>:<AlarmName>` | `<StateChangeTime>\|<NewStateValue>` (`provider`) or `sha256(body)` (`derived`) | none |

Validation: `id` and `deliveryId` are non-empty strings; the `datadog:title:` and `datadog:alert:`
prefixes keep the two identity kinds from colliding. `NormalizedTrigger.deliveryIdSource`
(`'provider' | 'derived'`) says whether the delivery id came from the provider; only a provider id
is a replay key.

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
`externalRef.id` equal, joined to `incidents` with lower-cased `status` not in
`DEFAULT_RESOLVED_STATUSES` (`@landfall/org-metrics`) and not `archived`, newest `occurred_at`
first. A tenant-scoped scan filtered on `type` (no JSONB index exists; same cost as the
Alertmanager and PagerDuty lookups). The decision is serialized per `(tenant, externalRef.id)` by a
transaction-scoped advisory lock held only for the decision.

## 6a. Overview metrics

`computeIncidentMetrics` (`libs/org-metrics`) treats status `archived` as not open.

## 7. Cleanup archive entry

`status.changed` with payload `{ status: 'archived', reason: 'duplicate-alert', keptIncidentId }`,
appended by the operator through the human-only append route.
