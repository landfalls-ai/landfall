# Implementation Plan: Scheduled Credential Re-Verification Sweep

**Branch**: `100-credential-reverify-sweep` | **Date**: 2026-08-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/100-credential-reverify-sweep/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Add a scheduled, cross-replica-safe sweep that re-runs the SAME credential verification every configured integration connection already gets at `configure`/manual-re-check time (`registry.runHealthCheck` → `store.recordHealth`, `apps/core-api/src/integrations/integrations.service.ts`), on a recurring interval and with no human trigger. When a previously-healthy connection's credential stops authenticating, the sweep records `lastHealthStatus: 'failed'` and reuses the existing `notifyStaleIntegration` email path — today reachable only from a manual re-check — so the organization's owners/admins learn about it unattended. The whole feature is a new caller plus the cross-tenant enumeration and cross-replica coordination that caller needs; it changes no existing verification, recording, or notification behavior.

## Technical Context

**Language/Version**: TypeScript 5.x / Node.js (existing `apps/core-api` NestJS service)
**Primary Dependencies**: `@nestjs/schedule` (already a dependency — `mcp-sweep.service.ts`, `selfmon-reconcile.service.ts`, `slo-evaluator.service.ts`, `domain-claim.service.ts`), `ioredis` (already a dependency — `SloBurnRateCache`), Prisma (`@landfall/persistence`)
**Storage**: PostgreSQL — no new table; reuses `integration_configs` (`IntegrationConfig` Prisma model, feature 041/046) and its existing `lastHealthStatus`/`lastHealthCheckAt` columns. One new migration: a `SECURITY DEFINER` SQL function for cross-tenant id discovery under RLS (mirrors migration `0012_slo_tenant_discovery`), no new table.
**Testing**: `node --test` / Jest unit tests for the pure single-flight/coordination logic and per-connection isolation; a Testcontainers integration spec (`apps/core-api/test/integration/`) running two service instances against one shared Postgres + Redis to prove single-flight (User Story 3's own acceptance criterion).
**Target Platform**: Linux server (existing `core-api` container, multi-replica)
**Project Type**: Backend service addition inside the existing monorepo (`apps/core-api` + a small addition to `libs/persistence`'s migrations)
**Performance Goals**: Not latency-sensitive (a background sweep); bounded per-check timeout (target: a few seconds per connection) and bounded concurrency so one sweep pass completes well inside its own interval even with many tenants/connections.
**Constraints**: Must issue at most one verification call per connection per interval deployment-wide (FR-005); must not gate on or route through the outbound-egress consent mechanism (FR-010); must be inert by default outside production-configured environments (FR-011).
**Scale/Scope**: One new scheduled service + one new migration + no new HTTP surface, no new Prisma model, no new npm dependency.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. No new infrastructure component. Scheduling reuses `@nestjs/schedule` (already adopted); cross-replica coordination reuses the existing Redis client the SLO evaluator's lease already uses; cross-tenant enumeration reuses the existing `SECURITY DEFINER` SQL-function pattern (migration `0012`), not a new mechanism. This choice, and the Temporal/K8s-CronJob alternatives the epic (#324) already evaluated and rejected, are recorded in `research.md`.
- **II. Security & Multi-Tenant Isolation First** — PASS. Every per-tenant read the sweep performs goes through `withTenant` (FR-009), exactly like every other integrations read. The one place that reads across tenants (discovering which tenants have configured connections) is a narrowly-scoped `SECURITY DEFINER` function that returns tenant ids only, never row data — the same shape already reviewed and shipped for the SLO evaluator and the voice-retention sweep. No secret value is ever read by the enumeration step; secrets are only touched inside the per-tenant `runHealthCheck` call, exactly as they are today.
- **III. Built for Scale & Statelessness From Day One** — PASS, and this is the feature's own central correctness property (User Story 3 / FR-005). The sweep is designed explicitly for N replicas from the start, using a cross-instance lease so at most one replica performs a given connection's check per interval; a replica restart or crash-mid-tick releases the lease via TTL rather than requiring any sticky/leader election. Named explicitly because the epic (#324) records a prior incident (#165) where a scheduled job fired once per replica with no coordination — this feature must not repeat that.
- **IV. Event-Sourced Truth & Immutable Auditability** — N/A / PASS by inheritance. This feature writes no incident timeline event; it updates `IntegrationConfig.lastHealthStatus`/`lastHealthCheckAt`, which is ordinary mutable operational state (not incident history) and already has exactly one write path today (`recordHealth`) that this feature adds a second caller to, not a second write mechanism.
- **V. Human-in-the-Loop for State-Changing Actions** — PASS. Verification is a read-only authentication probe against a credential the organization itself supplied for exactly this use, not a write to any external system and not an action on tenant incident state — the same characterization the existing manual "re-check" button already has, and the epic explicitly records why this must NOT be routed through the outbound-communication approval/consent gate (FR-010): that gate governs sending messages/data on the organization's behalf, which this is not.
- **VI. Monorepo & Framework Discipline (NestJS)** — PASS. New code is an ordinary NestJS `@Injectable()` service using `@Cron`, registered through a `DynamicModule.register()` pattern identical to `SelfMonitoringModule.register()`, inside the existing monorepo. No new service, no new deployable app.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. This plan follows specify → plan → tasks; acceptance scenarios in `spec.md` are all independently testable; the cross-replica single-flight property gets a real Testcontainers proof (two live instances, one database), not just a unit test of the lease primitive in isolation.
- **Integration documentation gate (v1.1.0)** — N/A. This feature changes no externally-facing integration's *configuration surface* (no new provider, no new connection type, no new credential field); it only makes an existing, already-documented capability (health verification) run on a schedule. No new customer-facing setup guide is required.

**Result**: PASS. No Complexity Tracking entries needed.

## Project Structure

### Documentation (this feature)

```text
specs/100-credential-reverify-sweep/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md         # Phase 1 output (/speckit-plan command)
├── quickstart.md         # Phase 1 output (/speckit-plan command)
├── contracts/             # Phase 1 output (/speckit-plan command) — empty; no new HTTP surface
└── tasks.md               # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
apps/core-api/src/integrations/
├── integration-health-sweep.module.ts      # NEW — DynamicModule.register(), mirrors selfmon.module.ts
├── integration-health-sweep.service.ts     # NEW — @Cron, per-tenant/per-connection loop, timeout+concurrency bounds
├── integration-sweep-lock.ts               # NEW — Redis lease single-flight primitive (mirrors SloBurnRateCache's acquireTick/releaseTick)
├── integrations.service.ts                 # UNCHANGED — sweep calls its existing public surface only
├── integrations.module.ts                  # UNCHANGED
└── prisma-config-store.ts                  # UNCHANGED — sweep uses ConfigStore's existing list()/recordHealth() via IntegrationsService

apps/core-api/src/app.module.ts             # ADD one import: IntegrationHealthSweepModule.register()

libs/config/src/config.schema.ts            # ADD: INTEGRATION_HEALTH_SWEEP_ENABLED (default 'false'), interval setting
libs/config/src/app-config.service.ts       # ADD: integrationHealthSweep getter, mirrors selfMonitoring's shape

libs/persistence/prisma/migrations/0034_integration_sweep_tenant_discovery/  # number confirmed against `dev` at implementation time
└── migration.sql                            # NEW — landfall_list_configured_integration_tenant_ids(), mirrors 0012_slo_tenant_discovery

apps/core-api/test/integration/
└── integration-health-sweep.integration-spec.ts   # NEW — two-instance single-flight proof, per-connection isolation, notification reachability

apps/core-api/src/integrations/*.spec.ts (new unit specs alongside the new files above)
```

**Structure Decision**: Pure addition inside the existing `apps/core-api/src/integrations/` directory (where the reused verification/recording/notification code already lives) plus one small persistence migration, following the exact `DynamicModule.register()` + `SECURITY DEFINER` tenant-discovery + Redis-lease single-flight patterns already proven by `selfmon`, `slo`, and `voice-retention`. No new app, no new top-level module, no frontend change (Story 3 of the epic, "show the administrator how old healthy is," is the sibling story that touches `apps/web`; this story is backend-only).

## Complexity Tracking

> Fill ONLY if Constitution Check has violations that must be justified

*No violations — table intentionally empty.*
