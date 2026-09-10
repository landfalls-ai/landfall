---
description: "Task list for GCP Cloud Monitoring Source Plugin"
---

# Tasks: GCP Cloud Monitoring Source Plugin

**Regenerated 2026-09-11** after the mandatory senior design review (M1/M2/M3/M4/M5/M6, S1-S6,
nits) — supersedes the 2026-08-09 draft entirely. Reflects research.md, data-model.md,
contracts/gcp-monitoring-plugin.md, and spec.md as re-verified/corrected 2026-09-11.

**Input**: Design documents from `/specs/076-gcp-cloud-monitoring-source-plugin/`

**Tests**: Included — per-plugin unit specs (`libs/signals/src/plugins/gcp-monitoring/`) plus the
shared Testcontainers-free integration spec.

**Sequencing note (research.md R9/S5)**: this feature lands on the same branch as sibling story
#278 (Azure). Tasks marked **[COMBINED]** touch a file with an exact-equality assertion and MUST
be done in the SAME edit as Azure's equivalent task in `../075-azure-monitor-source-plugin/tasks.md`.

## Phase 1: Plugin + Factory (Foundational)

- [x] T001 Implement `GcpMonitoringPluginConfig` (`{ accessToken, projectId, monitoringBase?,
      loggingBase? }`) and `GcpMonitoringPlugin implements MetricsSource, LogsSource` in
      `libs/signals/src/plugins/gcp-monitoring/gcp-monitoring.plugin.ts`: `source =
      'gcp-monitoring'` (research.md R0/S1); `operations()` returns `discover`/`queryMetrics`/
      `discoverLogs`/`queryLogs` per contracts/gcp-monitoring-plugin.md; `invoke()` dispatches
      `discover`/`queryMetrics` against `monitoringBase` (default
      `https://monitoring.googleapis.com`) and `discoverLogs`/`queryLogs` against `loggingBase`
      (default `https://logging.googleapis.com`), folding `queryLogs`'s synthetic `startTime`/
      `endTime` params into an appended `timestamp >= "..." AND timestamp <= "..."` filter clause
      (research.md R4/M5); wraps every response in `rawResult('gcp-monitoring', operation, params,
      raw)`.
- [x] T002 [P] Add `static readonly WINDOWS` (`queryMetrics`: real params `interval.startTime`/
      `interval.endTime`; `queryLogs`: synthetic `startTime`/`endTime`; `discover`/`discoverLogs`
      omitted) and `registerWindows('gcp-monitoring', GcpMonitoringPlugin.WINDOWS)` at module load
      (research.md R4/M5 — `logs.window` MUST be a real object, never `undefined`), plus `static
      toSeries`/`static toEntries` shape adapters per data-model.md, in the same file as T001.
- [x] T003 [P] Implement `GcpMonitoringSourceFactory implements
      SourcePluginFactory<GcpMonitoringPluginConfig>` in
      `libs/signals/src/plugins/gcp-monitoring/factory.ts`: `sourceId = 'gcp-monitoring'`,
      `integrationId = 'gcp'`, `proxyKey = 'gcp'` (research.md R0/S1); `credentialSchema` (zod:
      `serviceAccountJson`, matching `GcpIntegrationAdapter.configSchema`); `create()`;
      `buildFrom()` parsing the service-account JSON, signing an RS256 JWT-bearer assertion whose
      `scope` claim is **`'https://www.googleapis.com/auth/monitoring.read
      https://www.googleapis.com/auth/logging.read'`** (research.md R5/M2 — NOT
      `cloud-platform.read-only`; add a comment cross-referencing `gcp-adapter.ts`'s divergent
      scope, research.md S6), and exchanging it via `deps.fetchImpl ?? fetch`.
- [x] T004 [P] Add `gcp?: GcpMonitoringPluginConfig` to `SignalsProxyConfig`
      (`libs/signals/src/proxy/proxy.ts`).

**Checkpoint**: `GcpMonitoringPlugin`/`GcpMonitoringSourceFactory` exist, compile, and are
independently unit-testable.

## Phase 2: Registration (the nine hardcoded lists — research.md R9)

- [x] T005 **[COMBINED]** Add `GcpMonitoringSourceFactory` (alongside Azure's
      `AzureMonitorSourceFactory`) to `libs/signals/src/registry/default-factories.ts`'s
      `defaultSourceFactories()` array.
- [x] T006 [P] Export `GcpMonitoringPlugin`/`GcpMonitoringPluginConfig`/
      `GcpMonitoringSourceFactory` from `libs/signals/src/plugins/index.ts`.
