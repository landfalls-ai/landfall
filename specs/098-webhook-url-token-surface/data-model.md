# Phase 1 Data Model: Webhook URL + Ingest-Token Surface for Alert Sources

No new Prisma model, no new migration, no new table. Every entity below is either derived at read
time or already exists.

## New constant: `INGEST_CAPABLE_SOURCES` (`libs/triggers/src/ingest-capability.ts`)

```
INGEST_CAPABLE_SOURCES: readonly TriggerSource[] = ['datadog', 'cloudwatch', 'pagerduty', 'opsgenie']
// story #321 appends 'coralogix' / 'grafana' here when it lands — this array is
// the single place, not duplicated.
```

## New local map: provider id → `TriggerSource` (same file)

| Provider id (`libs/integrations` adapter id) | `TriggerSource` |
|---|---|
| `datadog` | `datadog` |
| `aws` (CloudWatch alarms arrive via the AWS-connected tenant, not a separate "cloudwatch" adapter — verified against `triggers.controller.ts`'s structural sniff) | `cloudwatch` |
| `pagerduty` | `pagerduty` |
| `opsgenie` | `opsgenie` |
| *(added by #321)* `coralogix` | `coralogix` |
| *(added by #321)* `grafana` | `grafana` |

`supportsInboundAlerting(providerId): boolean` = the provider id's mapped source is a member of
`INGEST_CAPABLE_SOURCES`. Pure, no I/O.

## Modified response shape: `IntegrationsService.listProviders()` (existing endpoint)

Adds one field per provider, computed via `supportsInboundAlerting(p.id)`:

| Field | Type | Notes |
|---|---|---|
| `canOpenIncident` | boolean | Replaces nothing — purely additive alongside the existing `configured`/`capabilities`/etc. fields. |

## Modified web type: `Provider` (`apps/web/src/api/integrations.ts`)

Gains `canOpenIncident: boolean`, mirroring the backend field verbatim.

## New web API call: `issueIngestToken(slug)` (`apps/web/src/api/integrations.ts`)

A thin wrapper over the existing `POST /o/:slug/triggers/ingest-token` — no new backend contract,
just a client-side function that didn't exist before (verified: `grep -rn "ingest-token"
apps/web/src` returns nothing today).

```
issueIngestToken(slug: string): Promise<{ token: string }>
```

## Rendered (not stored) value: the webhook URL

Computed client-side as `${apiBase}/triggers` (research.md R3) — never persisted, never sent to
the backend, exists only in the rendered DOM for the duration the mint-once panel is open.
