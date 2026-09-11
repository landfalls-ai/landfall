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
3. Confirm the agent's tool-call trace shows `source: 'gcp-monitoring'`, `operation: 'queryMetrics'`/`'queryLogs'`, and that the returned payload matches what the Google Cloud Console / `gcloud monitoring time-series list` / `gcloud logging read` shows for the same project and time window.

## What changed, file by file

**Corrected 2026-09-11** — the credential-proxy mechanism named below (`tenant-credential-resolver.ts`
gaining a `buildRegistry` branch) was replaced by `specs/20260906-202137-pluggable-core`'s
factory-registry refactor before this feature could implement it; see `research.md`'s R0 and
`plan.md`'s Project Structure for the corrected file list.

- `libs/signals/src/plugins/gcp-monitoring/gcp-monitoring.plugin.ts` — new, `GcpMonitoringPlugin implements MetricsSource, LogsSource`.
- `libs/signals/src/plugins/gcp-monitoring/factory.ts` — new, `GcpMonitoringSourceFactory implements SourcePluginFactory<GcpMonitoringPluginConfig>` (performs the RS256-signed JWT-bearer exchange in `buildFrom`).
- `libs/signals/src/plugins/index.ts` — new `GcpMonitoringPlugin` export (registers its `WINDOWS` table at module load).
- `libs/signals/src/registry/default-factories.ts` — `defaultSourceFactories()` gains `new GcpMonitoringSourceFactory()`.
- `libs/signals/src/proxy/proxy.ts` — new optional `gcp?` slot on `SignalsProxyConfig`; `createPluginRegistry` registers it when present (unchanged shape).
- ~~`apps/core-api/src/signals/tenant-credential-resolver.ts` — `SOURCE_TO_INTEGRATION.gcp`, and a `buildRegistry` branch performing the JWT-bearer exchange and constructing the plugin.~~ Superseded: `SOURCE_TO_INTEGRATION`/`INTEGRATION_TO_SOURCE` are derived automatically once the factory is registered; no edit to this file.
- `apps/core-api/src/signals/tenant-signals.module.ts` — `buildSourceFactoryRegistry()` gains `.register(new GcpMonitoringSourceFactory())`.
- `apps/core-api/src/signals/source-factories.spec.ts` — the hardcoded ordered `sourceId` array gains `'gcp-monitoring'`.
- `libs/signals/test/kinds.spec.ts` — `PLUGINS`/`EXPECTED_KINDS` gain a `'gcp-monitoring'` entry.
- `libs/integrations/src/gcp-adapter.ts` — `capabilities` becomes `['telemetry', 'cloud']`.
- `libs/dashboard-engine/src/widget-plan/widget-plan.ts` — two additive `classifyRaw` branches, kept as a secondary fallback behind `GcpMonitoringPlugin`'s own `toSeries`/`toEntries` adapters.
- `apps/core-api/test/integration/signals.integration-spec.ts` — `startGcpStub()` + a `GcpMonitoringPlugin (mock endpoint)` describe block, mirroring the existing Datadog block; any hardcoded all-sources array updated to include `'gcp-monitoring'`.
- `apps/core-api/test/integration/signals-readonly.integration-spec.ts` — extended to sweep the new plugin file for write-capable calls.

No migration. No new endpoint. No new npm dependency.
