# Implementation Plan: Escalation Timer

**Branch**: `056-escalation-timer` | **Date**: 2026-08-08 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/056-escalation-timer/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Story #210 closes the "notice silence" loop for on-call paging: when a paged responder neither acknowledges (story #209's `oncall.page.acknowledged`) nor joins the room within an organization's configured timeout, a periodic, restart-safe sweep escalates to the next responder in the chain — the org's PagerDuty escalation policy when configured (story #212), else an admin-configured fallback list — and appends a loud `oncall.escalation.exhausted` event if the whole chain runs out with no answer. Every escalation page requires a valid standing pre-approval for the org's escalation policy (story #211) before it is allowed to send, fail-closed with a named reason otherwise. No new mutable timer state: "page outstanding past timeout" is derived fresh from the timeline on every sweep tick, mirroring feature 040's `selfmon-reconcile` pattern, which is what makes escalation correct across process restarts and Landfall's multiple stateless replicas. This plan supersedes the two hand-authored stub tasks #243/#244 with a full spec/plan/tasks breakdown; where later tasks depend on code from sibling stories #211/#212 that have not landed yet, they are sequenced/blocked accordingly rather than guessing at an unstable interface (the same pattern story #208 used against #206/#207).

## Technical Context

**Language/Version**: TypeScript (NestJS), matching the rest of `apps/core-api` and `libs/oncall`.
**Primary Dependencies**: `@nestjs/common`/`@nestjs/schedule` (or the repo's existing sweep-interval convention — see research.md) for the periodic tick, `libs/oncall` (paging idempotency, join-state, event vocabulary), `libs/integrations` (`pagerduty-adapter.ts`, extended by story #212 with escalation-policy reads), `testcontainers` + the existing Postgres/Redis Testcontainers harness. No new runtime dependency.
**Storage**: PostgreSQL — reads the existing timeline-event tables (via `libs/persistence`) to derive outstanding-page state; adds one new small tenant-scoped config table for per-org escalation settings (timeout minutes + ordered fallback responder list), following the `integration_configs` (migration `0017`) precedent rather than a column on `Organization`, since a fallback list is structured, provider-shaped data. No mutable per-incident timer table (Principle IV — see Constitution Check).
**Testing**: Jest unit tests for the pure chain-resolution and outstanding-page-derivation functions (fixture-based, no I/O — mirrors `libs/oncall/test/join-state.spec.ts`/`paging.spec.ts`), plus Testcontainers integration specs under `apps/core-api/test/integration/` for the sweep's end-to-end behavior (escalate, exhaust, idempotent-under-overlap, restart-safety, refused-without-approval).
**Target Platform**: Linux server (core-api container) — same runtime as every other sweep in this codebase (feature 040's `selfmon-reconcile`, feature 025's `provisional-sweep`, feature 030's `mcp-sweep`).
**Project Type**: Web service (NestJS monorepo) — backend-only; no frontend change (the room's existing `w-oncall`-style join-state/roster surface, if any UI exists yet, is out of scope — this story's UI footprint is limited to the timeline events it appends, which existing timeline rendering already displays generically).
**Performance Goals**: Escalation must fire within one sweep interval of the org's timeout elapsing (SC-001) — no numeric throughput target beyond keeping the sweep interval small relative to the shortest allowed org timeout (research.md picks the concrete interval).
**Constraints**: MUST NOT hold escalation-timer state only in process memory (FR-002); MUST NOT send an escalation page without a valid standing approval (FR-007, depends on story #211's port); MUST NOT duplicate a page or an exhaustion event under overlapping sweep ticks (FR-008/FR-011); MUST NOT escalate a closed incident (FR-012); MUST NOT introduce a new send path — reuses feature 009's approval-gated `comms.message.*` draft/send mechanism (per spec Assumptions).
**Scale/Scope**: One new sweep service, one new pure chain-resolution module, one new small per-org config table + admin read/write endpoint, one new timeline event type (`oncall.escalation.exhausted`), extension of the existing paging idempotency-key shape. No new deployable service.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: No new infrastructure component. The sweep reuses the in-repo reconcile-sweep pattern already established by features 040/025/030 rather than adopting a distributed cron/scheduler library — proportionate, since the existing pattern already solves "idempotent, restart-safe, multi-replica-safe periodic work" for this exact class of problem. PASS.
- **II. Security & Multi-Tenant Isolation First**: The per-org escalation config (timeout, fallback list) and the escalation-policy standing approval are both tenant-scoped and read/written inside the existing `withTenant` RLS wrapper; the sweep itself iterates tenants the same RLS-safe way feature 040's reconcile and story #212's adapter are expected to (research.md confirms the enumeration pattern). No cross-tenant read. PASS.
- **III. Built for Scale & Statelessness**: The core design constraint of this entire feature — no in-memory timer, sweep state derived fresh from the timeline every tick, safe under overlapping ticks and across replicas (FR-002, FR-008, edge cases). PASS.
- **IV. Event-Sourced Truth & Auditability**: Escalation state ("is this page still outstanding") is read from the timeline, never from a bespoke mutable timer row; every escalation and every exhaustion is itself an appended, immutable timeline event carrying provenance (policy/list reference, approval version — FR-009). PASS.
- **V. Human-in-the-Loop**: This is the principle under direct tension here — automated pages sent with no per-page human click. The spec's own User Story 4 / FR-007 is the explicit, documented guardrail: escalation refuses to send without a valid **standing** pre-approval (story #211), which is itself an audited, revocable, version-bound admin grant, not a bypass of Principle V but the "explicitly-governed exception" the constitution's Principle V parenthetical anticipates ("tiered auto-execute for well-worn, low-risk runbooks is a future, explicitly-governed exception, not a default"). Recorded below in Complexity Tracking as a deliberate, guardrailed deviation, per story #211's own acceptance criteria ("record as deliberate deviation-with-guardrail").
- **VI. Monorepo & Framework Discipline**: All work lands inside `apps/core-api`/`libs/oncall`/`libs/integrations` using existing Nest module/guard/service conventions; no new service. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: SC-001–SC-005 are each directly measurable by an automated test named in the spec's Independent Test / Acceptance Scenarios. PASS.

## Project Structure

### Documentation (this feature)

```text
specs/056-escalation-timer/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
│   └── escalation-timer.md
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/oncall/
├── src/
│   ├── escalation.ts            # NEW — pure: resolve next responder (PD policy | fallback list | no-chain), given a chain input
│   ├── escalation-sweep.ts      # NEW — pure: derive "outstanding past timeout" + "exhausted" rounds from a timeline snapshot + config
│   ├── events.ts                # EXTEND — add ONCALL_EVENT_TYPES.escalationExhausted ('oncall.escalation.exhausted') + builder
│   ├── paging.ts                # EXTEND — escalationIdempotencyKey(incidentId, responderId, resolutionSeq, level)
│   └── types.ts                 # EXTEND — EscalationConfig, EscalationChainResolution, EscalationRoundState,
│                                 #          StandingApprovalPort, EscalationPolicyPort, AlwaysRefuseApprovalPort
│                                 #          (the fail-closed default binding — see tasks.md T004/T014/T015: this
│                                 #          is what keeps sends refused-by-default from the FIRST PR that can
│                                 #          send anything, not only once story #211's real port lands)
└── test/
    ├── escalation.spec.ts       # NEW
    └── escalation-sweep.spec.ts # NEW

apps/core-api/src/oncall/
├── escalation-sweep.service.ts       # NEW — the periodic tick; wires escalation-sweep.ts against real timeline reads + comms draft/send + approval-port check
├── escalation-config.controller.ts   # NEW — admin GET/PUT of per-org timeout + fallback list (mirrors oncall-egress.controller.ts's shape)
├── escalation-config.service.ts      # NEW — reads/writes the new per-org config table inside withTenant
├── oncall.module.ts                  # EXTEND — register the above
└── test/
    (integration specs live under apps/core-api/test/integration/, see below)

apps/core-api/test/integration/
└── oncall-escalation.integration-spec.ts   # NEW — Testcontainers: escalate-on-timeout, no-escalate-on-ack/join, exhaustion (once, not twice), refused-without-standing-approval, restart-safety (derive-from-timeline-only), overlapping-sweep-idempotency

libs/persistence/prisma/
├── schema.prisma                 # EXTEND — new OnCallEscalationConfig model (tenant-scoped, RLS)
└── migrations/
    └── 0030_oncall_escalation_config/   # NEW migration (exact number confirmed at task time against the then-current HEAD)
```

**Structure Decision**: Pure addition inside the existing `libs/oncall` (pure/framework-free projection + resolution logic, consistent with how `join-state.ts`/`paging.ts` are already structured there) plus the existing `apps/core-api/src/oncall/` NestJS module (Option 1 / single-project — backend-only; no frontend or CLI change). This keeps the same two-layer split (pure lib + thin NestJS service) every other `libs/oncall` capability already uses, so `escalation.ts`/`escalation-sweep.ts` are exhaustively unit-testable without Testcontainers, and only the wiring (`escalation-sweep.service.ts`) needs the integration suite.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| Automated, unattended send of a follow-up page (tension with Principle V's "automation MUST NOT write to production or mutate tenant state unattended") | The entire point of this feature (and the epic) is a page that goes out **without** a human clicking approve each time a responder goes silent — a human-in-the-loop-per-page design would reintroduce the exact silence-on-silence failure this epic exists to close. | A per-page approval prompt was rejected: nobody is necessarily watching to approve it (the paged responder is the one who's gone silent), so requiring a live approval click defeats the feature. Constitution Principle V explicitly anticipates this as a **named, future, explicitly-governed exception** ("tiered auto-execute for well-worn, low-risk runbooks"); story #211 IS that governance — a standing approval that is admin-granted once, audited, revocable at any time, and invalidated automatically by any edit to the underlying policy (so an approval can never silently apply to a policy nobody actually reviewed). This feature (#210) does not weaken that guardrail — it is a hard dependency: FR-007 refuses to send with no valid standing approval, fails closed with a named reason, and that refusal itself is never treated as chain exhaustion (so a missing approval can't masquerade as "nobody was reachable"). |
| New per-org config table (`OnCallEscalationConfig`) rather than reusing `integration_configs` (0017) directly | The escalation timeout + fallback responder list are Landfall-owned configuration (not a third-party credential/health-check record), so they don't fit `integration_configs`'s provider-secret shape; a dedicated table keeps that model's RLS/shape contract intact for its actual purpose. | Storing the fallback list as a JSON blob inside `integration_configs`'s existing schema was considered and rejected: it would silently repurpose a table whose row shape and access patterns (`SecretsBackend`-fronted secret values, health-check history) are specifically about third-party provider credentials, not first-party per-org preferences — precedent elsewhere in the repo (e.g. `Organization.guestJoinEnabled`, SLO definitions) is a small dedicated model for this shape of data. |
