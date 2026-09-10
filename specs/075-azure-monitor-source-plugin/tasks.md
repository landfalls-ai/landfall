---
description: "Task list for Azure Monitor Source Plugin"
---

# Tasks: Azure Monitor Source Plugin

**Regenerated 2026-09-11** after the mandatory senior design review (M1/M2/M3/M4/M5/M6, S1-S6,
nits) — supersedes the 2026-08-09 draft entirely (that draft targeted the pre-`pluggable-core`
`buildRegistry` mechanism and is no longer accurate in any respect). Reflects research.md,
data-model.md, contracts/azure-monitor-plugin.md, and spec.md as re-verified/corrected 2026-09-11.

**Input**: Design documents from `/specs/075-azure-monitor-source-plugin/`

**Tests**: Included — per-plugin unit specs (`libs/signals/src/plugins/azure-monitor/`) plus the
shared Testcontainers-free integration spec, mirroring epic #627's shipped convention.

**Sequencing note (research.md R9/S5)**: this feature lands on the same branch as sibling story
#279 (GCP). Tasks marked **[COMBINED]** touch a file with an exact-equality assertion and MUST be
done in the SAME edit as GCP's equivalent task — see #279's tasks.md for its half.

## Phase 1: Plugin + Factory (Foundational)

- [x] T001 Implement `AzureMonitorPluginConfig` (`{ accessToken: string; armBase?: string }`) and
      `AzureMonitorPlugin implements MetricsSource, LogsSource` in
      `libs/signals/src/plugins/azure-monitor/azure-monitor.plugin.ts`: `source = 'azure-monitor'`
      (research.md R0/S1); `operations()` returns `discover`/`queryMetrics`/`discoverLogs`/
      `queryLogs` per contracts/azure-monitor-plugin.md; `invoke()` dispatches all four against
      `armBase` (default `https://management.azure.com`) with `Authorization: Bearer
      {accessToken}`, composing `queryMetrics`/`queryLogs`'s synthetic `timespanStart`/
      `timespanEnd` params into Azure's real combined `timespan=${start}/${end}` string
      (research.md R4/M4) and `queryLogs`/`discoverLogs`'s `subscriptionId`/`resourceGroup`/
      `workspaceName` into the shared ARM workspace resource path (research.md R3/M1); wraps every
      response in `rawResult('azure-monitor', operation, params, raw)`.
- [x] T002 [P] Add `static readonly WINDOWS` (`queryMetrics`/`queryLogs` only, `discover`/
      `discoverLogs` omitted) and `registerWindows('azure-monitor', AzureMonitorPlugin.WINDOWS)` at
      module load (research.md R4/M4), plus `static toSeries`/`static toEntries` shape adapters
      per data-model.md, in the same file as T001.
- [x] T003 [P] Implement `AzureMonitorSourceFactory implements
      SourcePluginFactory<AzureMonitorPluginConfig>` in
      `libs/signals/src/plugins/azure-monitor/factory.ts`: `sourceId = 'azure-monitor'`,
      `integrationId = 'azure'`, `proxyKey = 'azure'` (research.md R0/S1); `credentialSchema`
      (zod: `tenantId`/`clientId`/`clientSecret`, matching `AzureIntegrationAdapter.configSchema`);
      `create()`; `buildFrom()` performing the OAuth2 client-credentials exchange
      (`scope=https://management.azure.com/.default`, the ONE token every operation uses —
      research.md R3/M1) via `deps.fetchImpl ?? fetch`.
- [x] T004 [P] Add `azure?: AzureMonitorPluginConfig` to `SignalsProxyConfig`
      (`libs/signals/src/proxy/proxy.ts`).

**Checkpoint**: `AzureMonitorPlugin`/`AzureMonitorSourceFactory` exist, compile, and are
independently unit-testable — not yet reachable by core-api.

## Phase 2: Registration (the nine hardcoded lists — research.md R9)

- [x] T005 **[COMBINED]** Add `AzureMonitorSourceFactory` to
      `libs/signals/src/registry/default-factories.ts`'s `defaultSourceFactories()` array.
- [x] T006 [P] Export `AzureMonitorPlugin`/`AzureMonitorPluginConfig`/`AzureMonitorSourceFactory`
      from `libs/signals/src/plugins/index.ts` (required for `registerWindows` to run at module
      load — R9 item 5).
- [x] T007 **[COMBINED]** Add `.register(new AzureMonitorSourceFactory())` to
      `apps/core-api/src/signals/tenant-signals.module.ts`'s `buildSourceFactoryRegistry()`.
- [x] T008 **[COMBINED]** Add `'azure-monitor'` to
      `apps/core-api/src/signals/source-factories.spec.ts`'s hardcoded ordered `sourceId` array
      (R9 item 3) — same edit as GCP's `'gcp-monitoring'`.
- [x] T009 **[COMBINED]** Add `'azure-monitor': AzureMonitorPlugin` /
      `'azure-monitor': ['metrics', 'logs']` to `libs/signals/test/kinds.spec.ts`'s
      `PLUGINS`/`EXPECTED_KINDS` maps (R9 item 4).
