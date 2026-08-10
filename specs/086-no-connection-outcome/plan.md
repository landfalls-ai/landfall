# Implementation Plan: Explicit no-connection outcome for remediation execution

**Branch**: `086-no-connection-outcome` | **Date**: 2026-08-10 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/086-no-connection-outcome/spec.md` (GitHub issue #292, epic #289 story 3)

## Summary

`RemediationService.execute()` selects a write adapter with `selectAdapter`, whose `SimulationWriteAdapter.supports()` returns `true` for every action type and sits last in the adapter list — so an AWS-shaped action for an organization with no usable AWS connection falls through to simulation and reports `status: 'executed', simulated: true`, indistinguishable at the status level from a deliberate dry-run. The fix adds one new, cheap, pure gating check immediately before adapter selection: for an AWS-shaped action type (`supportsAwsAction`), resolve the organization's AWS connection using the SAME pure resolver feature 046 already ships (`resolveConnection('aws', ...)` + `describeResolution()`, from `@landfall/integrations`) against the tenant's stored connections (`ConfigStore.list(tenantId)` — no AWS API call, no secret read). When that resolution is not `'ok'`, `execute()` short-circuits before touching any adapter and reports a new, structurally distinct outcome — `status: 'no-connection'` — carrying the resolver's exact refusal kind (`not-configured` / `ambiguous` / `unknown-connection`) and appends it to the timeline via the *existing* `remediation.failed` event type, extended with two additive, optional payload fields. Everything else (an action type no real adapter claims, an AWS-connected organization whose real adapter call fails) is untouched.

This deliberately does **not** depend on epic #289 story 1 (issue #290, `specs/084-remediation-credential-resolution/`) having merged: story #290's own spec explicitly scopes "present the reason to the responder" out of itself into this story, and its own `resolveAwsCredentials()` contract is designed to share the exact same `TenantCredentialResolver` cache key as the already-shipped, already-merged `resolve()`/`resolveConnection()` this plan uses — so the two land coherently in either merge order with zero redundant work once both are live (research.md R1).

## Technical Context

**Language/Version**: TypeScript (Node.js), NestJS — same as the rest of `apps/core-api`.
**Primary Dependencies**: `@landfall/integrations` (`resolveConnection`, `describeResolution`, `ConfigStore`, `CONFIG_STORE` token) — already a dependency of `apps/core-api`, newly imported into `apps/core-api/src/remediation/`; `@landfall/remediation` (`supportsAwsAction`, already exported from `aws-plan.ts`). No new package.
**Storage**: PostgreSQL, via the existing `integration_configs` table (migration `0022`, feature 046) — read-only, via the existing `ConfigStore.list()` call already used elsewhere. No migration.
**Testing**: `node --test`/Jest unit tests in `libs/remediation` (reducer/event-builder) and `apps/core-api/src/remediation` (service-level gating); the existing Testcontainers suite `apps/core-api/test/integration/remediation.integration-spec.ts`, extended (not replaced) with the no-connection cases.
**Target Platform**: Linux containers (core-api), same as today.
**Project Type**: Backend service change inside the existing monorepo (`libs/remediation` + `apps/core-api/src/remediation`) — no frontend route change required for the fix itself (the existing `execute` response and timeline already reach the war room's remediation panel and the postmortem/manager-brief projections that read `RemediationState`).
**Performance Goals**: No new goal beyond "adds at most one already-cached `ConfigStore`/resolution lookup to an AWS-shaped `execute()` call" — bounded by the same 60-second resolution cache feature 046 already established (shared cache key with story #290's own planned method, research.md R1), so this is not a new per-call cost class.
**Constraints**: MUST NOT weaken or bypass `canExecute` (Principle V) — the new check runs strictly AFTER the guard passes, exactly where adapter selection already happens. MUST NOT introduce a second, competing resolution vocabulary (FR-002/FR-003) — reuses 046's `ConnectionResolution`/`describeResolution` verbatim. MUST NOT add a database migration or new persisted entity (FR-008) — the new payload fields are additive and optional on the existing `remediation.failed` event type.
**Scale/Scope**: One reducer (`reduceRemediation`), one event builder (`libs/remediation/src/events.ts`), one type addition (`RemediationStatus`), one service method (`RemediationService.execute()`), one module wiring change (`remediation.module.ts` imports `IntegrationsModule`), plus the two downstream renderers (postmortem, manager brief) that already project `RemediationState`/`remediation.*` events. No new entities, no new routes, no new event type.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. No new infrastructure component. `resolveConnection`/`describeResolution` (feature 046) are reused verbatim, not reimplemented; recorded in `research.md` per Principle I's evidence requirement.
- **II. Security & Multi-Tenant Isolation First** — PASS. The gating check reads only the calling organization's own `ConfigStore.list(tenantId)` rows (already RLS-scoped, feature 041); no new cross-tenant surface. No secret value is read or logged — the check is deliberately connection-*existence*, not credential resolution, so it makes zero AWS/STS calls (SC-001/SC-003).
- **III. Built for Scale & Statelessness From Day One** — PASS. The new check is a stateless per-call computation against an existing 60-second in-process cache (shared key with 046/290); no new shared or per-instance state.
- **IV. Event-Sourced Truth & Immutable Auditability** — PASS, and this feature is a direct instance of the principle: the no-connection outcome is recorded as an ordinary timeline event (FR-006), reusing the existing `remediation.failed` event type with two additive, optional payload fields — no new event type, no schema migration, replay-safe (an old timeline with neither field present continues to reduce to today's `'failed'` status exactly as it always has).
- **V. Human-in-the-Loop for State-Changing Actions** — PASS, and explicitly a non-goal to touch. `canExecute` (feature 007) is unchanged and still runs first; this feature only changes what happens to an *already-approved* execution attempt when no connection is usable (FR-009).
- **VI. Monorepo & Framework Discipline** — PASS. Change stays inside the existing NestJS `apps/core-api` + `libs/remediation` structure; `RemediationModule` gains one `imports: [IntegrationsModule]` line, the same pattern `TenantSignalsModule` already uses to reach `CONFIG_STORE`.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. This plan follows spec → plan → tasks; acceptance scenarios and success criteria are already testable/measurable in `spec.md`.
- **Integration documentation gate** — N/A. This feature adds no new externally-facing integration type and no new customer-facing setup step — it changes only how an existing, already-documented AWS remediation path reports an existing failure class. No docs-site FR required.

No violations. Complexity Tracking table intentionally omitted (nothing to justify).

## Project Structure

### Documentation (this feature)

```text
specs/086-no-connection-outcome/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/            # Phase 1 output (internal interface contract)
└── tasks.md              # Phase 2 output (/speckit-tasks — not created here)
```

### Source Code (repository root)

```text
libs/remediation/src/
├── types.ts              # RemediationStatus gains 'no-connection'; new ConnectionRefusalReason
│                          # union (mirrors @landfall/integrations' ConnectionResolution['status']
│                          # minus 'ok', duplicated deliberately — see research.md R2 — plus a
│                          # structural test pinning the mirror)
├── events.ts              # new connectionRefusedEvent() builder — emits the EXISTING
│                          # REMEDIATION_EVENT_TYPES.failed with two additive payload fields
├── state-machine.ts       # reduceRemediation(): a `failed` event carrying `connectionReason`
│                          # projects status 'no-connection' (not 'failed'); absent → unchanged
└── test/remediation.spec.ts  # extended: reducer + event-builder unit coverage for the new case

