# Data Model: Palo Alto Cortex XDR integration

No new database table and no Prisma schema migration. Every entity below is either (a) an
in-memory config/credential shape already covered by the existing `ConfigStore`/secrets
mechanism, (b) a value carried on the existing event-sourced incident timeline, or (c) a
pass-through of Cortex XDR's own API response shape — never persisted by Landfall beyond
normal signal-query caching, per the "raw over normalized" platform constraint.

## 1. Cortex XDR connection (config + secrets)

Stored via the existing `ConfigStore`/`StoredIntegrationWithSecrets` shape
(`libs/integrations/src/config-store.ts`) — no new table, no new store implementation. One row
per organization per connection id (`integrationId: 'cortex-xdr'`).

| Field | Type | Secret? | Notes |
|---|---|---|---|
| `apiKey` | string | yes | Cortex XDR Standard-type API key. Never returned by `list()`; only `secretKeys` names it. |
| `apiKeyId` | string | yes | The `x-xdr-auth-id` value. Stored as a secret even though Palo Alto's own docs call it an "id" — see research.md Decision 2. |
| `apiBase` | string (URL-checked) | no | **M3 correction**: the FULL origin (scheme + host, no path), e.g. `https://api-example.xdr.us.paloaltonetworks.com` — NOT a bare hostname. `type: 'url'` in the config schema so the existing SSRF address/scheme check (`findUrlFields`/`checkUrlFields`, which parses the raw stored value with `new URL()`) covers it automatically (research.md Decision 6). A bare hostname would throw `invalid_url` on every save — this field name/shape was renamed from the original `fqdn` specifically to fix that. |
| `keyType` | `'standard' \| 'advanced'` | no | S1: defaults to `'standard'`. Selecting `'advanced'` fails `verify()` fast, client-side, before any network call (research.md Decision 11) — Advanced-key *support* remains out of scope. |
| `webhookSecret` | string | yes | M4/M5: the HMAC signing secret used to verify inbound `X-XDR-HMAC-SHA256` deliveries (research.md Decision 7). Optional (not needed until the trigger is set up); resolved per-tenant through `CortexXdrWebhookSecrets`, a near-verbatim copy of `PagerDutyWebhookSecrets` — the admin picks any value and enters it both here and in Cortex XDR's own webhook signing-secret field (Cortex XDR does not generate one). |

Validation rules: `apiKey` and `apiKeyId` required (non-empty after trim); `apiBase` required,
must parse as a valid absolute URL (the SSRF check's own `resolveAndValidate` already enforces
`https://`-only and address-class refusal — no separate format validation is added here);
`keyType` required, one of `'standard' | 'advanced'`, default `'standard'`; `webhookSecret`
optional, non-empty when present.

Capability tags: `['telemetry', 'security']` (`libs/integrations/src/types.ts`'s `Capability`
union — both already exist; `'security'` from GuardDuty, `'telemetry'` from every existing
telemetry-tagged source, e.g. AWS's `['telemetry', 'cloud', 'security']`. M2 correction: the
original design used `['security']` alone, which is not itself a telemetry-marketplace-visible
or install-time-eligible tag — see `marketplace.service.ts`'s `SOURCE_CAPABILITY` and
`integrations.service.ts`'s install/configure gates, both of which key off
`capabilities.includes('telemetry')`).

## 2. Cortex XDR-sourced incident (timeline projection)

No new Prisma model. This is the existing `incident.triggered` event
(`libs/contracts/src/trigger-events.ts`) with:

| Field | Value for this source |
|---|---|
| `provenance.source` | `'cortex-xdr'` (new `TriggerProviderId` member) |
| `category` (suggested) | `'security'`, via `TRIGGER_SOURCE_CATEGORY_MAP['cortex-xdr']` (research.md Decision 8) — the existing `IncidentState.category`/`IncidentView.category` `string \| null` read-model columns, unchanged shape |
| `externalRef.system` | `'cortex-xdr'` |
| `externalRef.id` | `cortex-xdr:incident:${incident_id}` — the attach key (research.md Decision 10) |
| `externalRef.deliveryId` | a derived content hash (not provider-sourced; `deliveryIdSource: 'derived'`) |
| `severity` (proposed) | via `cortexXdrSeverity()` (research.md Decision 9) |
| `kind` | `'trigger'`, or `'recovery'` when the webhook's `status` indicates the incident was resolved/closed |

No schema change to `Incident`/`IncidentState`/`IncidentView` — every field above already
exists as an open string/JSON shape that a new source populates, exactly as CloudWatch/Datadog/
Sentry do today.

## 3. Cortex XDR trigger webhook payload (transient, not persisted as its own row)

