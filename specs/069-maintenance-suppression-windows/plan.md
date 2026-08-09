# Implementation Plan: Maintenance / Suppression Windows Per Organization

**Branch**: `069-maintenance-suppression-windows` | **Date**: 2026-08-09 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/069-maintenance-suppression-windows/spec.md`

## Summary

Add a per-organization, admin-managed **maintenance window**: a recurrence (one-off span or repeating daily/weekly schedule) plus a scope filter (trigger source and/or service, AND-matched per the 2026-08-09 clarification). When an **automated** trigger (ingest-token, PagerDuty, Opsgenie, or a future CloudWatch-SNS/generic-webhook path) matches an organization's currently-active window, `TriggersService` records a `SuppressedTrigger` row and returns without creating an incident — never touching the shared `ingest()` core, so every existing trigger path keeps its current behavior for anything outside an active window. A human-initiated trigger (`ingestManual`, `ingestEdgeInvestigation`) is never suppressed. Window CRUD is admin-gated (`PoliciesGuard` + `RequirePermission('admin', ...)`, the same pattern `IntegrationsController` already uses) and audited via the existing `AuditService`. The org dashboard's incident list gets a small "suppression active" banner sourced from a lightweight `GET` that returns the currently-active windows, refreshed on the same cadence the list already polls/refetches on.

## Technical Context

**Language/Version**: TypeScript 5.x (NestJS 10 backend, React 18 frontend) — matches the rest of the monorepo.
**Primary Dependencies**: `@nestjs/common`, `@landfall/persistence` (Prisma + `withTenant`), `@landfall/auth` (`PoliciesGuard`, `RequirePermission`), `@landfall/observability` (`AuditService`). No new package.
**Storage**: PostgreSQL via the existing tenant-scoped Prisma schema (`libs/persistence/prisma/schema.prisma`), one new migration.
**Testing**: Jest unit tests (window-matching predicate, pure and clockless) + a Testcontainers integration spec (`apps/core-api/test/integration/`) proving admin-gating, cross-tenant isolation, and that each automated ingest path is actually suppressed while `ingestManual`/`ingestEdgeInvestigation` are not.
**Target Platform**: Linux server (existing `core-api` NestJS app) + existing React SPA (`apps/web`).
**Project Type**: Web application (NestJS backend + React frontend), inside the existing monorepo — no new app/service.
**Performance Goals**: Window-match evaluation must add negligible latency to trigger ingest (a handful of indexed row reads per organization, no full-table scan) — in line with the existing ingest path's synchronous-but-fast budget.
**Constraints**: Must not alter the behavior, response shape, or performance of any existing trigger path when zero windows are configured (spec Edge Cases: "an organization with zero windows configured behaves exactly as it does today"). Must not weaken tenant isolation (Constitution II).
**Scale/Scope**: Per-organization windows, expected to be a handful per org (single digits to low tens), evaluated per inbound automated trigger.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: No new infrastructure capability introduced (no new messaging, no new secret store, no new authz engine) — window matching is ordinary application logic against Postgres. PASS.
- **II. Security & Multi-Tenant Isolation**: Window CRUD is admin-gated via the existing `PoliciesGuard`/`RequirePermission('admin', ...)` pattern; the new tables are tenant-scoped with `tenantId` + RLS, mirroring `IntegrationConfig`/`OpsgenieAlertLink`. No cross-tenant read path. PASS.
- **III. Built for Scale & Statelessness**: Window evaluation reads from Postgres per-request (no in-memory/per-instance cache of window state that could diverge across replicas); `core-api` remains stateless. PASS.
- **IV. Event-Sourced Truth & Immutable Auditability**: Window management actions (create/edit/delete) go through the existing `AuditService.record()`. A suppression is deliberately **not** a timeline event on any incident (there is no incident) — it is its own durable, queryable `SuppressedTrigger` row, which is the audit trail FR-007 requires. This mirrors how `OpsgenieAlertLink` and `IntegrationConfig` already record non-timeline, tenant-scoped facts outside the incident event log. PASS, with this distinction called out explicitly in data-model.md.
- **V. Human-in-the-Loop**: Not applicable in the approval-gate sense (no remediation/write action against an external system) — window CRUD is itself the governed action, gated by admin permission. PASS.
- **VI. Monorepo & Framework Discipline**: Extends the existing `apps/core-api/src/triggers/` module with a new `MaintenanceWindowsService`/controller and a Prisma migration; no new service, no new repo. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: This plan follows spec → clarify → plan → tasks; acceptance scenarios are testable per spec.md; a Testcontainers integration spec is planned (see quickstart.md). PASS.

No violations — Complexity Tracking table is empty.

## Project Structure

### Documentation (this feature)

```text
specs/069-maintenance-suppression-windows/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── contracts/            # Phase 1 output
├── quickstart.md         # Phase 1 output
└── tasks.md              # Phase 2 output (/speckit-tasks — not created here)
```

### Source Code (repository root)

```text
apps/core-api/src/triggers/
├── maintenance-windows.controller.ts   # NEW — admin CRUD + list-active (member-readable)
├── maintenance-windows.service.ts      # NEW — CRUD, audit, window-match predicate, suppression recording
├── maintenance-windows.types.ts        # NEW — Window/ScopeFilter/Recurrence shapes
├── maintenance-windows.spec.ts         # NEW — pure match-predicate unit tests (clockless, table-driven)
├── triggers.service.ts                 # MODIFIED — ingestAutomated/ingestPagerDuty/ingestOpsgenie consult
│                                        #   MaintenanceWindowsService before calling the shared ingest()
└── triggers.module.ts                  # MODIFIED — register the new service/controller

libs/persistence/prisma/
├── schema.prisma                       # MODIFIED — MaintenanceWindow + SuppressedTrigger models
└── migrations/00NN_maintenance_windows/ # NEW

apps/web/src/
├── api/maintenance-windows.ts          # NEW — typed client for CRUD + list-active
├── features/org/
│   ├── MaintenanceWindowsSettings.tsx  # NEW — admin CRUD UI (org settings surface)
│   └── SuppressionActiveBanner.tsx     # NEW — reads list-active, renders on OrgDashboardPage
└── pages/OrgDashboardPage.tsx          # MODIFIED — mounts SuppressionActiveBanner above the incident list

apps/core-api/test/integration/
└── maintenance-windows.integration-spec.ts  # NEW
```

**Structure Decision**: Extends the existing `triggers` module (backend) and the existing org-dashboard surface (frontend) rather than introducing a new module or app — the feature is a narrow addition to an already-established ingest path and an already-established admin-settings pattern (`IntegrationsController`/`integrations` page). No new deployable unit.

## Complexity Tracking

*(empty — no Constitution Check violations)*
