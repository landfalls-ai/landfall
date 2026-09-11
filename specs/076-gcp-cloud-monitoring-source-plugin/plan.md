# Implementation Plan: GCP Cloud Monitoring Source Plugin

**Branch**: `076-gcp-cloud-monitoring-source-plugin` | **Date**: 2026-08-09 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/076-gcp-cloud-monitoring-source-plugin/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

**Re-planned 2026-09-11** against current `dev` (`bff795c2`), superseding the 2026-08-09 draft
below wherever the two disagree — see `research.md`'s R0/CORRECTED blocks and the Clarifications
session in `spec.md`, mirroring sibling story #278's (Azure) identical re-plan. **Second pass,
2026-09-11 (post senior design review)**: the review found this document's "verified against docs"
OAuth-scope claim was wrong (M2: `cloud-platform.read-only` does not authorize Cloud Monitoring
reads — fixed by requesting `monitoring.read`+`logging.read` instead; research.md R5), a
window-vocabulary bug that would have silently disabled log shaping (M5: `logs.window` must be a
real `WindowSpec`, never `undefined`; research.md R4), and a registration-list undercount (M3:
nine lists, not six; research.md R9), among other findings (S1: `sourceId` is `'gcp-monitoring'`,
not the bare `'gcp'` integration namespace). The product-level shape is unchanged: add
`gcp-monitoring` as a read-only telemetry `SourcePlugin`, closing the gap where a GCP integration
is configurable and passes `verify()` but the diagnosis agent can never actually read Cloud
Monitoring metrics or Cloud Logging entries from it.

