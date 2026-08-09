# Data Model: Coralogix Source Plugin

No database schema change. No new Prisma model, no migration, no new timeline event type, no new
credential field. Every entity below already exists in the platform's type system or is a small,
additive extension of an existing one.

## Existing types this feature implements/extends (no new concepts introduced)

### `SourcePlugin` (existing port, `libs/signals/src/plugins/plugin.ts`)

`CoralogixPlugin` is a new implementer, alongside `CloudWatchPlugin`/`DatadogPlugin`. No change
to the interface itself.

| Member | Coralogix implementation |
|---|---|
| `source` | `'coralogix'` (constant) |
| `operations()` | Returns two `OperationDescriptor`s: one discovery, one query (see below) |
| `invoke(operation, params, ctx)` | Dispatches to the DataPrime query endpoint; wraps the raw JSON response in `rawResult()` |

### `CoralogixPluginConfig` (new, small — mirrors `DatadogPluginConfig`)

```ts
export interface CoralogixPluginConfig {
  apiBase: string;  // derived from the stored `domain`, e.g. https://api.coralogix.com
  apiKey: string;   // the stored, already-verified API key
}
```

Both fields come from the organization's existing stored Coralogix connection
(`libs/integrations/src/coralogix-adapter.ts`'s `configSchema`) — no new field is collected from
the operator.

### `RawResult` (existing envelope, `libs/signals/src/model/raw.ts`) — unchanged

Every Coralogix read populates the existing fields exactly as every other plugin does:
`source: 'coralogix'`, `operation`, `params`, `fetchedAt`, `raw` (Coralogix's JSON response body,
verbatim), and `partial`/`error` on failure. No new field is added to this envelope.

### `SignalsProxyConfig` (existing, `libs/signals/src/proxy/proxy.ts`) — additive

```ts
export interface SignalsProxyConfig {
  aws?: AwsPluginConfig;
  datadog?: DatadogPluginConfig;
  coralogix?: CoralogixPluginConfig;   // NEW — optional, same pattern as the other two
}
```

### `SOURCE_TO_INTEGRATION` (existing, `apps/core-api/src/signals/tenant-credential-resolver.ts`) — additive

```ts
export const SOURCE_TO_INTEGRATION: Readonly<Record<string, string>> = {
  cloudwatch: 'aws',
  datadog: 'datadog',
  coralogix: 'coralogix',   // NEW
};
```

This single added line is what makes `coralogix` a key of `INTEGRATION_TO_SOURCE` (its
already-derived reverse map), which is precisely the condition sibling story #276's standing
regression test (`telemetry-readable.spec.ts`) checks for.

## Operations exposed (the plugin's public read surface)

| Operation | Kind | Backing call | Returns |
|---|---|---|---|
| `discover` | Discovery | DataPrime query over recent logs, grouped by application/subsystem (R2) | Coralogix's raw DataPrime query response — a table of distinct application/subsystem activity |
| `query` | Query | DataPrime query endpoint, investigator-supplied `query` string (DataPrime or Lucene syntax) + optional time bounds | Coralogix's raw DataPrime query response for that query |

Both operations share one dispatch path (`POST /api/v1/dataprime/query`) — `discover` is simply a
platform-constructed query string, while `query` passes the caller's own query string through
verbatim (still no normalization of the *response*).

## Relationship to existing entities

- **Does not modify** `StoredIntegration`/`ConnectionView` (feature 041) — no new persisted field.
- **Does not modify** `SourceResolution`'s five-value refusal vocabulary (feature 046) — this
  feature only adds one more entry the resolver can successfully resolve *to*, not a new
  resolution outcome.
- **Does not modify** `IntegrationAdapter`/`CoralogixIntegrationAdapter` (`libs/integrations`) —
  the configure/verify path is completely untouched; this feature only adds a *reader* of the
  connection that path already produces.
