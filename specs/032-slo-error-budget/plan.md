# Implementation Plan: SLO & Error-Budget Engine (Burn-Rate Calculators + Live Widget)

**Branch**: `032-slo-error-budget` | **Date**: 2026-07-27 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/032-slo-error-budget/spec.md`

## Summary

Ship the first two slices (A + B) of GitHub issue #107: a per-org, per-service **SLO Definition**
(tenant-isolated, auditable) referencing an existing discovered signal (feature 013), plus a
**pure, deterministic multi-window burn-rate calculator** (`libs/slo`, jest-gated, mirrors the
`libs/org-metrics` pure-fold pattern) computing remaining error budget, current burn multiple, and
projected time-to-breach. A **stateless, scheduled evaluator** (NestJS `SloModule`, `@nestjs/schedule`)
reads current signal data through the existing guardrailed `PluginRegistry` read proxy (002/013) for
every defined SLO and caches only the **latest** burn-rate result per SLO (no per-run event —
see spec Clarifications). A `w-error-budget` widget (composed from the existing `stat`
widget contract — feature 003, no new contract type) renders remaining budget / burn multiple /
projected breach live, refreshing on the existing live-canvas model (005), with a stale indicator
when the source signal is unavailable.

Slice C (auto-triage: burn rate opens/severity-classifies an incident) and Slice D (SLO management
UI) are explicitly **out of scope** for this iteration (spec Assumptions) — this slice is
read-only/informational and touches neither the incident-open path nor any paging/comms surface,
so it cannot regress the approval gate (Principle V) by construction.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (pnpm + Nx monorepo)
**Primary Dependencies**: NestJS 11 (core-api: new `SloModule`); `@nestjs/schedule` (NEW dependency —
adopted, not hand-rolled; see research.md) for the periodic evaluator tick; existing `libs/signals`
(`PluginRegistry.invoke` read proxy + `RawResult`/`TenantContext`), `libs/persistence` (`PrismaService`
+ `withTenant` RLS), `@landfall/auth` (`PoliciesGuard`/`RequirePermission`), the global
`AuditInterceptor` (existing audit-by-default mechanism — reused, no new audit path), `libs/dashboard-engine`
(existing `stat`/`chart` widget contracts — reused, no new widget type); React 18 web renderer for the
widget.
**Storage**: PostgreSQL. One NEW tenant-scoped, RLS-protected table (`slo_definitions`) mirroring the
existing `incidents`/`organizations` RLS pattern (migration `NNNN_slo_definitions`). Burn-rate RESULTS
are NOT persisted as new rows/events (ephemeral, recomputed per evaluation tick, held in-process /
returned on read) — see spec Clarifications for the rationale (no read value in per-run history yet).
**Testing**: Jest unit specs for the pure `libs/slo` calculators (TDD gate — fast-burn/slow-burn/no-burn/
indeterminate-window scenarios, determinism/reproducibility per SC-001); a Testcontainers integration
spec for `SloModule` (tenant isolation per SC-002, mirrors `chat-reaction.integration-spec.ts`/
`comms.integration-spec.ts`); web typecheck gate for the widget (matches the project's existing
web-test posture — see 019/031 decisions).
**Target Platform**: Linux containers (Fly.io/K8s), multi-instance — the evaluator MUST be safe to run
concurrently on every instance (Constraint, FR-006/SC-004).
**Project Type**: Web application — NestJS backend services + React SPA in one monorepo.
**Performance Goals**: Widget reflects a new evaluation within the platform's existing live-canvas
refresh expectations (no new SLA beyond feature 005's); evaluator tick interval is an implementation
detail (spec Assumptions), sized to not strain the read proxy (e.g. every few minutes, not every
signal poll).
**Constraints**: 0 cross-tenant SLO leakage (SC-002); calculator results 100% reproducible for
identical input (SC-001); evaluator holds no per-run coordination state (SC-004); NO auto-triage,
paging, or comms side effect from this slice (FR-009); NO new signal-shape normalization — the
good/bad mapping lives on the SLO Definition, not a platform-wide normalizer (Clarifications).
**Scale/Scope**: Per-org, a handful of SLOs per service; evaluator iterates defined SLOs on a fixed
tick — no unbounded growth (results are latest-only, not appended).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build — Core-Only**: PASS. The only new infra-shaped dependency is
  `@nestjs/schedule` — a first-party NestJS building block (constitution VI explicitly directs using
  Nest's own building blocks over reinventing them), used only to drive the periodic evaluator tick;
  no bespoke cron/queue is built. All signal reads reuse the existing `libs/signals` `PluginRegistry`
  read proxy (002/013) unchanged — no new external integration. The burn-rate math itself (multi-window
  SRE method) IS Landfall's differentiated core logic and is built, not bought, consistent with
  Principle I's carve-out for the platform's own generative/analytical core.
- **II. Security & Multi-Tenant Isolation**: PASS. `slo_definitions` is a new RLS-protected table using
  the identical `tenant_isolation` policy pattern as every existing tenant table (`organizations`,
  `incidents`, …); all reads/writes go through `withTenant`. SLO create/update is guarded by the
  existing `PoliciesGuard`/`RequirePermission` (admin-scoped, mirrors `guest-join.controller.ts`) and
  automatically audited by the existing global `AuditInterceptor` — no new audit mechanism. Signal
  reads stay behind the existing credential-proxy (`PluginRegistry`); no credential is newly exposed.
- **III. Built for Scale & Statelessness**: PASS. The evaluator is a stateless read-compute-cache step;
  "latest result per SLO" can be recomputed identically by any instance from the SLO definition + live
  signal data — no instance affinity, no distributed lock required for correctness (a duplicate
  concurrent tick just recomputes the same answer). No new synchronous fan-out.
  Multi-tenant boundary is designed in from the table's first migration.
- **IV. Event-Sourced Truth & Immutable Auditability**: PASS with a documented, deliberate scope
  narrowing (see spec Clarifications): the SLO **Definition** is a first-class, audited, tenant-scoped
  record (its lifecycle changes are captured by the global AuditInterceptor, matching how other
  admin-managed org settings — e.g. `guestJoinEnabled`, feature 024 — are handled in this codebase,
  which is itself not appended as a bespoke incident-timeline event). The **Burn-Rate Result** is
  explicitly a derived/ephemeral value, not a source of truth, so it is intentionally NOT event-sourced
  — there is nothing yet downstream that needs evaluation *history* (Slice C, if built, would decide
  whether a burn-triggered *action* needs its own incident-timeline event at that time). Every
  burn-rate result carries provenance (which signal read(s) it was computed from, via the underlying
  `RawResult.fetchedAt`/`source`), so FR-003/FR-005's "never fabricate" guarantee is auditable even
  without a persisted history.
- **V. Human-in-the-Loop for State-Changing Actions**: PASS — by construction this slice makes no
  state-changing decision at all: it computes and displays a number. It does not open/close/re-severity
  an incident and does not touch the approval gate, paging, or comms surfaces (FR-009). Slice C, which
  WOULD need this gate, is explicitly deferred to a separate iteration/spec so it can be constitution-
  checked on its own terms rather than folded in here.
- **VI. Monorepo & Framework Discipline (NestJS)**: PASS. Pure calculators in a new framework-free
  `libs/slo` (mirrors `libs/org-metrics`); NestJS wiring in a new `SloModule` using Guards
  (`PoliciesGuard`), the global `AuditInterceptor`, `@nestjs/schedule`, and the existing `PrismaService`
  — no reinvented plumbing.
- **VII. Spec-Driven, Test-Backed Delivery**: PASS. specify → clarify → plan → tasks → implement, this
  file. Pure lib gets a TDD unit gate (fast-burn/slow-burn/no-burn/indeterminate — directly testable
  per spec Acceptance Scenarios); wiring gets a Testcontainers integration test for tenant isolation
  (SC-002); CI gates on typecheck + test as usual.

**Result: PASS — no violations, Complexity Tracking not required.** The one notable design choice
(Burn-Rate Result is ephemeral, not event-sourced) is a documented, spec-level Clarification, not an
unexamined constitution deviation — the SLO Definition itself (the actual tenant data + audit surface)
is fully compliant with Principle IV's auditability bar.

## Project Structure

### Documentation (this feature)

```text
specs/032-slo-error-budget/
├── plan.md              # This file
├── research.md          # Phase 0 output (decisions + buy-vs-build evidence)
├── data-model.md         # Phase 1 output (SLO Definition schema + Burn-Rate Result shape)
├── quickstart.md         # Phase 1 output
├── contracts/
│   └── slo-error-budget.md   # Phase 1 output (REST + widget data contract)
├── checklists/
│   └── requirements.md  # Spec quality checklist (all pass)
└── tasks.md              # Phase 2 output (/speckit-tasks — NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/slo/                              # NEW — pure, framework-free (mirrors libs/org-metrics)
├── src/
│   ├── types.ts                       # SloDefinition, GoodBadFieldRef, BurnWindow, BurnRateResult, WindowResult
│   ├── burn-rate.ts                   # computeBurnRate(def, windowSamples) -> BurnRateResult (pure, deterministic)
│   ├── windows.ts                     # DEFAULT fast (1h/5m) + slow (6h/30m) window pairing (spec Assumptions)
│   ├── extract.ts                     # readField(rawResult, fieldPath) -> good/bad counts from a signal RawResult
│   └── index.ts
├── test/                              # Jest unit gate: fast-burn / slow-burn / no-burn / indeterminate / determinism
└── jest.config.ts / tsconfig*.json