**What changed since the original plan**: identical situation to sibling story #278 —
`specs/20260906-202137-pluggable-core` replaced the per-source `if` ladders with a
`SourcePluginFactory` registry, and epic #627 proved that pattern out with three more sources,
fixing a class of registration-list and cache-keying bugs along the way. This plan now targets
that mechanism directly: `GcpMonitoringPlugin` (the read-only `SourcePlugin`, backed by direct
`fetch` + `node:crypto`'s RS256 signing — no new SDK dependency, matching
`GcpIntegrationAdapter.verify()`'s existing precedent) plus a new sibling
`GcpMonitoringSourceFactory` (`SourcePluginFactory<GcpMonitoringPluginConfig>`) that performs the
JWT-bearer token exchange inside its own `buildFrom`, called by `TenantCredentialResolver` exactly
once per 60-second credential-cache window. `GcpMonitoringSourceFactory.sourceId = 'gcp-monitoring'`,
`.integrationId = 'gcp'`, `.proxyKey = 'gcp'` (research.md R0/S1 — sourceId no longer equals the
bare integration id, matching sibling story #278's identical correction), mirroring
`CoralogixSourceFactory`'s single-source-per-integration shape — none of epic #627's
`PRIMARY_SOURCE_OVERRIDES`/multi-source cache-key machinery is triggered.

`GcpIntegrationAdapter.capabilities` still gains `telemetry` in the same change. The original plan
tied this to sibling story #276's standing regression test; #276 has not shipped (still open,
0/12 sub-issues — Clarifications Q1), so this feature carries its own local assertion of the same
invariant instead, forward-compatible with #276 landing later.

Two real gaps found during this re-plan (not assumed away), both direct parallels of sibling
story #278's findings:
1. `classifyRaw` is no longer the primary shape-detection mechanism — `GcpMonitoringPlugin` now
   implements both `MetricsSource`/`LogsSource` canonical capabilities (mirroring `CloudWatchPlugin`
   and sibling story #278's `AzureMonitorPlugin`), with the two original `classifyRaw` branches
   kept as a harmless secondary fallback.
2. `LogsCapability.streams()` is a REQUIRED method on any `LogsSource` plugin, and Cloud Logging
   genuinely has a dedicated discovery endpoint (`logging.googleapis.com/v2/{parent}/logs`,
   "ListLogs") the original research pass didn't find because the requirement to have one didn't
   exist yet — added as a fourth operation, `discoverLogs` (research.md's corrected R3).

## Technical Context

**Language/Version**: TypeScript (Node.js), matching the rest of the monorepo.
**Primary Dependencies**: None new. Direct `fetch` + `node:crypto`'s `createSign` (already used by `GcpIntegrationAdapter.verify()`); no Google Cloud SDK added (Principle I — evaluated and rejected in research.md R1).
**Storage**: N/A — no migration, no new Prisma model. Reuses the existing `IntegrationConfig`/`ConfigStore` row GCP already has from feature 018i/041.
**Testing**: Jest unit tests (`libs/signals`) — a plugin-local `gcp-monitoring.factory.spec.ts` + `gcp-monitoring.conformance.spec.ts`, matching every existing plugin directory's convention (research.md R7 CORRECTED) — plus the Testcontainers-free integration spec (`apps/core-api/test/integration/signals.integration-spec.ts`, extended with a local HTTP stub — no real Google Cloud project), the existing `signals-readonly.integration-spec.ts` structural sweep, and `libs/signals/test/kinds.spec.ts`'s per-plugin kind audit — all four extended (research.md R9). JWT assertions signed with a test-fixture RSA keypair, mirroring `gcp-adapter.spec.ts`'s existing convention.
**Target Platform**: Linux server (NestJS `core-api`), same as every other signals plugin.
**Project Type**: Backend library addition (`libs/signals`, including a new `SourcePluginFactory`) + registering it across nine hardcoded lists (research.md R9) + a one-line capability-flag change in `libs/integrations` + two docs-site page updates (FR-017/FR-020). No frontend change, no new deployable.
**Performance Goals**: No new goal beyond the existing per-source contract — one token exchange (including one RS256 signing operation) per 60s cache window per (tenant, connection), not per read.
**Constraints**: Read-only (no write operation exposed, ever) — enforced by the existing `signals-readonly.integration-spec.ts` structural sweep. No plaintext credential (service-account private key or exchanged bearer token) reaches Redis — process-memory only, bounded by the existing 60s cache (FR-014).
**Scale/Scope**: One new plugin + one new factory, nine registration-list entries (research.md R9), one capability-flag flip, two `classifyRaw` fallback branches, one filed follow-up issue (incident-triggering deferral, FR-019), two docs-site page edits. Zero new tables, zero new endpoints, zero new npm dependencies.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Note |
|---|---|---|
| I. Buy/Adopt Over Build | PASS | No new dependency — direct `fetch` + `node:crypto`, matching the existing `verify()` precedent (research.md R1). |
| II. Security & Multi-Tenant Isolation | PASS | Reuses `TenantCredentialResolver`'s existing per-`(tenantId, source, connectionId, accountId)` cache key (already keyed by source, not integrationId, since epic #627's R2c fix) and RLS-backed `ConfigStore` read; no new isolation surface introduced. |
| III. Scale & Statelessness | PASS | The exchanged bearer token lives only inside the per-connection plugin instance held by the existing 60s in-process cache — no new persistent or cross-request state, no new global. |
| IV. Event-Sourced Truth & Auditability | PASS | No new event type; `RawResult`'s existing provenance envelope is unchanged and applies to GCP identically. |
| V. Human-in-the-Loop | PASS | Read-only plugin — no state-changing operation is exposed, so no approval gate applies (there is nothing to approve). |
| VI. Monorepo & NestJS Discipline | PASS | Pure addition inside existing `libs/signals` / `apps/core-api` / `libs/integrations` — no new service, no new app. |
| VII. Spec-Driven & Test-Backed | PASS | This plan + research.md + data-model.md + contracts/ + quickstart.md; tasks.md (regeneration, next phase — out of scope for this re-plan) must enumerate test coverage per FR/SC, including the corrected classifyRaw-is-a-fallback mechanism (R4) and the registration-list tasks (R9). |

No violations. No Complexity Tracking entry needed.

**Post-Phase-1 re-check (2026-09-11)**: still no new table, endpoint, event type, or external
dependency. The mechanism correction (factory registry instead of resolver `if`-branch, canonical
`MetricsSource`/`LogsSource` capabilities instead of a `classifyRaw`-only path) changes *where*
code lives, not what any principle evaluates — all 7 still PASS.

## Project Structure

### Documentation (this feature)

```text
specs/076-gcp-cloud-monitoring-source-plugin/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
│   └── gcp-monitoring-plugin.md
└── tasks.md             # Phase 2 output — EXISTS from the 2026-08-09 draft but targets the
                          # now-superseded mechanism (direct buildRegistry edits); STALE, must be
                          # regenerated by /speckit-tasks before implementation, not used as-is.
```

### Source Code (repository root)

```text
libs/signals/src/
├── plugins/
│   ├── gcp-monitoring/
│   │   ├── gcp-monitoring.plugin.ts          # NEW — GcpMonitoringPlugin (source = 'gcp-monitoring') implements MetricsSource, LogsSource
│   │   ├── factory.ts                        # NEW — GcpMonitoringSourceFactory (sourceId 'gcp-monitoring', integrationId/proxyKey 'gcp')
│   │   ├── gcp-monitoring.factory.spec.ts    # NEW — per-plugin unit tests (research.md R7)
│   │   └── gcp-monitoring.conformance.spec.ts # NEW — per-plugin conformance harness
│   ├── azure-monitor/{azure-monitor.plugin.ts,factory.ts} # sibling story #278 — same-shape precedent, lands in the SAME edit to the shared lists below (R9 sequencing note)
│   ├── datadog/{datadog.plugin.ts,factory.ts}             # reference pattern: fetch-based, dual metrics+logs (research.md R1/S2)
│   ├── cloudwatch/{cloudwatch.plugin.ts,factory.ts}       # reference pattern: implementing BOTH capabilities off one class
│   └── shape-registry.ts                    # EXTEND — STATIC_SHAPE_BY_SOURCE gains 'gcp-monitoring' (research.md R9 item 7)
├── registry/default-factories.ts        # EXTEND — defaultSourceFactories() gains GcpMonitoringSourceFactory + AzureMonitorSourceFactory together (R9 item 1)
├── plugins/index.ts                     # EXTEND — barrel export (R9 item 5, registers the WINDOWS table at module load)
├── proxy/proxy.ts                       # EXTEND — SignalsProxyConfig.gcp? slot (proxyKey, unchanged shape)
└── model/raw.ts                         # unchanged (no new SourceKind value)

libs/signals/test/
├── kinds.spec.ts                         # EXTEND — PLUGINS/EXPECTED_KINDS gain 'gcp-monitoring' (R9 item 4)
├── window.spec.ts                        # EXTEND — WINDOWED gains 'gcp-monitoring' (R9 item 8)
└── shape-registry.spec.ts                # EXTEND — the exact-equality key-set assertion gains 'gcp-monitoring' (R9 item 7)

apps/core-api/src/signals/
├── tenant-signals.module.ts             # EXTEND — buildSourceFactoryRegistry() gains .register(new GcpMonitoringSourceFactory()) (R9 item 2)
└── source-factories.spec.ts             # EXTEND — the hardcoded ordered sourceId array gains 'gcp-monitoring' AND 'azure-monitor' together (R9 item 3, sequencing note)

apps/core-api/src/marketplace/
└── marketplace.service.ts               # EXTEND — PLUGIN_BY_INTEGRATION.gcp = [GcpMonitoringPlugin] (R9 item 9)

libs/integrations/src/
└── gcp-adapter.ts                       # EXTEND — capabilities: ['telemetry', 'cloud']; comment cross-referencing the factory's divergent scope (research.md S6)

libs/dashboard-engine/src/widget-plan/
└── widget-plan.ts                       # EXTEND (fallback only) — classifyRaw: 2 new additive branches, kept as a secondary path behind the plugin's own toSeries/toEntries adapters

apps/core-api/test/integration/
├── signals.integration-spec.ts          # EXTEND — startGcpStub() + GcpMonitoringPlugin describe block + update any hardcoded all-sources array to include 'gcp-monitoring' (R9 item 6)
└── signals-readonly.integration-spec.ts # EXTEND — sweep covers the new plugin file

apps/docs/src/pages/
├── integrations/Gcp.tsx                 # EXTEND — IAM role guidance (FR-017)
└── architecture/Integrations.tsx        # EXTEND — GCP row reflects new telemetry capability (FR-020)

libs/warroom-ui/src/lib/sourceMeta.ts    # EXTEND (nit, optional polish) — KNOWN_SOURCES gains 'gcp-monitoring'
```

**Structure Decision**: Still an additive slice inside the existing `libs/signals` plugin family —
no new library, no new app. A new `factory.ts` sibling plus registration in NINE
independently-hardcoded lists (research.md R9), edited in the SAME commit as sibling story #278's
Azure entries wherever an assertion is exact-equality (R9's sequencing note — `source-factories.spec.ts`,
`shape-registry.spec.ts`, `signals.integration-spec.ts`'s hardcoded sources arrays). Follows
`coralogix/{coralogix.plugin.ts,factory.ts}` as the closest single-integration-per-source
precedent, `datadog.plugin.ts` as the closest fetch-based HTTP-plugin shape, `cloudwatch.plugin.ts`
as the closest precedent for implementing BOTH capabilities off one class, and sibling story #278's
`azure-monitor/` directory as the closest same-shape sibling.

## Complexity Tracking

> Fill ONLY if Constitution Check has violations that must be justified

None — no violations recorded.
