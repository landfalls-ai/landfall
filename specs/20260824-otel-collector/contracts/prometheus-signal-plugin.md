# Contract: Prometheus Signal Plugin

> **Corrected 2026-08-21** (mandatory senior design review). The interface shape and the raw-
> passthrough contract were verified correct as written. Two things were not: the error-handling
> direction (`invoke()` **does** throw; the registry catches), and the registration story
> ("`PluginRegistry.register()` at core-api boot" — that is not how a source becomes available).

Implements the existing `SourcePlugin` interface (`libs/signals/src/plugins/plugin.ts`) — the same
read-only contract `cloudwatch`, `coralogix`, `datadog`, `github` and `sentry` already implement.
No new interface is introduced.

```ts
export interface SourcePlugin {
  readonly source: string; // 'prometheus'
  operations(): OperationDescriptor[];
  invoke(
    operation: string,
    params: Record<string, unknown>,
    ctx: TenantContext,
  ): Promise<RawResult>;
}
```

✅ Verified verbatim against the live file, including that the interface is deliberately read-only
with no write/mutation method.

## `source`

`'prometheus'`

## `operations()`

| Operation | Params | What it does |
|---|---|---|
| `listMetrics` | `{ match?: string }` | Prometheus's `/api/v1/label/__name__/values` — **DISCOVER what exists before querying**. The name is not cosmetic: the agent's `discover_metrics` tool hardcodes the operation string `listMetrics` (`libs/diagnosis-agent/src/tools.mjs`), so a plugin that advertises any other name is simply not reachable from that tool. |
| `instantQuery` | `{ promql: string, time?: string }` | `/api/v1/query` — passthrough, no normalization. |
| `rangeQuery` | `{ promql: string, start: string, end: string, step: string }` | `/api/v1/query_range` — for correlating a metric against an incident's time window. |
| `listAlerts` | `{}` | `/api/v1/alerts` — currently-firing alerts, independent of whether one has already triggered an incident. |

Each descriptor's `description` and `params` reach the investigator agent verbatim: `live-data.ts`
copies `plugin.operations()` into the capability list folded into the agent's opening prompt. They
are the only per-provider vocabulary the agent ever sees, so write them for that reader.

## `invoke()` behavior

Raw passthrough exactly like every other plugin — Prometheus's JSON response is wrapped by
`rawResult(source, operation, params, raw)` and returned verbatim, with no cross-provider
normalization.

**Error direction, corrected**: `invoke()` **throws** on an unknown operation or a
provider/transport failure, and `PluginRegistry.invoke()` catches it into a `RawResult` with
`partial: true` + `error` (`libs/signals/src/registry/registry.ts`: "`invoke()` NEVER throws for a
source failure … It is never a silent empty 'healthy' result"). The earlier wording — "`invoke()`
never throws out to the registry" — inverted this. A plugin that swallows its own errors and
returns a healthy-looking empty result would defeat the graceful-degradation design, which depends
on the distinction between "degraded" and "fine, nothing there".

## How this source actually becomes available

**Not** `PluginRegistry.register()` at core-api boot. `TenantPluginRegistry` is what is bound to
the `PluginRegistry` DI token (feature 046), and it deliberately **throws** from `list()` and
`get()` because telemetry sources are per organization. `createPluginRegistry()` is the only place
`register()` is ever called, and it is called once per (organization, connection).

Six wiring points, all required, none optional:

1. `libs/signals/src/plugins/prometheus/prometheus.plugin.ts` — the plugin.
2. `libs/signals/src/plugins/index.ts` — export the class and its config type.
3. `libs/signals/src/proxy/proxy.ts` — a `prometheus?: PrometheusPluginConfig` member on
   `SignalsProxyConfig` and `if (config.prometheus) registry.register(new PrometheusPlugin(config.prometheus));`
   in `createPluginRegistry()`.
4. `apps/core-api/src/signals/tenant-credential-resolver.ts` — a `prometheus: 'prometheus'` entry in
   `SOURCE_TO_INTEGRATION` (whose own comment: "a source absent from it is not a telemetry source
   an organization can configure, and is therefore never offered") plus a `buildRegistry()` arm.
5. `libs/integrations/src/prometheus-adapter.ts` + its export from `libs/integrations/src/index.ts`
   — an `IntegrationAdapter` with a `configSchema` (at minimum a `baseUrl`; optional bearer/basic
   auth for a customer's protected Prometheus) and a `verify()`. Without it there is no wizard
   field set, so no connection can ever be stored, so the resolver refuses the source forever.
6. `apps/core-api/src/integrations/integrations.service.ts` — `.register(new PrometheusIntegrationAdapter())`
   on the `IntegrationRegistry`, and a decision on `VERIFY_BEFORE_SAVE` (verify is one cheap
   `/api/v1/status/buildinfo` call, so including it is reasonable).

## Reaching the agent (constitution v1.2.0 item 2)

Zero agent-side special-casing, and this is structural rather than a promise:

- `TenantPluginRegistry.listFor(tenantId)` enumerates the org's configured connections and their
  operations.
- `apps/core-api/src/diagnosis/opening-context.ts`'s `deriveLiveResources` /
  `widenResourcesForConfiguredSources` grants one generic `${source}/query` scope slot per
  configured source — its docstring states outright that "a newly added `SourcePlugin` becomes
  reachable with zero changes here".
- The agent reads through the generic `query_metric` tool with `source: 'prometheus'`,
  `resource: 'prometheus/query'`, `operation:` one of the four above, and free-form `params`.
- `libs/diagnosis-agent/src/guards.mjs` gates it: `pairedCapability` requires the named source to
  advertise the named operation, and `inScope` additionally requires the resource to be in
  `ctx.scope.resources`.

The verification that this held is therefore structural, in the spirit of
`apps/core-api/src/signals/sc010-no-bespoke-wiring.spec.ts`: **no file under
`libs/diagnosis-agent/` or `apps/core-api/src/diagnosis/` appears in this feature's diff.**

## Connection configuration

For this deployment the connection's `baseUrl` is the compose-internal `http://prometheus:9090`,
reachable because core-api runs on the same host. That is a real limitation of Prometheus as a
*customer-facing* source — a customer's Prometheus is typically not reachable from Landfall — and
is recorded in spec.md's Assumptions rather than left to be discovered later.
