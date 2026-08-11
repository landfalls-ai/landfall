# Implementation Plan: Record Health at Configure Time

**Branch**: `101-record-configure-health` | **Date**: 2026-08-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/101-record-configure-health/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

`IntegrationsService.configure()` already runs a real provider verification for every provider in `VERIFY_BEFORE_SAVE` before persisting a connection (`apps/core-api/src/integrations/integrations.service.ts:239-246`, feature 046 FR-027) — but the result is used only as a save-or-refuse gate and is then discarded; `store.save()` (`:249-258`) writes no health fields. This adds exactly one call, `store.recordHealth(...)`, immediately after a successful `store.save()`, using the `check` result already computed a few lines earlier — no second verification, no new field, no schema change. For a provider outside `VERIFY_BEFORE_SAVE`, `check` never existed and nothing is recorded, preserving today's honest "never checked" state.

## Technical Context

**Language/Version**: TypeScript 5.x / Node.js (existing `apps/core-api` NestJS service)
**Primary Dependencies**: None new — reuses `IntegrationRegistry.runHealthCheck` (`libs/integrations/src/registry.ts`) and `ConfigStore.recordHealth` (`apps/core-api/src/integrations/prisma-config-store.ts`), both already in place.
**Storage**: PostgreSQL — no schema change. Writes the already-existing `IntegrationConfig.lastHealthStatus`/`lastHealthCheckAt` columns (feature 041/046), the exact columns `recordHealth()` already updates from the manual-recheck path.
**Testing**: Jest unit tests on `IntegrationsService.configure()` (extending the existing `integrations.service.spec.ts`); the existing `integrations` Testcontainers integration spec extended to assert `GET /o/:slug/integrations` reports `healthFreshness: 'fresh'` immediately after a verified configure.
**Target Platform**: Linux server (existing `core-api` container)
**Project Type**: Backend service change inside the existing monorepo (`apps/core-api` only)
**Performance Goals**: N/A — no new external call; the recorded verification is the one `configure()` already performs to decide whether to save at all.
**Constraints**: Must not change `configure()`'s existing accept/refuse behavior for any provider (FR-007); must not record a health outcome for a provider outside `VERIFY_BEFORE_SAVE` (FR-004); the health write must happen strictly after a successful `store.save()` (FR-003).
**Scale/Scope**: One new call site inside one existing method. No new file, no new HTTP surface, no new Prisma model, no new npm dependency.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. Zero new infrastructure, zero new dependency; reuses two already-adopted, already-shipped mechanisms (`runHealthCheck`, `recordHealth`) exactly as designed.
- **II. Security & Multi-Tenant Isolation First** — PASS. The new `recordHealth` call is made with the same `tenantId` already resolved and used by the surrounding `configure()` call in the same request — no new tenant-scoping surface, no new read, no secret ever touched (the health record carries no credential material, matching every other `recordHealth` caller today).
- **III. Built for Scale & Statelessness From Day One** — PASS. No new state beyond the two already-existing columns; the write is a single additional `UPDATE` inside the same request that already performs the connection's `save()`, with no new cross-request or cross-replica coordination need (unlike sibling story #325's sweep, this is a single-request, single-write change).
- **IV. Event-Sourced Truth & Immutable Auditability** — N/A / PASS by inheritance. Connection health is ordinary mutable operational state (not incident timeline history), exactly as it already is for the manual re-check path this story reuses unchanged.
- **V. Human-in-the-Loop for State-Changing Actions** — PASS. Recording a verification result that already happened, at the request of the same administrator who just submitted the credentials, is not a new state-changing action distinct from the `configure()` call itself — it is completing the bookkeeping for an action a human already explicitly took.
- **VI. Monorepo & Framework Discipline (NestJS)** — PASS. A small, additive change inside an existing NestJS service method; no new service, no new module.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. Every acceptance scenario in `spec.md` is independently testable against the existing `integrations.service.spec.ts`/integration spec; FR-007's "no other behavior changes" is the explicit regression bar for the pre-existing suite.
- **Integration documentation gate (v1.1.0)** — N/A. No new externally-facing integration, provider, or configuration surface is added; this only changes what already-successful configuration additionally records internally.

**Result**: PASS. No Complexity Tracking entries needed.

## Project Structure

### Documentation (this feature)

```text
specs/101-record-configure-health/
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
├── integrations.service.ts       # CHANGED — configure() records health after a successful save, when VERIFY_BEFORE_SAVE covered this provider
├── integrations.service.spec.ts  # CHANGED — new/extended unit tests for the acceptance scenarios above
├── prisma-config-store.ts        # UNCHANGED — recordHealth() already does exactly what's needed
└── integrations.module.ts        # UNCHANGED

apps/core-api/test/integration/
└── integrations.integration-spec.ts   # CHANGED (existing file, name to be confirmed against the tree at implementation time) — extended with the configure→fresh-health assertion
```

**Structure Decision**: Pure, small addition inside the existing `apps/core-api/src/integrations/integrations.service.ts` — the same file and the same method (`configure()`) the originating issue's evidence is drawn from. No new file is created; this is the minimal-footprint shape the spec's own FR-008 ("no second recording mechanism") requires.

## Complexity Tracking

> Fill ONLY if Constitution Check has violations that must be justified

*No violations — table intentionally empty.*
