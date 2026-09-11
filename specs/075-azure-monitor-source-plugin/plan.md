# Implementation Plan: Azure Monitor Source Plugin

**Branch**: `075-azure-monitor-source-plugin` | **Date**: 2026-08-09 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/075-azure-monitor-source-plugin/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

**Re-planned 2026-09-11** against current `dev` (`bff795c2`), superseding the 2026-08-09 draft
below wherever the two disagree — see `research.md`'s R0/CORRECTED blocks and the Clarifications
session in `spec.md` for the full reasoning. **Second pass, 2026-09-11 (post senior design
review)**: the review found two "verified against docs" facts in the first re-plan were wrong
(M1: Log Analytics does NOT accept an ARM-scoped token on its own host — fixed by routing through
ARM's own query-proxy route instead of adding a second token; folded into research.md R3) and a
registration-list undercount (M3: nine lists, not six — research.md R9), among other findings
(S1: `sourceId` is `'azure-monitor'`, not the bare `'azure'` integration namespace). The
product-level shape is unchanged: add `azure-monitor` as a read-only telemetry `SourcePlugin`,
closing the gap where an Azure integration is configurable and passes `verify()` but the
diagnosis agent can never actually read Azure Monitor metrics or Log Analytics logs from it. (This
document deliberately does not hardcode "Nth registered source" — the count has drifted before;
see `default-factories.ts`'s own comment adopting the same policy.)

**What changed since the original plan**: `specs/20260906-202137-pluggable-core` replaced the
per-source `if` ladders in `TenantCredentialResolver.buildRegistry`/`proxy.ts`'s
`createPluginRegistry` with a `SourcePluginFactory` registry, and
`specs/20260910-152334-aws-security-signals` (epic #627) proved that pattern out with three more
sources, discovering (and fixing) a class of registration-list and cache-keying bugs along the
way. This plan now targets that mechanism directly: `AzureMonitorPlugin` (the read-only
`SourcePlugin`, backed by direct `fetch` — no new SDK dependency, matching
`AzureIntegrationAdapter.verify()`'s existing precedent) plus a new sibling `AzureMonitorSourceFactory`
(`SourcePluginFactory<AzureMonitorPluginConfig>`) that performs the Azure AD OAuth2
client-credentials token exchange inside its own `buildFrom`, called by `TenantCredentialResolver`
exactly once per 60-second credential-cache window — the identical caching boundary the original
plan described, now living in the factory rather than in `apps/core-api` directly. Because Azure
is its own integration (not shared with another source, unlike AWS's four), the factory's
`sourceId`/`integrationId`/`proxyKey` all equal `'azure'`, mirroring `CoralogixSourceFactory`
exactly — none of epic #627's `PRIMARY_SOURCE_OVERRIDES`/multi-source cache-key machinery is
triggered, though the current code carries both fixes unconditionally regardless.

`AzureIntegrationAdapter.capabilities` still gains `telemetry` in the same change. The original
plan tied this to sibling story #276's standing regression test; #276 has not shipped (still
open, 0/12 sub-issues — Clarifications Q1), so this feature instead carries its own local
assertion of the same invariant, forward-compatible with #276 landing later.

Two real gaps found during this re-plan (not assumed away):
1. `classifyRaw` (feature 013's structural shape-detector) is no longer the primary
   shape-detection mechanism — it is now an explicit fallback behind each plugin's own
   `MetricsCapability`/`LogsCapability` (`toSeries`/`toEntries`) shape adapters
   (`libs/signals/src/plugins/kinds.ts`, `libs/dashboard-engine/src/host/host.ts:254-255`'s own
   "RAW FALLBACK" comment). `AzureMonitorPlugin` now implements both canonical capabilities
   (mirroring `CloudWatchPlugin`, the only other plugin backing two kinds off one class), with the
   two original `classifyRaw` branches kept as a harmless secondary fallback.
2. `LogsCapability.streams()` is a REQUIRED method on any `LogsSource` plugin, and Log Analytics
   genuinely has a dedicated discovery endpoint (ARM's "Tables - List") the original research
   pass didn't find because the requirement to have one didn't exist yet — added as a fourth
   operation, `discoverLogs` (research.md's corrected R3).

## Technical Context

**Language/Version**: TypeScript (Node.js), matching the rest of the monorepo.
**Primary Dependencies**: None new. Direct `fetch` (already used by `AzureIntegrationAdapter.verify()`); no Azure SDK added (Principle I — evaluated and rejected in research.md R1).
**Storage**: N/A — no migration, no new Prisma model. Reuses the existing `IntegrationConfig`/`ConfigStore` row Azure already has from feature 018h/041.
**Testing**: Jest unit tests (`libs/signals`) — a plugin-local `azure-monitor.factory.spec.ts` + `azure-monitor.conformance.spec.ts`, matching every existing plugin directory's convention (research.md R7 CORRECTED) — plus the Testcontainers-free integration spec (`apps/core-api/test/integration/signals.integration-spec.ts`, extended with a local HTTP stub — no real Azure tenant), the existing `signals-readonly.integration-spec.ts` structural sweep, and `libs/signals/test/kinds.spec.ts`'s per-plugin kind audit — all four extended to cover the new plugin (research.md R9).
**Target Platform**: Linux server (NestJS `core-api`), same as every other signals plugin.
**Project Type**: Backend library addition (`libs/signals`, including a new `SourcePluginFactory`) + registering it across nine hardcoded lists (research.md R9) + a one-line capability-flag change in `libs/integrations` + two docs-site page updates (FR-017/FR-020). No frontend change, no new deployable.
**Performance Goals**: No new goal beyond the existing per-source contract — one token exchange per 60s cache window per (tenant, connection), not per read.
**Constraints**: Read-only (no write operation exposed, ever) — enforced by the existing `signals-readonly.integration-spec.ts` structural sweep. No plaintext credential (client secret or exchanged bearer token) reaches Redis — process-memory only, bounded by the existing 60s cache (FR-014).
**Scale/Scope**: One new plugin + one new factory, nine registration-list entries (research.md R9), one capability-flag flip, two `classifyRaw` fallback branches, one filed follow-up issue (incident-triggering deferral, FR-019), two docs-site page edits. Zero new tables, zero new endpoints, zero new npm dependencies.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Note |
|---|---|---|
| I. Buy/Adopt Over Build | PASS | No new dependency — direct `fetch`, matching the existing `verify()` precedent (research.md R1). |
| II. Security & Multi-Tenant Isolation | PASS | Reuses `TenantCredentialResolver`'s existing per-`(tenantId, source, connectionId, accountId)` cache key (already keyed by source, not integrationId, since epic #627's R2c fix) and RLS-backed `ConfigStore` read; no new isolation surface introduced. |
| III. Scale & Statelessness | PASS | The exchanged bearer token lives only inside the per-connection plugin instance held by the existing 60s in-process cache — no new persistent or cross-request state, no new global. |
| IV. Event-Sourced Truth & Auditability | PASS | No new event type; `RawResult`'s existing provenance envelope (source/operation/params/fetchedAt) is unchanged and applies to Azure identically. |
| V. Human-in-the-Loop | PASS | Read-only plugin — no state-changing operation is exposed, so no approval gate applies (there is nothing to approve). |
| VI. Monorepo & NestJS Discipline | PASS | Pure addition inside existing `libs/signals` / `apps/core-api` / `libs/integrations` — no new service, no new app. |
| VII. Spec-Driven & Test-Backed | PASS | This plan + research.md + data-model.md + contracts/ + quickstart.md; tasks.md (regeneration, next phase — out of scope for this re-plan) must enumerate test coverage per FR/SC, including the corrected classifyRaw-is-a-fallback mechanism (R4) and the registration-list tasks (R9). |

No violations. No Complexity Tracking entry needed.

**Post-Phase-1 re-check (2026-09-11)**: still no new table, endpoint, event type, or external
dependency. The mechanism correction (factory registry instead of resolver `if`-branch,
canonical `MetricsSource`/`LogsSource` capabilities instead of a `classifyRaw`-only path) changes
*where* code lives, not what any principle evaluates — all 7 still PASS.

## Project Structure

### Documentation (this feature)

```text
specs/075-azure-monitor-source-plugin/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
│   └── azure-monitor-plugin.md
└── tasks.md             # Phase 2 output — EXISTS from the 2026-08-09 draft but targets the
                          # now-superseded mechanism (direct buildRegistry edits); STALE, must be
                          # regenerated by /speckit-tasks before implementation, not used as-is.
```

### Source Code (repository root)

```text
libs/signals/src/
├── plugins/
│   ├── azure-monitor/
│   │   ├── azure-monitor.plugin.ts          # NEW — AzureMonitorPlugin (source = 'azure-monitor') implements MetricsSource, LogsSource
│   │   ├── factory.ts                       # NEW — AzureMonitorSourceFactory (sourceId 'azure-monitor', integrationId/proxyKey 'azure')
│   │   ├── azure-monitor.factory.spec.ts    # NEW — per-plugin unit tests (research.md R7)
│   │   └── azure-monitor.conformance.spec.ts # NEW — per-plugin conformance harness
│   ├── datadog/{datadog.plugin.ts,factory.ts}       # reference pattern: fetch-based, dual metrics+logs (research.md R1/S2)
│   ├── cloudwatch/{cloudwatch.plugin.ts,factory.ts} # reference pattern: implementing BOTH capabilities off one class
│   ├── coralogix/{coralogix.plugin.ts,factory.ts}   # reference pattern: single-source-per-integration factory
│   └── shape-registry.ts                    # EXTEND — STATIC_SHAPE_BY_SOURCE gains 'azure-monitor' (research.md R9 item 7)
├── registry/default-factories.ts        # EXTEND — defaultSourceFactories() gains AzureMonitorSourceFactory (R9 item 1)
├── plugins/index.ts                     # EXTEND — barrel export (R9 item 5, registers the WINDOWS table at module load)
├── proxy/proxy.ts                       # EXTEND — SignalsProxyConfig.azure? slot (proxyKey, unchanged shape)
└── model/raw.ts                         # unchanged (no new SourceKind value)

libs/signals/test/
├── kinds.spec.ts                         # EXTEND — PLUGINS/EXPECTED_KINDS gain 'azure-monitor' (R9 item 4)
├── window.spec.ts                        # EXTEND — WINDOWED gains 'azure-monitor' (R9 item 8)
└── shape-registry.spec.ts                # EXTEND — the exact-equality key-set assertion gains 'azure-monitor' (R9 item 7)

apps/core-api/src/signals/
├── tenant-signals.module.ts             # EXTEND — buildSourceFactoryRegistry() gains .register(new AzureMonitorSourceFactory()) (R9 item 2)
└── source-factories.spec.ts             # EXTEND — the hardcoded ordered sourceId array gains 'azure-monitor' (R9 item 3)

apps/core-api/src/marketplace/
└── marketplace.service.ts               # EXTEND — PLUGIN_BY_INTEGRATION.azure = [AzureMonitorPlugin] (R9 item 9)

libs/integrations/src/
└── azure-adapter.ts                     # EXTEND — capabilities: ['telemetry', 'cloud']

libs/dashboard-engine/src/widget-plan/
└── widget-plan.ts                       # EXTEND (fallback only) — classifyRaw: 2 new additive branches, kept as a secondary path behind the plugin's own toSeries/toEntries adapters

apps/core-api/test/integration/
├── signals.integration-spec.ts          # EXTEND — startAzureStub() + AzureMonitorPlugin describe block + update any hardcoded all-sources array to include 'azure-monitor' (R9 item 6)
└── signals-readonly.integration-spec.ts # EXTEND — sweep covers the new plugin file

apps/docs/src/pages/
├── integrations/Azure.tsx               # EXTEND — IAM role guidance (FR-017)
└── architecture/Integrations.tsx        # EXTEND — Azure row reflects new telemetry capability (FR-020)

libs/warroom-ui/src/lib/sourceMeta.ts    # EXTEND (nit, optional polish) — KNOWN_SOURCES gains 'azure-monitor'
```

**Structure Decision**: Still an additive slice inside the existing `libs/signals` plugin family —
no new library, no new app. A new `factory.ts` sibling (not a `tenant-credential-resolver.ts`
branch) plus registration in NINE independently-hardcoded lists (research.md R9) that epic #627
proved do not stay in sync for free. Follows `coralogix/{coralogix.plugin.ts,factory.ts}` as the
closest single-integration-per-source precedent, `datadog.plugin.ts` as the closest fetch-based
HTTP-plugin file/constructor shape, and `cloudwatch.plugin.ts` as the closest precedent for
implementing BOTH `MetricsCapability` and `LogsCapability` off one class (research.md R1/S2).
`AzureMonitorPlugin.source`/`AzureMonitorSourceFactory.sourceId` are BOTH `'azure-monitor'` —
distinct from `AzureIntegrationAdapter.id`/`.integrationId`/`.proxyKey`, all three of which stay
`'azure'` (research.md R0/S1).

## Complexity Tracking

> Fill ONLY if Constitution Check has violations that must be justified

None — no violations recorded.
