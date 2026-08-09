# Implementation Plan: Enable the Admission Gate Safely — Shadow Mode, Then Per-Org

**Branch**: `071-admission-gate-rollout` | **Date**: 2026-08-09 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/071-admission-gate-rollout/spec.md` (Story #205, Epic #187)

## Summary

Story #205 asks for the admission gate (feature 034) to be enabled safely:
shadow mode first, then per-org, with friction measured and a rollout/rollback
runbook. Specification-phase research (recorded in full in the spec's own
"Summary of a pre-implementation finding" section) established that **the
gate mechanism itself is already fully shipped** — two hand-authored stub
tasks that predate this spec (#253, closed; #254, open) delivered the
three-state gate (`off`/`shadow`/`on`), per-org admin API, tighten-only
3-layer policy with a non-overridable floor, structured shadow-mode logging,
and a web-feed shadow badge. What remains is: (1) closing a real test-coverage
gap — no integration test proves the manager brief (feature 042) behaves
correctly across all three gate states, only `off` is covered; (2) writing
two operational documents the acceptance criteria name but that do not yet
exist — a friction-measurement method and a rollout/rollback runbook. This
plan is scoped to exactly those two things: test coverage and documentation.
No production code path outside test files is touched.

## Technical Context

**Language/Version**: TypeScript (NestJS 10 backend, existing `apps/core-api`)
**Primary Dependencies**: `@modelcontextprotocol/sdk` (already a devDependency, used by
`mcp-connector.integration-spec.ts`), Jest + Testcontainers (existing integration harness) — no
new dependency
**Storage**: PostgreSQL via Prisma, existing `Organization.admissionPolicy` JSON column — no
schema change
**Testing**: Jest unit tests (`libs/vetting`), Jest + Testcontainers integration tests
(`apps/core-api/test/integration`) — the existing two-tier suite
**Target Platform**: Linux server (existing `core-api` deployment) — no new platform
**Project Type**: Web service (NestJS monorepo, existing) — this feature adds test files and docs
only, no new app/service
**Performance Goals**: N/A — no new runtime code path
**Constraints**: Per FR-008, the task breakdown's diff MUST touch only test files and
documentation/runbook files, plus minimal test-fixture helpers if FR-001/FR-002 require them —
enforced structurally (see Complexity Tracking / SC-004)
**Scale/Scope**: Two new integration test suites (or additions to the existing
`mcp-connector.integration-spec.ts`), two new documents (`docs/admission-gate-runbook.md`,
`docs/admission-gate-friction-measurement.md` or equivalent under this spec's directory — see
Project Structure)

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: N/A to re-evaluate — no new infrastructure component is being
  introduced; this plan explicitly forbids re-implementing anything (FR-008). PASS.
- **II. Security & Multi-Tenant Isolation First**: The gate's isolation properties
  (tenant-scoped `admissionPolicy`, admin-gated `PoliciesGuard`/`RequirePermission('admin')`,
  floor-clamping that cannot be bypassed by a stored value) are pre-existing and unchanged by this
  plan. The new integration tests strengthen verification of this boundary (US1) rather than
  weakening it. PASS.
- **III. Built for Scale & Statelessness**: No new service, no new stateful component. The
  gate resolution (`AdmissionGateService.effectiveGate`) is already stateless per-request.
  PASS.
- **IV. Event-Sourced Truth & Immutable Auditability**: No new event type. `admissionPolicy`
  changes are already audited via the existing global `AuditInterceptor` on
  `AdmissionPolicyController`. This plan adds no new mutation path. PASS.
- **V. Human-in-the-Loop for State-Changing Actions**: The actual act of moving any real
  organization to `mode: "on"` is explicitly out of this plan's scope (spec Assumptions) — it
  remains an operator decision made via the existing admin UI, following the runbook this plan
  produces. Nothing in this plan automates a rollout. PASS.
- **VI. Monorepo & Framework Discipline**: All new test code lives in the existing
  `apps/core-api` NestJS app's test tree; no new app or service. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: This plan's entire deliverable IS test coverage
  (US1) plus documentation (US2/US3) — directly in service of this principle. PASS.

No violations. Complexity Tracking table is empty (see below).

## Project Structure

### Documentation (this feature)

```text
specs/071-admission-gate-rollout/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output (documents existing entities touched; no new schema)
├── quickstart.md         # Phase 1 output — doubles as the verification walkthrough for SC-001
├── contracts/
│   └── admission-gate-runbook.md           # US3 deliverable (FR-005, FR-006)
│   └── friction-measurement-method.md      # US2 deliverable (FR-003, FR-004)
└── tasks.md              # Phase 2 output (/speckit-tasks — not created by /speckit-plan)
```

The two operational documents (US2, US3) are placed under this spec's own `contracts/` directory
rather than a top-level `docs/` tree, following this repo's existing convention of keeping a
feature's runbook-shaped artifacts co-located with its spec (e.g. `specs/035-secured-aws-infra`'s
`deploy/aws/README.md` is the one exception, made because that feature owns a whole deploy
pipeline; this feature owns no infrastructure of its own, so co-location is the better fit,
consistent with `specs/046-per-tenant-signal-integrations` and other specs whose quickstart.md
already carries operator-facing "how do I use this" content). `/speckit.taskstoissues` task
bodies will link directly to these files' final repo paths once merged.

### Source Code (repository root)

```text
apps/core-api/
├── src/vetting/                          # UNCHANGED — the gate mechanism (FR-008)
├── src/mcp-gateway/                      # UNCHANGED except possibly a fixture helper
└── test/integration/
    └── mcp-connector.integration-spec.ts # EXTENDED — new test cases for US1 (FR-001, FR-002)
                                           # (or a new sibling admission-gate-brief.integration-spec.ts
                                           #  if the existing file's fixture setup doesn't cleanly
                                           #  support all three gate modes — a decision for Phase 0
                                           #  research, not this plan)

libs/vetting/
└── src/shadow-mode.spec.ts               # UNCHANGED — already covers #253's own scope
```

**Structure Decision**: Existing NestJS monorepo, `apps/core-api` web service. This feature adds
test files under `apps/core-api/test/integration/` (extending or sitting alongside the existing
`mcp-connector.integration-spec.ts`, per Phase 0's decision) and two documentation files under
`specs/071-admission-gate-rollout/contracts/`. No new app, library, or module.

## Complexity Tracking

> Fill ONLY if Constitution Check has violations that must be justified

*No violations — table intentionally empty.*
