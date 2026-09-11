# Contract: Cortex XDR signal plugin (read-only)

Reuses the existing generic signal-read path (`PluginRegistry`/`TenantPluginRegistry.invoke()`
and the investigator agent's `get_signal_catalog`/`query_signals` tools, which take
`source`/`operation` as free strings) — no new controller, route, or agent tool. Registered as
source id `'cortex-xdr'` via `CortexXdrSourceFactory`
(`libs/signals/src/plugins/cortex-xdr/factory.ts`), reading the `'cortex-xdr'` stored
connection from US1 (its own `integrationId`/`proxyKey`, unlike GuardDuty's shared `'aws'` key
— Cortex XDR has its own dedicated connection, the same as Sentry's `SentrySourceFactory`).

## `credentialSchema` (mirrors `sentryCredentialSchema`'s shape)

```ts
const cortexXdrCredentialSchema = z.object({
  apiKey: z.string({ message: 'cortex-xdr connection has no apiKey' }).trim().min(1),
  apiKeyId: z.string({ message: 'cortex-xdr connection has no apiKeyId' }).trim().min(1),
  apiBase: z.string({ message: 'cortex-xdr connection has no apiBase' }).trim().min(1),
}).passthrough();
```

## `CortexXdrSourceFactory`

```ts
class CortexXdrSourceFactory implements SourcePluginFactory<CortexXdrPluginConfig> {
  readonly sourceId = 'cortex-xdr';
  readonly integrationId = 'cortex-xdr';
  readonly proxyKey = 'cortex-xdr';
  readonly credentialSchema = cortexXdrCredentialSchema;

  create(pluginConfig, deps = {}) {
    return deps.fetchImpl ? new CortexXdrPlugin(pluginConfig, deps.fetchImpl) : new CortexXdrPlugin(pluginConfig);
  }
  buildFrom(config, secrets, deps) {
    const parsed = parseStoredConfig(cortexXdrCredentialSchema, config, secrets);
    return this.create({ apiKey: parsed.apiKey, apiKeyId: parsed.apiKeyId, apiBase: parsed.apiBase }, deps);
  }
}
```

## `CortexXdrPlugin.operations()`

```ts
[
  {
    operation: 'listAlerts',
    kind: 'changes',
    description: 'Cortex XDR alerts/get_alerts — list alerts (raw Cortex XDR response), filterable by severity/status/time window.',
    params: {
      severity: 'optional: informational|low|medium|high|critical, or an array of these',
      status: 'optional Cortex XDR alert status filter',
      from: 'optional ISO-8601 start (mapped to creation_time gte filter)',
      to: 'optional ISO-8601 end (mapped to creation_time lte filter)',
      search_from: 'optional pagination offset',
      search_to: 'optional pagination bound',
    },
  },
  {
    operation: 'listIncidents',
    kind: 'changes',
    description: 'Cortex XDR incidents/get_incidents — list incidents (raw Cortex XDR response), filterable by severity/status/time window.',
    params: { /* same shape as listAlerts */ },
  },
  {
    operation: 'getIncidentExtraData',
    kind: 'changes',
    description: 'Cortex XDR incidents/get_incident_extra_data — full incident detail: hosts, users, network/file artifacts, alerts (raw Cortex XDR response).',
    params: {
      incident_id: 'required',
      alerts_limit: 'optional cap on nested alert detail',
    },
  },
]
```

## `invoke(operation, params, ctx) → RawResult`

- Always returns `rawResult('cortex-xdr', operation, params, <Cortex XDR's JSON response
  verbatim>)` — no normalization (spec FR-015).
- `dispatch()` builds the real request: `POST {apiBase}/public_api/v1/<path>/` with headers
  `Authorization: <apiKey>`, `x-xdr-auth-id: <apiKeyId>`, body
  `{"request_data": { filters: [...], search_from, search_to }}` (severity/status/time-window
  params translated into Cortex XDR's `{field, operator, value}` filter objects;
  `getIncidentExtraData`'s body is `{"request_data": {"incident_id": ..., "alerts_limit": ...}}`
  per Palo Alto's documented shape, research.md Decision 3/5).
- A non-2xx response or network error propagates as a thrown `Error`; caught at the higher
  `PluginRegistry.invoke()` layer into the platform-wide degraded envelope (`{ partial: true,
  error: <message> }`) — no Cortex-XDR-specific error handling in this plugin, matching
  GuardDuty's stated posture.
- Uses `this.fetchImpl` (constructor-injected, `guardedFetch()`-wrapped per
  `TenantCredentialResolver.guardedFetchFor('cortex-xdr')` once `cortex-xdr` is added to
  `GUARDED_FETCH_SOURCES`, research.md Decision 6) — never the raw global `fetch` directly in
  production.

## Discovery contract (constitution item 2 / spec FR-017)

- **Reachable automatically once a Cortex XDR connection exists** — zero additional per-org
  setup beyond US1's saved connection.
- **Registered exactly like every other bundled source**: added to both
  `libs/signals/src/registry/default-factories.ts`'s `defaultSourceFactories()` AND
  `apps/core-api/src/signals/tenant-signals.module.ts`'s `buildSourceFactoryRegistry()` — the
  existing `source-factories.spec.ts` (or equivalent) already asserts the two lists agree, so a
  source registered in only one place fails CI.
- **Zero agent-side change**: the investigator agent's tools take `source`/`operation` as free
  strings and route generically through the plugin registry; no file under
  `libs/diagnosis-agent/**` changes for this feature.

## Scope boundary (spec FR-016)

Only `listAlerts`/`listIncidents`/`getIncidentExtraData` exist. No operation reaches Cortex
XDR's endpoint/response-action/script-execution/firewall-configuration surface — this plugin
is structurally incapable of anything beyond a read, matching this repo's suggest-only,
read-first posture for every integration.
