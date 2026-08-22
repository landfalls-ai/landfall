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
   an `IntegrationAdapter` with `id = 'grafana'`, `name = 'Grafana'`,
   `capabilities = ['telemetry'] as const`, `docsPath = 'integrations/grafana'`, a `configSchema`
   (`baseUrl` `type: 'url'` required, `serviceAccountToken` `type: 'secret'` required) and a
   `verify(config, ctx)` calling `GET /api/datasources` through `ctx.fetchImpl ?? globalThis.fetch`
   (research.md R2 — **not** `/api/health`, which cannot detect a bad token). Every one of those
   field types is real: `libs/integrations/src/types.ts:13` defines
   `type: 'text' | 'secret' | 'url' | 'select'`, and `IntegrationAdapter` (line 44) requires exactly
   `id`/`name`/`capabilities`/`configSchema`/`verify`, with `docsPath` optional.
6. `apps/core-api/src/integrations/integrations.service.ts` — `.register(new GrafanaIntegrationAdapter())`
   appended to the chained `IntegrationRegistry` initializer (line 127-142, alongside
   `PrometheusIntegrationAdapter`/`LokiIntegrationAdapter` — no DI dependency needed, since Grafana
   has no platform-level credential to share), **plus** adding `'grafana'` to the
   `VERIFY_BEFORE_SAVE` `Set` (line 81 — the `/api/datasources` call is cheap). The two are separate
   edits in the same file; registering without the `VERIFY_BEFORE_SAVE` entry would silently make
   spec.md US2 acceptance scenario 2 unmet.

A **seventh, optional** wiring point exists and is genuinely optional: `apps/web/src/lib/sourceMeta.ts`
has a real graceful fallback for an unknown id (line 42 returns `{ id, label: id, glyph:
id.slice(0,2).toUpperCase() }`), so Grafana renders without it — just plainer, exactly as
`coralogix` does today.

## Reaching the agent (constitution v1.2.0 item 2)

Zero agent-side special-casing, structurally — no file under `libs/diagnosis-agent/` or
`apps/core-api/src/diagnosis/` should appear in this feature's diff. Each link below was checked
against the live source during the senior design review:

- `TenantPluginRegistry.listFor(tenantId)` enumerates the org's configured connections and their
  operations — Grafana becomes one more entry once wired, no special case.
- `opening-context.ts`'s `widenResourcesForConfiguredSources` (line 116) is literally
  `sources.filter(...).map((s) => \`${s}/query\`)` — it enumerates no provider by name, so a
  `grafana/query` scope slot appears the moment an organization has Grafana configured, with zero
  edits here. `deriveLiveResources` (line 179) composes it.
- `live-data.ts`'s generic route (lines 288-295) forwards `(source, operation, params)` straight to
  `signals.invoke` for **any** configured source, with no per-source resource map — the branch its
  own comment describes as "a provider added later … is queryable with no change here."
- The agent reaches both operations through the fully generic `query_metric` tool, whose
  `operation` field is `z.string()` (`tools.mjs:100`). Neither is reachable through a shortcut
  tool, which hardcode `'listMetrics'` (`tools.mjs:75`) and `'describeLogGroups'`
  (`tools.mjs:87`) — research.md R5.
- `libs/diagnosis-agent/src/guards.mjs` gates it the same way it gates every other source:
  `pairedCapability` + `inScope` (both source-agnostic, lines 24-34).

`apps/core-api/src/signals/sc010-no-bespoke-wiring.spec.ts` is a related, but **weaker**, guarantee
than a first draft of this contract implied: it asserts that the diagnosis path resolves registries
only through `SignalsService`/`TenantPluginRegistry` and never constructs one itself. It does not —
and cannot — assert anything about which files a given feature's diff touches. The "no diagnosis
file in the diff" expectation is a review check on this feature, backed by the five structural
properties above; it is not something CI enforces.

## Connection configuration

For this deployment the connection's `baseUrl` is the compose-internal `http://grafana:3000`,
reachable because core-api and Grafana run on the same host — the identical dogfooding-reachability
caveat already recorded for Prometheus and Loki (spec.md Assumptions): a customer's own,
separately-run Grafana is typically not reachable from a hosted Landfall the same way a public
SaaS API is.
