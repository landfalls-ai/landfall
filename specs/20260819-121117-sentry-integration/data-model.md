# Phase 1 Data Model: Sentry Integration

No new database tables, columns, or migrations (research.md Decision 9; confirmed against
`libs/persistence/prisma/schema.prisma`). This document describes the shape of the values Sentry adds
to existing, already-generic structures, plus the pure in-memory types this feature introduces.

## 1. Sentry Connection (stored in the existing `IntegrationConfig` row)

One row per connection in the existing `integration_configs` table, `integrationId: 'sentry'`.
Multi-connection-capable (spec Key Entities, amended) — an org may hold more than one, distinguished
by `connectionId`.

| Field | Storage | Type | Required | Notes |
| --- | --- | --- | --- | --- |
| `authToken` | `secretRef` (secrets manager) via `secretKeys: ['authToken']` | string | yes | Sentry Internal-Integration token or Organization Auth Token. Never touches Postgres — `ConfigField.type: 'secret'` routes it through `partitionSecrets()`. |
| `orgSlug` | `nonSecrets` (JSON) | string | yes | The Sentry organization's slug (or numeric id — Sentry's API accepts both under `organization_id_or_slug`). |
| `projectSlug` | `nonSecrets` (JSON) | string | no | Default project for `listIssues` when the caller does not pass one explicitly. |
| `apiBase` | `nonSecrets` (JSON) | string (URL) | no | Self-hosted Sentry origin override. Blank/absent → `https://sentry.io`. Derived at read time by `sentryApiBase()`, mirroring `datadogApiBase`/`coralogixApiBase`. |
| `lastHealthStatus` / `lastHealthCheckAt` | existing `IntegrationConfig` columns | `'connected' \| 'failed'` / timestamp | — | Written by the existing verify-before-save + on-demand re-verify path; no Sentry-specific column. |

**Validation rules** (in `SentryIntegrationAdapter.verify()`):
- `authToken` and `orgSlug` are both required to attempt verification; either missing → `{ ok: false, status: 'failed', detail: '<field> required' }` without a network call, mirroring `datadog-adapter.ts:30-31`.
- A successful `GET {apiBase}/api/0/organizations/{orgSlug}/?detailed=0` (HTTP 200) → `{ ok: true, status: 'connected' }`.
- HTTP 401/403/404, a network error, or a thrown exception → `{ ok: false, status: 'failed', detail: <message> }`. Never partially saved (`VERIFY_BEFORE_SAVE` includes `'sentry'`).

## 2. Sentry Trigger Payload (transient — never persisted as its own entity)

The externally-supplied webhook body. Read-only input to `normalizeSentry()`; the only trace it
leaves is `rawPayload` on the resulting `incident.triggered` event (existing `NormalizedTrigger`
shape, no new field).

Two accepted shapes (research.md Decision 4/12.4):

**Shape A — current Integration-Platform issue-alert payload** (primary target):

```
{
  action: string,
  actor: { id, name, type },
  data: {
    event: {
      event_id: string,
      project: number,              // NUMERIC id, not a slug
      issue_id: string,
      issue_url?: string,
      web_url?: string,
      level?: string,                // 'fatal'|'error'|'warning'|'info'|'debug'|...
      title?: string,
      message?: string,
      culprit?: string,
      tags?: [string, string][],
      timestamp?: number,             // float epoch SECONDS
      release?: string | null,
      project_slug?: string,          // sometimes present, not guaranteed — read defensively
    },
    triggered_rule?: string,
  },
  installation?: { uuid: string },
}
```

**Shape B — legacy WebHooks-plugin payload** (fallback, the only shape with a guaranteed slug):

```
{
  id: string,
  project: string,
  project_name?: string,
  project_slug: string,               // guaranteed present in this shape
  culprit?: string,
  level?: string,
  message?: string,
  url?: string,
  event?: { event_id: string, tags?: [...], ... },
}
```

**Discrimination** (`isSentryWebhook`): requires TWO co-occurring Sentry-specific fields (an
`event_id` plus either `issue_id`/`issue_url` for Shape A, or a top-level `project_slug` alongside a
nested `event.event_id` for Shape B) — deliberately stricter than Coralogix's single-marker rule,
since this branch sits immediately before a 422 rejection.

