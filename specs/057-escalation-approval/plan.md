# Implementation Plan: Standing Pre-Approval for Automated Escalation Pages

**Branch**: `057-escalation-approval` | **Date**: 2026-08-08 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/057-escalation-approval/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Story #211 implements the governance mechanism that makes sibling story #210's escalation timer safe to actually turn on: an admin-only, audited grant/revoke endpoint for "standing approval" of an organization's escalation policy, where the approval is bound to a specific policy version and automatically invalidated by any subsequent edit to that policy. It exposes exactly one read surface an automated caller needs — `getValidApproval(tenantId)` — matching the `StandingApprovalPort` contract story #210's own spec already documents. Story #210 ships (and has already merged its planning against) a safe-default stub bound to that port that always refuses; this feature's only integration point with #210 is providing the real, durable-storage-backed implementation and letting #210's own already-tracked, already-blocked task (#489) swap the DI binding. No escalation is sent by this feature — it purely governs whether #210's sweep is permitted to send.

## Technical Context

**Language/Version**: TypeScript (NestJS), matching `apps/core-api` and `libs/oncall`.
**Primary Dependencies**: `@nestjs/common`, `PoliciesGuard`/`RequirePermission` (`@landfall/auth`), the existing `AuditInterceptor` (`@landfall/observability`), `PrismaService`/`withTenant` (`@landfall/persistence`). No new runtime dependency.
**Storage**: PostgreSQL — one new small tenant-scoped table, `OnCallEscalationApproval` (FORCE RLS), storing at most one current approval row per organization. Reads (but does not modify) story #210's `OnCallEscalationConfig` row to detect policy edits.
**Testing**: Jest unit tests for the pure version-comparison/validity logic, plus a Testcontainers integration spec proving grant/revoke/invalidate-on-edit/concurrent-operation behavior against real Postgres RLS.
**Target Platform**: Linux server (core-api container) — same runtime as every other admin on-call setting (`oncall-egress`, `escalation-config` from #210).
**Project Type**: Web service (NestJS monorepo) — backend-only; no frontend change (an admin UI surface for granting/revoking is a natural follow-up but not required for this feature's own acceptance criteria, which are API-level).
**Performance Goals**: A validity check must be a single indexed row read — no measurable latency budget beyond "cheap enough to call on every sweep tick for every tenant with an escalation config" (story #210's sweep calls this once per outstanding round, not once per organization per tick).
**Constraints**: MUST fail closed on any error/missing-org/cross-tenant query (FR-011); MUST NOT introduce a separate, undocumented expiration (FR-009); MUST detect a policy edit and invalidate without requiring a separate "notice the change" admin action (FR-007) — implemented as a versioning comparison, not a scheduled reconciliation job.
**Scale/Scope**: One new table, one new small admin controller/service, one new `StandingApprovalPort` implementation, zero UI, zero new timeline event type.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: No new infrastructure component — reuses the existing admin-permission guard, audit interceptor, and Postgres RLS pattern already used by `oncall-egress`/`escalation-config`. PASS.
- **II. Security & Multi-Tenant Isolation First**: The approval table is tenant-scoped under `FORCE ROW LEVEL SECURITY`; the validity-check read fails closed for a cross-tenant or missing org (FR-011), never leaking another tenant's approval state. Grant/revoke are admin-only, permission-checked before any write. PASS.
- **III. Built for Scale & Statelessness**: The validity check is a stateless, single-row read — safe to call from any replica of any consumer (story #210's sweep) with no shared in-process state. PASS.
- **IV. Event-Sourced Truth & Auditability**: Every grant/revoke is captured by the audit trail with actor/action/target/outcome (FR-003); a no-op revoke is recorded distinctly (FR-012) so the audit trail never implies a state change that didn't happen. Approval/revocation is deliberately NOT modeled as an incident-timeline event (spec Assumptions) — it is org-level administrative configuration, not an incident-scoped fact, consistent with how `oncall-egress`'s toggle is handled. PASS.
- **V. Human-in-the-Loop for State-Changing Actions**: This story IS the Principle V governance mechanism for story #210's automated sends — see #210's own plan.md Complexity Tracking entry, which names this exact story as the guardrail. This feature's own writes (grant/revoke) are themselves fully human-initiated, admin-gated, audited actions — nothing here is unattended. PASS (this feature is the guardrail, not a further deviation needing its own justification).
- **VI. Monorepo & Framework Discipline**: All work lands inside `apps/core-api`/`libs/oncall` using existing Nest module/guard/service conventions; no new service. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: SC-001–SC-005 are each directly measurable by an automated test named in the spec's Acceptance Scenarios. PASS.

No violations requiring a Complexity Tracking entry.

## Project Structure

### Documentation (this feature)

```text
specs/057-escalation-approval/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
│   └── escalation-approval.md
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/oncall/
├── src/
│   ├── approval.ts             # NEW — pure: isApprovalValid(approval, currentPolicyVersion) => boolean; policyVersionOf(config) helper
│   └── types.ts                 # EXTEND (already extended by #210) — StandingApprovalPort stays exactly as #210 already documented; no shape change here
└── test/
    └── approval.spec.ts         # NEW

apps/core-api/src/oncall/
├── escalation-approval.controller.ts   # NEW — admin POST grant / POST revoke, mirrors escalation-config.controller.ts's guard shape
├── escalation-approval.service.ts      # NEW — grant/revoke/getValidApproval, reads #210's OnCallEscalationConfig for the current policy version
├── oncall.module.ts                    # EXTEND — register the above; swap StandingApprovalPort binding to this real implementation (closes #210's task #489)
└── test/
    (integration specs live under apps/core-api/test/integration/, see below)

apps/core-api/test/integration/
└── oncall-escalation-approval.integration-spec.ts   # NEW — Testcontainers: grant, revoke, no-op-revoke, invalidate-on-edit (including revert-to-identical-value stays invalid), cross-tenant fail-closed, concurrent grant/revoke coherence

libs/persistence/prisma/
├── schema.prisma                 # EXTEND — new OnCallEscalationApproval model (tenant-scoped, RLS)
└── migrations/
    └── 00NN_oncall_escalation_approval/   # NEW migration (exact number confirmed at task time; sequenced AFTER story #210's own OnCallEscalationConfig migration, since this feature reads that table)
```

**Structure Decision**: Same two-layer split as story #210 (pure `libs/oncall` logic + thin NestJS admin module), landing in the same `apps/core-api/src/oncall/` directory story #210 already populates — this is the natural continuation of that module, not a new one. No frontend/CLI change (Option 1 / single-project, backend-only).

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

No constitutional violations. One non-constitutional complexity recorded for transparency: this feature's migration and its `escalation-approval.service.ts` both read story #210's `OnCallEscalationConfig` table, so this feature's tasks are sequenced after (and depend on) #210's own `OnCallEscalationConfig` migration and config-service existing — mirroring the same cross-story sequencing #210 itself used against #212, and #208 used against #206/#207 in this same epic. If #210 has not merged by the time this feature's tasks are picked up, the dependent tasks block cleanly rather than guessing at an unstable schema.
