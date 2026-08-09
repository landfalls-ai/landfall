# Contract: `CoralogixPlugin` (SourcePlugin implementation)

Not a new HTTP endpoint on `core-api` — this is a new implementer of the existing internal
`SourcePlugin` port (`libs/signals/src/plugins/plugin.ts`), reached the same way
`CloudWatchPlugin`/`DatadogPlugin` already are: through `PluginRegistry.invoke(source, operation,
params, ctx)`.

## `operations()`

```ts
[
  {
    operation: 'discover',
    description: 'DataPrime query surfacing recent application/subsystem activity — DISCOVER what exists to query.',
    params: {
      lookbackMinutes: 'optional window to scan for recent activity (default: a short recent window)',
    },
  },
  {
    operation: 'query',
    description: 'Coralogix DataPrime/Lucene query — run a query against Coralogix log data.',
    params: {
      query: 'DataPrime or Lucene query string',
      syntax: `optional: 'dataprime' | 'lucene' (default: 'dataprime')`,
      startDate: 'optional ISO 8601 start bound',
      endDate: 'optional ISO 8601 end bound',
      tier: `optional: 'archive' | 'frequent' (default provider-side)`,
    },
  },
]
```

## `invoke('discover', params, ctx)`

- Builds a DataPrime query surfacing distinct application/subsystem activity over
  `params.lookbackMinutes` (or a short default window).
- Calls `POST {apiBase}/api/v1/dataprime/query` with `Authorization: Bearer {apiKey}`.
- Returns `rawResult('coralogix', 'discover', params, <Coralogix's raw JSON response>)`.

## `invoke('query', params, ctx)`

- Passes `params.query` through verbatim as the DataPrime/Lucene query string (syntax selected by
  `params.syntax`, default `QUERY_SYNTAX_DATAPRIME`).
- Calls the same endpoint, with `metadata.tier`/`startDate`/`endDate` populated from `params` when
  present.
- Returns `rawResult('coralogix', 'query', params, <Coralogix's raw JSON response>)` — the
  response body is never reshaped, renamed, or filtered.

## Failure behavior

- A network failure, non-2xx response, or malformed body causes `invoke()` to throw; the
  **registry** (`PluginRegistry.invoke()`, unchanged) catches this into
  `{ ..., partial: true, error: <message> }` — the plugin itself does not need its own try/catch
  for this to hold (matches `DatadogPlugin`'s existing behavior, which relies on the same
  registry-level catch).
- A 401/403 (rejected credential) is surfaced the same way — as a thrown error the registry turns
  into `partial: true` with a reason string containing the HTTP status, mirroring
  `coralogix-adapter.ts:26`'s own 401/403 handling in `verify()`.

## Isolation contract (inherited, not reimplemented)

- The plugin instance is constructed once per `(tenantId, integrationId, connectionId)` resolution
  by `TenantCredentialResolver.buildRegistry()` (feature 046, unchanged mechanism) — it holds one
  organization's `apiKey`/`apiBase` in private fields, never a global/shared credential.
- No code inside `CoralogixPlugin` reads `AppConfigService`, environment variables, or any other
  process-wide config for its credential — `no-env-credentials.spec.ts` (extended, not
  rewritten) asserts this structurally, same as it already does for the other two plugins.

## Non-goals of this contract

- No new REST endpoint on `core-api`.
- No new field collected from the operator (reuses `apiKey`+`domain` exactly as stored today).
- No change to `SourceResolution`'s refusal vocabulary.
- No metrics/traces support — logs only, per spec.md's Assumptions.
