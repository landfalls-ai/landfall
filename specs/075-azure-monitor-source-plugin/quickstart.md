# Quickstart: Azure Monitor Source Plugin

## Verify the read path locally (no real Azure tenant needed)

1. `pnpm nx run signals:test` — runs `libs/signals` unit coverage including the new `AzureMonitorPlugin` operation/dispatch tests.
2. `pnpm nx run-many -t test:integration --projects=core-api` — runs `signals.integration-spec.ts` (extended with `startAzureStub()`) and `signals-readonly.integration-spec.ts`, proving:
   - An organization with only Azure configured is offered `azure` and nothing else.
   - `discover` / `queryMetrics` / `queryLogs` each return the stub's canned payload byte-identical, wrapped in `RawResult` provenance.
   - A stub-forced 401 (revoked secret) or connection-refused (unreachable) surfaces as a `partial`/refused result, never an empty success.
   - Two tenants configured with distinct fixture service principals reach the stub using only their own token — asserted at the stub's own request-inspection boundary.
   - Azure never appears in any write-capable code path (`signals-readonly.integration-spec.ts`'s existing structural sweep, extended to cover the new plugin file).

## Manually exercise against a real Azure tenant (optional, operator-only)

1. In the integrations wizard, connect Azure with a real service principal (tenant ID, client ID, client secret) that has been granted the `Monitoring Reader` role on a subscription/resource and `Log Analytics Reader` on a workspace.
2. Ask the diagnosis agent (in a live incident) to discover and query that resource's metrics, and to run a KQL query against the workspace.
3. Confirm the agent's tool-call trace shows `source: 'azure'`, `operation: 'queryMetrics'`/`'queryLogs'`, and that the returned payload matches what the Azure Portal / `az monitor metrics list` / a Log Analytics KQL query shows for the same resource/timespan.

## What changed, file by file

- `libs/signals/src/plugins/azure-monitor/azure-monitor.plugin.ts` — new, `AzureMonitorPlugin`.
- `libs/signals/src/proxy/proxy.ts` — new optional `azure?` slot on `SignalsProxyConfig`; `createPluginRegistry` registers it when present.
- `apps/core-api/src/signals/tenant-credential-resolver.ts` — `SOURCE_TO_INTEGRATION.azure`, and a `buildRegistry` branch performing the token exchange and constructing the plugin.
- `libs/integrations/src/azure-adapter.ts` — `capabilities` becomes `['telemetry', 'cloud']`.
- `libs/dashboard-engine/src/widget-plan/widget-plan.ts` — two additive `classifyRaw` branches for Azure Monitor metrics and Log Analytics shapes.
- `apps/core-api/test/integration/signals.integration-spec.ts` — `startAzureStub()` + an `AzureMonitorPlugin (mock endpoint)` describe block, mirroring the existing Datadog block.
- `apps/core-api/test/integration/signals-readonly.integration-spec.ts` — extended to sweep the new plugin file for write-capable calls.

No migration. No new endpoint. No new npm dependency.
