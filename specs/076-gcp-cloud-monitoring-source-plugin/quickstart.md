# Quickstart: GCP Cloud Monitoring Source Plugin

## Verify the read path locally (no real GCP project needed)

1. `pnpm nx run signals:test` — runs `libs/signals` unit coverage including the new `GcpMonitoringPlugin` operation/dispatch tests.
2. `pnpm nx run-many -t test:integration --projects=core-api` — runs `signals.integration-spec.ts` (extended with `startGcpStub()`) and `signals-readonly.integration-spec.ts`, proving:
   - An organization with only GCP configured is offered `gcp` and nothing else.
   - `discover` / `queryMetrics` / `queryLogs` each return the stub's canned payload byte-identical, wrapped in `RawResult` provenance.
   - A stub-forced 401/403 (revoked service account) or connection-refused (unreachable) surfaces as a `partial`/refused result, never an empty success.
   - Two tenants configured with distinct fixture service accounts reach the stub using only their own token — asserted at the stub's own request-inspection boundary.
   - GCP never appears in any write-capable code path (`signals-readonly.integration-spec.ts`'s existing structural sweep, extended to cover the new plugin file).

## Manually exercise against a real GCP project (optional, operator-only)

1. In the integrations wizard, connect GCP with a real service-account JSON key that has been granted the `roles/monitoring.viewer` and `roles/logging.viewer` IAM roles on a project.
2. Ask the diagnosis agent (in a live incident) to discover and query that project's Cloud Monitoring metrics, and to run a query against Cloud Logging.
3. Confirm the agent's tool-call trace shows `source: 'gcp'`, `operation: 'queryMetrics'`/`'queryLogs'`, and that the returned payload matches what the Google Cloud Console / `gcloud monitoring time-series list` / `gcloud logging read` shows for the same project and time window.

## What changed, file by file

- `libs/signals/src/plugins/gcp-monitoring/gcp-monitoring.plugin.ts` — new, `GcpMonitoringPlugin`.
- `libs/signals/src/proxy/proxy.ts` — new optional `gcp?` slot on `SignalsProxyConfig`; `createPluginRegistry` registers it when present.
- `apps/core-api/src/signals/tenant-credential-resolver.ts` — `SOURCE_TO_INTEGRATION.gcp`, and a `buildRegistry` branch performing the JWT-bearer exchange and constructing the plugin.
- `libs/integrations/src/gcp-adapter.ts` — `capabilities` becomes `['telemetry', 'cloud']`.
- `libs/dashboard-engine/src/widget-plan/widget-plan.ts` — two additive `classifyRaw` branches for Cloud Monitoring metrics and Cloud Logging shapes.
- `apps/core-api/test/integration/signals.integration-spec.ts` — `startGcpStub()` + a `GcpMonitoringPlugin (mock endpoint)` describe block, mirroring the existing Datadog block.
- `apps/core-api/test/integration/signals-readonly.integration-spec.ts` — extended to sweep the new plugin file for write-capable calls.

No migration. No new endpoint. No new npm dependency.