apps/core-api/src/remediation/
├── remediation.service.ts    # execute(): new gating check before selectAdapter, for AWS-shaped
│                              # action types only — resolveConnection('aws', stored, connectionId)
│                              # against ConfigStore.list(tenantId); non-'ok' short-circuits to the
│                              # no-connection outcome, never reaching adapter construction
├── remediation.module.ts     # imports: [..., IntegrationsModule] to reach CONFIG_STORE
└── *.spec.ts                 # unit coverage for the new gating branch

apps/core-api/src/postmortem/ + apps/core-api/src/mcp-gateway/
└── (existing projections that already read RemediationState/remediation.* events) — verified to
    render the new 'no-connection' status distinctly; extended only if a hardcoded status→label
    switch does not already have a safe default (research.md R4)

apps/core-api/test/integration/
└── remediation.integration-spec.ts  # extended: not-configured / ambiguous / unknown-connection
                                      # no-connection cases; existing simulation-path cases
                                      # unmodified (SC-003)
```

**Structure Decision**: No new project or app. Backend-only change entirely inside the existing
`libs/remediation` (pure core) and `apps/core-api/src/remediation` (NestJS wiring), following the
same layering feature 007 already established. `apps/core-api/src/postmortem` and
`apps/core-api/src/mcp-gateway` are touched only if their existing rendering does not already
degrade safely to an unrecognized/new status (verified in research.md, not assumed).

## Complexity Tracking

*No entries — Constitution Check reported no violations.*