The subset of Cortex XDR's own incident-notification JSON the `TriggerProvider` reads
(research.md Decision 4 — field presence beyond `incident_id` is NOT contractually guaranteed,
pending the owed live-capture verification):

| Field | Type | Required for detection? | Used for |
|---|---|---|---|
| `incident_id` | string/number | **yes** — the sole hard discriminator marker (post-HMAC-verification; M4/M5 removed the need for a second co-occurring marker, research.md Decision 7) | `externalRef.id`, title fallback |
| `name` / `incident_name` | string | no | title |
| `description` | string | no | `rawSummary` |
| `severity` | string (`informational`\|`low`\|`medium`\|`high`\|`critical`) | no | `severityHints.priority` → `cortexXdrSeverity()` |
| `status` | string | no | `severityHints.state`, `kind` (recovery detection) |
| `creation_time` | number (epoch ms) | no | `occurredAt` |
| `modification_time` | number (epoch ms) | no | fallback `occurredAt` on repeat delivery; also a `deliveryId` hash input (research.md Decision 10/S5) |
| `alert_count` | number | no | `rawSummary` detail; also a `deliveryId` hash input |
| `assigned_user_mail` | string | no | `rawSummary` detail (omitted if empty) |
| `alert_sources` | string[] | no | `entityHints` |
| `xdr_url` | string | no | **S4**: `externalRef.url` — a click-through link back to the incident in Cortex XDR, matching `datadog.provider.ts`'s `link` → `externalRef.url` mapping |
| `network_artifacts` | array of `{type, network_domain, network_remote_ip, ...}` | no | `entityHints` (best-effort; e.g. `ip:<network_remote_ip>`) |
| `file_artifacts` | array of `{type, file_name, file_sha256, ...}` | no | `entityHints` (best-effort; e.g. `sha256:<file_sha256>`) |

The raw body is retained unredacted in `rawPayload` (matching every other automated source's
provenance retention — Sentry's own comment on this point applies identically here: the
detail is the incident's investigative content, not incidental data to strip).

**Trigger auth (M4/M5 correction)**: this webhook is authenticated via `hmac-sha256` mode (an
`X-XDR-HMAC-SHA256` signature header, verified against a per-organization Cortex XDR webhook
secret) — NOT the shared `ingest-token`/bearer-token surface CloudWatch/Datadog/Coralogix/
Sentry/Grafana/Remote use. See research.md Decision 7 for the full rationale (a real Datadog
field-collision this auth-mode switch resolves structurally).

## 4. Cortex XDR alert/incident (read plugin response — raw passthrough)

Not modeled as a Landfall type. Every operation returns Cortex XDR's own JSON response object
verbatim, wrapped only in the existing `RawResult` envelope (`libs/signals/src/model/raw.ts`,
`rawResult()` helper — see `guardduty.plugin.ts`'s identical usage):

```ts
interface RawResult {
  source: 'cortex-xdr';
  operation: string;         // 'listAlerts' | 'listIncidents' | 'getIncidentExtraData'
  params: Record<string, unknown>;
  raw: unknown;               // Cortex XDR's response body verbatim
}
```

No field of Cortex XDR's own alert/incident/extra-data object is renamed, dropped, or
reshaped — per the constitution's "raw telemetry on the wire" platform constraint (v2.2.0) and
FR-015.

## Plugin operation surface (`CortexXdrPlugin.operations()`)

All three operations declare `kind: 'changes'` (S2 correction — see research.md Decision 5:
discrete findings/records, matching the GuardDuty/Security Hub/WAFv2 precedent, not a log
stream), with static `WINDOWS` declared (since `listAlerts`/`listIncidents` take `from`/`to`),
requiring an entry in `libs/signals/test/window.spec.ts`'s `WINDOWED` map.

| Operation | Cortex XDR endpoint | Kind | Filter params |
|---|---|---|---|
| `listAlerts` | `POST /public_api/v1/alerts/get_alerts/` | `changes` | `severity`, `status`, time-window (`creation_time` gte/lte), pagination (`search_from`/`search_to`) |
| `listIncidents` | `POST /public_api/v1/incidents/get_incidents/` | `changes` | same as above |
| `getIncidentExtraData` | `POST /public_api/v1/incidents/get_incident_extra_data/` | `changes` | `incident_id` (required), `alerts_limit` (optional) |

Every request body is wrapped in Cortex XDR's real `{"request_data": {...}}` envelope
(research.md Decision 3/5) — this wrapping is internal to the plugin's dispatch, not part of
the operation's `params` contract the caller supplies (the caller supplies flat filter values;
the plugin builds the envelope, matching how `guardduty.plugin.ts`'s `dispatch()` builds each
AWS SDK command's input from flat `params`).
