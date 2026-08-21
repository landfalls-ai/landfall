# Contract: Loki Signal Plugin

Implements the existing `SourcePlugin` interface (`libs/signals/src/plugins/plugin.ts`) — the same
read-only contract `cloudwatch`, `coralogix`, `datadog`, `github`, `sentry`, and `prometheus`
already implement. No new interface is introduced.

```ts
export interface SourcePlugin {
  readonly source: string; // 'loki'
  operations(): OperationDescriptor[];
  invoke(
    operation: string,
    params: Record<string, unknown>,
    ctx: TenantContext,
  ): Promise<RawResult>;
}
```

## `source`

`'loki'`

## `operations()`

| Operation | Params | What it does |
|---|---|---|
| `describeLogGroups` | `{ label?: string }` (defaults to `container`) | Loki's `/loki/api/v1/label/<label>/values` — **DISCOVER what exists before querying**. Deliberately named to match the agent's `discover_log_groups` shortcut tool, which hardcodes the operation string `describeLogGroups` (`libs/diagnosis-agent/src/tools.mjs`) — research.md R5. A plugin that advertised any other name here would only be reachable through the fully generic `query_metric` tool, the way Coralogix's own `discover` operation is today. |
| `queryRange` | `{ logql: string, start: string, end: string, limit?: number, direction?: 'forward' \| 'backward' }` | `/loki/api/v1/query_range` — the main read path, for correlating log lines against an incident's time window. Passthrough, no normalization. |
| `queryInstant` | `{ logql: string, time?: string, limit?: number }` | `/loki/api/v1/query` — an instant LogQL query (e.g. an aggregate count at the current moment). |
| `listLabels` | `{}` | `/loki/api/v1/labels` — which label names exist at all, for building a more targeted query than `describeLogGroups` alone supports. |

Each descriptor's `description` and `params` reach the investigator agent verbatim (`live-data.ts`
copies `plugin.operations()` into the capability list folded into the agent's opening prompt) — the
only per-provider vocabulary the agent ever sees for this source.

## `invoke()` behavior

Raw passthrough exactly like every other plugin — Loki's JSON response is wrapped by
`rawResult(source, operation, params, raw)` and returned verbatim, with no cross-provider
normalization. `invoke()` **throws** on an unknown operation or a provider/transport failure;
`PluginRegistry.invoke()` (not this plugin) catches it into a `RawResult` with `partial: true` +
`error` — the same graceful-degradation contract every other plugin follows. This plugin does not
swallow its own errors into a healthy-looking empty result.

## How this source becomes available

Same six wiring points as Prometheus's own contract (`prometheus-signal-plugin.md`), same
mechanism (`TenantPluginRegistry` → `createPluginRegistry()` per (organization, connection), never
a boot-time `PluginRegistry.register()`):

1. `libs/signals/src/plugins/loki/loki.plugin.ts` — the plugin.
2. `libs/signals/src/plugins/index.ts` — export the class and its config type.
3. `libs/signals/src/proxy/proxy.ts` — a `loki?: LokiPluginConfig` member on `SignalsProxyConfig`
   and `if (config.loki) registry.register(new LokiPlugin(config.loki));` in
   `createPluginRegistry()`.
4. `apps/core-api/src/signals/tenant-credential-resolver.ts` — a `loki: 'loki'` entry in
   `SOURCE_TO_INTEGRATION` plus a `buildRegistry()` arm, mirroring the `prometheus` arm exactly
   (baseUrl + optional bearer/basic auth).
5. `libs/integrations/src/loki-adapter.ts` + its export from `libs/integrations/src/index.ts` — an
   `IntegrationAdapter` with a `configSchema` (`baseUrl` required; optional bearer/basic auth) and
   a `verify()` calling Loki's own `/ready` (cheap, unauthenticated-by-Loki-itself, read-only —
   exists purely to answer "is this actually a reachable Loki").
6. `apps/core-api/src/integrations/integrations.service.ts` — `.register(new LokiIntegrationAdapter())`
   on the `IntegrationRegistry`, with `VERIFY_BEFORE_SAVE` (the `/ready` call is cheap).

## Reaching the agent (constitution v1.2.0 item 2)

Zero agent-side special-casing, structurally — no file under `libs/diagnosis-agent/` or
`apps/core-api/src/diagnosis/` should appear in this feature's diff, matching
`apps/core-api/src/signals/sc010-no-bespoke-wiring.spec.ts`'s existing structural check:

- `TenantPluginRegistry.listFor(tenantId)` enumerates the org's configured connections and their
  operations — Loki becomes one more entry once wired, no special case.
- `opening-context.ts`'s `deriveLiveResources`/`widenResourcesForConfiguredSources` grants a
  generic `loki/query` scope slot the moment an organization has Loki configured.
- The agent reaches it through `discover_log_groups` (hardcoded `describeLogGroups`, above) and
  the fully generic `query_metric` tool for everything else.
- `libs/diagnosis-agent/src/guards.mjs` gates both the same way it gates every other source:
  `pairedCapability` + `inScope`.

## Connection configuration

For this deployment the connection's `baseUrl` is the compose-internal `http://loki:3100`,
reachable because core-api and Loki run on the same host — the identical dogfooding-reachability
caveat already recorded for Prometheus (spec.md Assumptions): a customer's own, separately-run
Loki is typically not reachable from a hosted Landfall the same way a public SaaS API is, which is
why this integration is documented as such rather than promised turnkey for every deployment
topology.