## 3. `NormalizedTrigger` (existing type, no shape change — only a new `source` value + mapping)

| Field | Sentry mapping |
| --- | --- |
| `source` | literal `'sentry'` (new `TriggerSourceSchema` enum member) |
| `title` | `data.event.title` → `data.event.message` → legacy `message` → `data.event.culprit` → `'Sentry issue'` |
| `occurredAt` | `toIsoInstant(data.event.timestamp)` (reusing `normalize.ts`'s existing epoch-magnitude converter, which also parses ISO strings via its `Date.parse` branch) → legacy `event.timestamp` → legacy `event.datetime` (the field name third-party docs of the legacy shape actually use) → receipt time |
| `entityHints` | `['service:<slug>']` when a project slug is present (either shape); else `['project:<numeric-id>']` (provenance-only, matches no resolver key) when only a numeric id is present; else `[]` |
| `severityHints.priority` | `data.event.level` → legacy top-level `level` (raw string; bucketing happens in `resolveSeverity`) |
| `rawSummary` | title, plus `` ` (culprit: ${culprit})` `` when present |
| `rawPayload` | the full body, unredacted (spec Assumptions — deliberate, recorded choice) |

## 4. `sentrySeverity()` mapping table (new, in `libs/triggers/src/sentry.ts`)

| Sentry `level` | Canonical | Timeline value | `basis` string |
| --- | --- | --- | --- |
| `fatal` | `SEV-1` | `sev1` | `sentry level=fatal` |
| `error` | `SEV-2` | `sev2` | `sentry level=error` |
| `warning` | `SEV-3` | `sev3` | `sentry level=warning` |
| `info` / `debug` / `sample` / absent / unrecognized | `SEV-3` (floor) | `sev3` | `sentry level=<value or 'unknown'>` |

## 5. `SentryPluginConfig` (in-memory only, constructed per-resolution by `buildRegistry()`)

```ts
interface SentryPluginConfig {
  apiBase: string;          // resolved via sentryApiBase(config)
  authToken: string;
  orgSlug: string;
  defaultProjectSlug?: string;
}
```

Never persisted as its own record — assembled fresh from the `IntegrationConfig` row's merged
`nonSecrets` + resolved secret on every credential resolution (bounded by the existing 60s TTL cache),
identical to how `DatadogPluginConfig`/`CoralogixPluginConfig` are built today.

## 6. `SentryPlugin` operations (read surface, `libs/signals/src/plugins/sentry/sentry.plugin.ts`)

| `operation` | Sentry endpoint | Required params | Notes |
| --- | --- | --- | --- |
| `listIssues` | `GET {apiBase}/api/0/projects/{orgSlug}/{projectSlug}/issues/` | `projectSlug` (defaults to the connection's `defaultProjectSlug` when omitted) | Optional: `query` (default `is:unresolved`), `sort`, `limit`, `statsPeriod`, `cursor`. Documented-deprecated endpoint, deliberately used (plan.md decision 2). |
| `listIssueEvents` | `GET {apiBase}/api/0/organizations/{orgSlug}/issues/{issueId}/events/` | `issueId` | Optional: `full` (`true` for full stacktraces), `start`/`end`, `statsPeriod`, `environment`, `per_page`, `cursor`. |

Both return Sentry's JSON response verbatim as `RawResult.raw` (FR-010). A non-2xx response throws,
which `PluginRegistry.invoke()` converts into the platform-wide `partial: true, error: <message>`
envelope — the mechanism that satisfies the spec's "Sentry's own 404 surfaced verbatim" edge case.

**Privacy note.** `listIssueEvents` with `full: 'true'` returns the complete Sentry event payload,
including stack traces, breadcrumbs, and request/user context — potential PII. This is deliberately
NOT redacted or filtered (same raw-passthrough principle as everything else in this table); see spec
Assumptions for the recorded rationale, and the docs guide's operation reference for the
customer-facing note.
