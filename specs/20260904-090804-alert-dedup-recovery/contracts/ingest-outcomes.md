# Contract: `POST /triggers` outcomes for Datadog and CloudWatch deliveries

Route, guard (`IngestTokenGuard`) and body shapes unchanged. What changes is the decision and the
response.

## Response

```json
{
  "outcome": "opened | attached | recorded | ignored",
  "reason": "no-open-incident | replay",
  "incidentId": "…",
  "tenantId": "…",
  "entity": { "kind": "service", "id": "core-api" },
  "proposedSeverity": "sev3",
  "workspaceUrl": "https://app…/o/<slug>/incidents/<id>"
}
```

| Delivery kind | Open room for the alert identity | Result | Status |
|---|---|---|---|
| trigger | none | incident opened as today; `incident.triggered` carries `externalRef` | 201 `opened` |
| trigger | yes | `trigger.repeated { kind: 'repeat' }` appended | 200 `attached` |
| recovery | yes | `trigger.recovered` appended | 200 `recorded` |
| recovery | none | nothing written | 200 `ignored`, `reason: no-open-incident` |
| no-data | yes | `trigger.repeated { kind: 'no-data' }` appended | 200 `recorded` |
| no-data | none | nothing written | 200 `ignored`, `reason: no-open-incident` |
| any, same `deliveryId` already on the room | yes | nothing written | 200 `attached` (trigger) or `ignored`, `reason: replay` |

"Open room" means an incident whose status is not resolved/closed/mitigated/recovered/done (the
metrics fold's resolved set) and not archived. Every other source (`alertmanager`, `pagerduty`,
`opsgenie`, `github`, `sentry`, `coralogix`, manual) keeps its current behavior and response.

## New timeline events

- `trigger.repeated`: `{ source, externalRef, occurredAt, message, kind: 'repeat' | 'no-data', state? }`
- `trigger.recovered`: `{ source, externalRef, occurredAt, message, state? }`

Both are system events with the provider as actor. Neither changes status or severity.

## Chat and Status page rendering

- `trigger.repeated`: system line `⟳ Datadog notified again · <message> · 12:37` (no-data:
  `⟳ Datadog reports no data · …`).
- `trigger.recovered`: system line `✓ Datadog reports the alert recovered · <message> · 12:41`.
- Status page header, when the room's latest provider entry is a recovery: `alert recovered 12:41
  · room still open`; the live feed lists the recovery.
- Post-incident record timeline kinds: `alert-repeated`, `alert-recovered`.

## Documented Datadog payload (after)

```json
{
  "title": "$ALERT_TITLE",
  "alert_type": "$ALERT_TYPE",
  "alert_transition": "$ALERT_TRANSITION",
  "alert_id": "$ALERT_ID",
  "event_id": "$ID",
  "priority": "$ALERT_PRIORITY",
  "body": "$EVENT_MSG",
  "tags": ["service:$TAGS[service]", "env:$TAGS[env]"],
  "link": "$LINK"
}
```

A payload without `alert_id` attaches by title and tags while the room is open; without
`alert_transition`, `alert_type: success` is read as the recovery.