apps/core-api/src/slo/                 # NEW — NestJS wiring
├── slo.module.ts                      # registers ScheduleModule.forRoot(), SloEvaluatorService, controller
├── slo.controller.ts                  # POST/GET /o/:slug/slo (definitions); GET /o/:slug/slo/:id/burn-rate (latest result)
├── slo-definitions.service.ts         # CRUD over slo_definitions via withTenant; PoliciesGuard-guarded
└── slo-evaluator.service.ts           # @Cron tick: for each org's SLOs, reads via PluginRegistry, calls libs/slo, caches latest result in-process

libs/persistence/prisma/
├── schema.prisma                      # EXTEND — new `SloDefinition` model (tenant-scoped, RLS)
└── migrations/NNNN_slo_definitions/   # NEW — CREATE TABLE + ENABLE/FORCE ROW LEVEL SECURITY + tenant_isolation policy

apps/web/src/…                         # EXTEND — w-error-budget widget (composed from existing stat+chart
                                        #   widget contracts, feature 003) rendering remaining budget / burn
                                        #   multiple / projected breach + stale indicator

apps/core-api/test/integration/        # NEW — slo.integration-spec.ts (Testcontainers; tenant isolation SC-002)
```

**Structure Decision**: Web-application layout, matching every prior feature. Pure, safety-relevant
math lives in a new framework-free `libs/slo` (unit-testable in total isolation from NestJS/DB/HTTP,
exactly like `libs/org-metrics`), while NestJS wiring (persistence, guards, the scheduled tick, the
HTTP surface) lives in a new `SloModule`. No new widget *contract type* is introduced — `w-error-budget`
is a composition of the existing `stat` contract (feature 003's fixed, closed widget library),
honoring the "fixed typed widget library, data-only modules" hybrid-canvas safety property.

## Complexity Tracking

> No Constitution Check violations — section intentionally empty.
