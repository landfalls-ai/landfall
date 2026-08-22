# Contract: Grafana Signal Plugin

Implements the existing `SourcePlugin` interface (`libs/signals/src/plugins/plugin.ts`) — the same
read-only contract `cloudwatch`, `coralogix`, `datadog`, `github`, `sentry`, `prometheus`, and
`loki` already implement. No new interface is introduced.

```ts
export interface SourcePlugin {
  readonly source: string; // 'grafana'
  operations(): OperationDescriptor[];
  invoke(
    operation: string,
    params: Record<string, unknown>,
    ctx: TenantContext,
  ): Promise<RawResult>;
}
```

## `source`

`'grafana'`

## `operations()`

| Operation | Params | What it does |
|---|---|---|
| `listDatasources` | `{}` | Grafana's `/api/datasources` — **DISCOVER what datasources exist before querying**. Reachable only through the generic `query_metric` tool (`source: 'grafana'`, `operation: 'listDatasources'`) — this operation is not named to match either hardcoded shortcut tool (`discover_metrics`/`discover_log_groups`), since a datasource list is neither a metric-name list nor a CloudWatch-shaped log-group list (research.md R5). The same reachability shape Coralogix's own `discover` operation already has. |
| `queryDatasource` | `{ datasourceUid: string, datasourceType: string, query: Record<string, unknown>, from?: string, to?: string }` | Grafana's `/api/ds/query` — proxies a query through Grafana to the named datasource. `query` is the datasource-type-specific query body (e.g. `{ expr: '<promql>', instant: true }` for a Prometheus-type datasource, `{ expr: '<logql>' }` for a Loki-type one) — passed through to Grafana's own request shape, not reinterpreted by this plugin. |

Each descriptor's `description` and `params` reach the investigator agent verbatim (`live-data.ts`
copies `plugin.operations()` into the capability list folded into the agent's opening prompt) —
`queryDatasource`'s description explicitly states that the response is Grafana's own Data Frame
JSON, not the underlying datasource's native format (research.md R1), since an agent already
familiar with Prometheus's or Loki's own native response shapes needs to know this one differs.

## `invoke()` behavior

Raw passthrough exactly like every other plugin — Grafana's JSON response (a Data Frame for
`queryDatasource`, a plain datasource array for `listDatasources`) is wrapped by
`rawResult(source, operation, params, raw)` and returned verbatim, with no cross-provider
normalization. `invoke()` **throws** on an unknown operation or a provider/transport failure;
`PluginRegistry.invoke()` (not this plugin) catches it into a `RawResult` with `partial: true` +
`error` — the same graceful-degradation contract every other plugin follows.

## How this source becomes available

Same six wiring points as Prometheus's/Loki's own contracts, same mechanism
(`TenantPluginRegistry` → `createPluginRegistry()` per (organization, connection), never a boot-time
`PluginRegistry.register()`):

1. `libs/signals/src/plugins/grafana/grafana.plugin.ts` — the plugin.
2. `libs/signals/src/plugins/index.ts` — export the class and its config type.
3. `libs/signals/src/proxy/proxy.ts` — a `grafana?: GrafanaPluginConfig` member on
   `SignalsProxyConfig` and `if (config.grafana) registry.register(new GrafanaPlugin(config.grafana));`
   in `createPluginRegistry()`.
4. `apps/core-api/src/signals/tenant-credential-resolver.ts` — a `grafana: 'grafana'` entry in
   `SOURCE_TO_INTEGRATION` plus a `buildRegistry()` arm (baseUrl + serviceAccountToken).
5. `libs/integrations/src/grafana-adapter.ts` + its export from `libs/integrations/src/index.ts` —
   an `IntegrationAdapter` with a `configSchema` (`baseUrl` required, `serviceAccountToken` required
   secret) and a `verify()` calling `GET /api/datasources` (research.md R2 — **not** `/api/health`,
   which cannot detect a bad token).
6. `apps/core-api/src/integrations/integrations.service.ts` — `.register(new GrafanaIntegrationAdapter())`
   on the `IntegrationRegistry`, with `VERIFY_BEFORE_SAVE` (the `/api/datasources` call is cheap).

## Reaching the agent (constitution v1.2.0 item 2)

Zero agent-side special-casing, structurally — no file under `libs/diagnosis-agent/` or
`apps/core-api/src/diagnosis/` should appear in this feature's diff, matching
`apps/core-api/src/signals/sc010-no-bespoke-wiring.spec.ts`'s existing structural check:

- `TenantPluginRegistry.listFor(tenantId)` enumerates the org's configured connections and their
  operations — Grafana becomes one more entry once wired, no special case.
- `opening-context.ts`'s `deriveLiveResources`/`widenResourcesForConfiguredSources` grants a
  generic `grafana/query` scope slot the moment an organization has Grafana configured.
- The agent reaches both operations through the fully generic `query_metric` tool (neither is
  reachable through a shortcut tool — research.md R5).
- `libs/diagnosis-agent/src/guards.mjs` gates it the same way it gates every other source:
  `pairedCapability` + `inScope`.

## Connection configuration

For this deployment the connection's `baseUrl` is the compose-internal `http://grafana:3000`,
reachable because core-api and Grafana run on the same host — the identical dogfooding-reachability
caveat already recorded for Prometheus and Loki (spec.md Assumptions): a customer's own,
separately-run Grafana is typically not reachable from a hosted Landfall the same way a public
SaaS API is.
