# Implementation Plan: GCP Cloud Monitoring Source Plugin

**Branch**: `076-gcp-cloud-monitoring-source-plugin` | **Date**: 2026-08-09 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/076-gcp-cloud-monitoring-source-plugin/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Add `gcp` as a fourth read-only telemetry `SourcePlugin` (alongside CloudWatch, Datadog, and —
per sibling story #278 — Azure Monitor), closing the gap where a GCP integration is configurable
and passes `verify()` but the diagnosis agent can never actually read Cloud Monitoring metrics or
Cloud Logging entries from it. The technical approach mirrors the existing plugins exactly: a new
`GcpMonitoringPlugin` backed by direct `fetch` + `node:crypto`'s RS256 signing against Google's own
REST APIs (no new SDK dependency — matching the existing `GcpIntegrationAdapter.verify()`
precedent), wired through one new optional slot on `SignalsProxyConfig` and one new branch in
`TenantCredentialResolver.buildRegistry` that performs the JWT-bearer token exchange once per
60-second credential-cache window (the same seam AWS's STS `AssumeRole` and story #278's Azure
OAuth2 exchange already use). `GcpIntegrationAdapter.capabilities` gains `telemetry` in the same
change, so sibling story #276's standing "claimed-readable implies readable" regression test is
true for GCP from the moment this ships, never in between. One real gap found during planning
(not assumed away): `classifyRaw` (feature 013's structural shape-detector) has no branch for
either Cloud Monitoring's or Cloud Logging's native response shape and would classify both as
`'unknown'` without two small additive branches — added here, in the same file, following its
existing pattern exactly (and independent of the two branches sibling story #278 adds for Azure —
different field names, no overlap).

## Technical Context

**Language/Version**: TypeScript (Node.js), matching the rest of the monorepo.
**Primary Dependencies**: None new. Direct `fetch` + `node:crypto`'s `createSign` (already used by `GcpIntegrationAdapter.verify()`); no Google Cloud SDK added (Principle I — evaluated and rejected in research.md R1).
**Storage**: N/A — no migration, no new Prisma model. Reuses the existing `IntegrationConfig`/`ConfigStore` row GCP already has from feature 018i/041.
**Testing**: Jest unit tests (`libs/signals`), Testcontainers integration spec (`apps/core-api/test/integration/signals.integration-spec.ts`, extended with a local HTTP stub — no real Google Cloud project), plus the existing `signals-readonly.integration-spec.ts` structural sweep extended to cover the new plugin file. JWT assertions signed with a test-fixture RSA keypair, mirroring `gcp-adapter.spec.ts`'s existing convention.
**Target Platform**: Linux server (NestJS `core-api`), same as every other signals plugin.
**Project Type**: Backend library addition (`libs/signals`) + a small `apps/core-api` resolver branch + a one-line capability-flag change in `libs/integrations` + two additive lines in `libs/dashboard-engine`. No frontend change, no new deployable.
**Performance Goals**: No new goal beyond the existing per-source contract — one token exchange (including one RS256 signing operation) per 60s cache window per (tenant, connection), not per read.
**Constraints**: Read-only (no write operation exposed, ever) — enforced by the existing `signals-readonly.integration-spec.ts` structural sweep. No plaintext credential (service-account private key or exchanged bearer token) reaches Redis — process-memory only, bounded by the existing 60s cache (FR-014).
**Scale/Scope**: One new plugin, one new resolver branch, one capability-flag flip, two classifier branches. Zero new tables, zero new endpoints, zero new npm dependencies.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Note |
|---|---|---|
| I. Buy/Adopt Over Build | PASS | No new dependency — direct `fetch` + `node:crypto`, matching the existing `verify()` precedent (research.md R1). |
| II. Security & Multi-Tenant Isolation | PASS | Reuses `TenantCredentialResolver`'s existing per-`(tenantId, integrationId, connectionId)` cache key and RLS-backed `ConfigStore` read; no new isolation surface introduced. |
| III. Scale & Statelessness | PASS | The exchanged bearer token lives only inside the per-connection plugin instance held by the existing 60s in-process cache — no new persistent or cross-request state, no new global. |
| IV. Event-Sourced Truth & Auditability | PASS | No new event type; `RawResult`'s existing provenance envelope is unchanged and applies to GCP identically. |
| V. Human-in-the-Loop | PASS | Read-only plugin — no state-changing operation is exposed, so no approval gate applies (there is nothing to approve). |
| VI. Monorepo & NestJS Discipline | PASS | Pure addition inside existing `libs/signals` / `apps/core-api` / `libs/integrations` / `libs/dashboard-engine` — no new service, no new app. |
| VII. Spec-Driven & Test-Backed | PASS | This plan + research.md + data-model.md + contracts/ + quickstart.md; tasks.md (next phase) enumerates test coverage per FR/SC, including the classifyRaw gap found in R4. |

No violations. No Complexity Tracking entry needed.

**Post-Phase-1 re-check**: unchanged — Phase 1 design (data-model.md, contracts/) introduced no new table, endpoint, event type, or external dependency beyond what Phase 0 already accounted for. All 7 principles still PASS.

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
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/signals/src/
├── plugins/
│   ├── gcp-monitoring/
│   │   └── gcp-monitoring.plugin.ts    # NEW — GcpMonitoringPlugin (SourcePlugin)
│   ├── cloudwatch/cloudwatch.plugin.ts # unchanged (reference pattern)
│   └── datadog/datadog.plugin.ts       # unchanged (reference pattern)
├── proxy/proxy.ts                       # EXTEND — SignalsProxyConfig.gcp? slot
└── model/raw.ts                         # unchanged

apps/core-api/src/signals/
└── tenant-credential-resolver.ts        # EXTEND — SOURCE_TO_INTEGRATION.gcp, buildRegistry gcp branch

libs/integrations/src/
└── gcp-adapter.ts                       # EXTEND — capabilities: ['telemetry', 'cloud']

libs/dashboard-engine/src/widget-plan/
└── widget-plan.ts                       # EXTEND — classifyRaw: 2 new additive branches

apps/core-api/test/integration/
├── signals.integration-spec.ts          # EXTEND — startGcpStub() + GcpMonitoringPlugin describe block
└── signals-readonly.integration-spec.ts # EXTEND — sweep covers the new plugin file
```

**Structure Decision**: This is an additive slice inside the existing `libs/signals` plugin family plus the existing per-tenant credential-resolution seam in `apps/core-api` — no new library, no new app, no new directory beyond one new plugin subfolder. It follows the exact structural precedent `datadog.plugin.ts`/`cloudwatch.plugin.ts` and sibling story #278's `azure-monitor.plugin.ts` already established, extended by one more provider.

## Complexity Tracking

> Fill ONLY if Constitution Check has violations that must be justified

None — no violations recorded.