- [x] T007 **[COMBINED]** Add `.register(new GcpMonitoringSourceFactory())` (alongside Azure's) to
      `apps/core-api/src/signals/tenant-signals.module.ts`'s `buildSourceFactoryRegistry()`.
- [x] T008 **[COMBINED]** Add `'gcp-monitoring'` (alongside `'azure-monitor'`) to
      `apps/core-api/src/signals/source-factories.spec.ts`'s hardcoded ordered `sourceId` array
      (R9 item 3) — SAME edit as Azure's T008.
- [x] T009 **[COMBINED]** Add `'gcp-monitoring': GcpMonitoringPlugin` /
      `'gcp-monitoring': ['metrics', 'logs']` to `libs/signals/test/kinds.spec.ts`'s
      `PLUGINS`/`EXPECTED_KINDS` maps (R9 item 4).
- [x] T010 [P] Add `'gcp-monitoring': WindowedPluginClass` to `libs/signals/test/window.spec.ts`'s
      `WINDOWED` map (R9 item 8).
- [x] T011 **[COMBINED]** Add `'gcp-monitoring': { toSeries: GcpMonitoringPlugin.toSeries,
      toEntries: GcpMonitoringPlugin.toEntries }` to
      `libs/signals/src/plugins/shape-registry.ts`'s `STATIC_SHAPE_BY_SOURCE`, and the matching
      key to `libs/signals/test/shape-registry.spec.ts`'s exact-equality assertion (R9 item 7) —
      SAME edit as Azure's T011.
- [x] T012 [P] Add `gcp: [GcpMonitoringPlugin]` to
      `apps/core-api/src/marketplace/marketplace.service.ts`'s `PLUGIN_BY_INTEGRATION` (R9 item 9).
- [x] T013 [P] Change `GcpIntegrationAdapter.capabilities` from `['cloud']` to `['telemetry',
      'cloud']` in `libs/integrations/src/gcp-adapter.ts` (FR-015); add a comment cross-referencing
      the factory's divergent, narrower scope pair (research.md S6).
- [x] T014 [P] Add two additive `classifyRaw` fallback branches to
      `libs/dashboard-engine/src/widget-plan/widget-plan.ts` (research.md R4, data-model.md).

**Checkpoint**: `gcp-monitoring` is a real, resolvable, per-tenant-credentialed, dynamically
discoverable source.

## Phase 3: Tests

- [x] T015 [P] `libs/signals/src/plugins/gcp-monitoring/gcp-monitoring.conformance.spec.ts` — the
      per-plugin conformance harness.
- [x] T016 [P] `libs/signals/src/plugins/gcp-monitoring/gcp-monitoring.factory.spec.ts` — unit
      tests for `buildFrom`'s JWT-bearer exchange (success, non-2xx refusal, missing
      `access_token`), asserting the request's `scope` field equals the CORRECTED
      `monitoring.read logging.read` string (regression guard for M2), signed with a test-fixture
      RSA keypair (mirroring `gcp-adapter.spec.ts`), plus the local FR-016 assertion.
- [x] T017 **[COMBINED]** In `apps/core-api/test/integration/signals.integration-spec.ts`, add
      `startGcpStub()` (token/`metricDescriptors`/`timeSeries`/`logs`/`entries:list` routes) and a
      `GcpMonitoringPlugin (mock endpoint)` describe block: RAW passthrough for all four
      operations, a 401/unreachable failure case (US2), a two-organization isolation case, and
      update every hardcoded all-sources array to include `'gcp-monitoring'` in the correct sorted
      position (R9 item 6) — SAME edit as Azure's T017.
- [x] T018 [P] Extend `apps/core-api/test/integration/signals-readonly.integration-spec.ts`'s
      `buildRegistry()` helper to also register a `gcp-monitoring` connection.
- [x] T019 [P] Extend `libs/dashboard-engine/test/widget-plan.spec.ts` with the two new
      `classifyRaw` fixtures (Cloud-Monitoring-shaped, Cloud-Logging-shaped).

**Checkpoint**: `pnpm nx affected -t lint typecheck test --base=origin/dev --head=HEAD` green,
including `shape-registry.spec.ts`, `window.spec.ts`, `source-factories.spec.ts`,
`signals.integration-spec.ts`, `kinds.spec.ts`.

## Phase 4: Integration Definition-of-Done (constitution v1.2.0/v1.3.0, research.md R11/M6)

- [ ] T020 [P] Update `apps/docs/src/pages/integrations/Gcp.tsx`'s connection guide to name
      `roles/monitoring.viewer` + `roles/logging.viewer` (FR-017).
- [ ] T021 [P] File a follow-up GitHub issue for GCP incident-triggering (Cloud Monitoring
      notification-channel webhook → `libs/triggers`), referenced in the PR (FR-019).
- [ ] T022 [P] Update `apps/docs/src/pages/architecture/Integrations.tsx`'s GCP row to describe the
      new telemetry-read capability (FR-020).
- [ ] T023 [P] (nit) Add a `'gcp-monitoring'` entry to `libs/warroom-ui/src/lib/sourceMeta.ts`'s
      `KNOWN_SOURCES`.

## Dependencies

Phase 1 blocks Phase 2 blocks Phase 3; Phase 4 is independent. `[COMBINED]` tasks must land in the
same commit as sibling story #278's equivalent task.

## Notes

- No migration, no new endpoint, no new npm dependency anywhere in this feature.
- M2's fix (corrected scope) is the single highest-priority correctness item in this feature — a
  regression back to `cloud-platform.read-only` silently 403s every metrics read in production.
- Commit after each phase or logical group, with git identity `Jhonny <jhonny@landfalls.ai>`.