- [x] T010 [P] Add `azure-monitor: WindowedPluginClass` to `libs/signals/test/window.spec.ts`'s
      `WINDOWED` map (R9 item 8).
- [x] T011 **[COMBINED]** Add `'azure-monitor': { toSeries: AzureMonitorPlugin.toSeries, toEntries:
      AzureMonitorPlugin.toEntries }` to `libs/signals/src/plugins/shape-registry.ts`'s
      `STATIC_SHAPE_BY_SOURCE`, and the matching key to `libs/signals/test/shape-registry.spec.ts`'s
      exact-equality assertion (R9 item 7).
- [x] T012 [P] Add `azure: [AzureMonitorPlugin]` to
      `apps/core-api/src/marketplace/marketplace.service.ts`'s `PLUGIN_BY_INTEGRATION` (R9 item 9).
- [x] T013 [P] Change `AzureIntegrationAdapter.capabilities` from `['cloud']` to `['telemetry',
      'cloud']` in `libs/integrations/src/azure-adapter.ts` (FR-015).
- [x] T014 [P] Add two additive `classifyRaw` fallback branches to
      `libs/dashboard-engine/src/widget-plan/widget-plan.ts` (research.md R4, data-model.md).

**Checkpoint**: `azure-monitor` is a real, resolvable, per-tenant-credentialed, dynamically
discoverable source.

## Phase 3: Tests

- [x] T015 [P] `libs/signals/src/plugins/azure-monitor/azure-monitor.conformance.spec.ts` — the
      per-plugin conformance harness (operations/invoke/window/shape-adapter contract), mirroring
      an existing plugin's `*.conformance.spec.ts`.
- [x] T016 [P] `libs/signals/src/plugins/azure-monitor/azure-monitor.factory.spec.ts` — unit tests
      for `buildFrom`'s token exchange (success, non-2xx refusal, missing `access_token`), and the
      local FR-016 assertion (`AzureIntegrationAdapter.capabilities.includes('telemetry')` AND
      `createDefaultSourceFactoryRegistry().has('azure-monitor')`, research.md R6/R10).
- [x] T017 **[COMBINED]** In `apps/core-api/test/integration/signals.integration-spec.ts`, add
      `startAzureStub()` (token endpoint + every `armBase` route, including the ARM-proxied
      `api/query` route) and an `AzureMonitorPlugin (mock endpoint)` describe block: RAW
      passthrough for all four operations, a 401/unreachable failure case (US2), a two-organization
      isolation case (distinct fixture bearer tokens per org), and update every hardcoded
      all-sources array to include `'azure-monitor'` in the correct sorted position (R9 item 6).
- [x] T018 [P] Extend `apps/core-api/test/integration/signals-readonly.integration-spec.ts`'s
      `buildRegistry()` helper to also register an `azure-monitor` connection.
- [x] T019 [P] Extend `libs/dashboard-engine/test/widget-plan.spec.ts` with the two new
      `classifyRaw` fixtures (metrics-shaped, Log-Analytics-shaped), asserting neither is ever
      classified as the other (SC-005).

**Checkpoint**: `pnpm nx affected -t lint typecheck test --base=origin/dev --head=HEAD` green,
including `shape-registry.spec.ts`, `window.spec.ts`, `source-factories.spec.ts`,
`signals.integration-spec.ts`, `kinds.spec.ts`.

## Phase 4: Integration Definition-of-Done (constitution v1.2.0/v1.3.0, research.md R11/M6)

- [ ] T020 [P] Update `apps/docs/src/pages/integrations/Azure.tsx`'s "Grant a read-only role" step
      to name `Monitoring Reader` + `Log Analytics Reader` (least privilege) alongside the existing
      `Reader` guidance (FR-017).
- [ ] T021 [P] File a follow-up GitHub issue for Azure Monitor incident-triggering (Action Groups
      webhook → `libs/triggers`), referenced in the PR (FR-019).
- [ ] T022 [P] Update `apps/docs/src/pages/architecture/Integrations.tsx`'s Azure row to describe
      the new telemetry-read capability (FR-020).
- [ ] T023 [P] (nit) Add an `'azure-monitor'` entry to `libs/warroom-ui/src/lib/sourceMeta.ts`'s
      `KNOWN_SOURCES`.

## Dependencies

Phase 1 blocks Phase 2 (registration needs the factory to exist) blocks Phase 3 (tests need
registration to exercise end-to-end) — Phase 4 (docs) is independent and can run any time. Within
Phase 2, `[COMBINED]` tasks must land in the same commit as sibling story #279's equivalent task.

## Notes

- No migration, no new endpoint, no new npm dependency anywhere in this feature.
- M1's fix (ARM-proxy for Log Analytics) means there is only ONE token and ONE host — do not
  reintroduce `api.loganalytics.io` or a second `logAnalyticsBase` field.
- Commit after each phase or logical group, with git identity `Jhonny <jhonny@landfalls.ai>`.
