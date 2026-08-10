# Implementation Plan: Derive the Egress Gate From What the Tenant Configured

**Branch**: `088-egress-gate-tenant` | **Date**: 2026-08-10 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/088-egress-gate-tenant/spec.md` (GitHub issue landfalls-ai/landfall#301, Epic #300)

## Summary

`IntegrationsService.getEgressStatus()` (`apps/core-api/src/integrations/integrations.service.ts:431-439`)
computes the single `realEgressEnabled` flag as `slackConfigured && flag` — a provider named
literally in the gate. An organization that connects a non-Slack chat provider (Teams, Telegram —
both already registered adapters with `capabilities = ['chat']`) can turn the enablement setting
on and real egress still never arms, with no error surfaced anywhere.

The fix replaces the single hardcoded `slackConfigured` boolean with a derived check: "does this
tenant have at least one **configured** connection for a provider that declares the `'chat'`
capability in the registry?" The registry already exposes exactly this via
`IntegrationRegistry.describe('chat')` (`libs/integrations/src/registry.ts:28-32`), which already
filters adapters by `Capability` — nothing new needs to be built, only wired into the egress
gate. The existing `slackConfigured`/`pagerDutyConfigured` informational fields on `EgressStatus`
are left in place for backward-compat/observability; only the *decision* (`realEgressEnabled`)
changes its derivation.

## Technical Context

**Language/Version**: TypeScript (NestJS backend), matching the rest of `apps/core-api`
**Primary Dependencies**: None new — reuses `@landfall/integrations` (`IntegrationRegistry`,
  `Capability`, `ConfigStore`) already injected into `IntegrationsService`
**Storage**: PostgreSQL via the existing `ConfigStore` port (`apps/core-api/src/integrations/prisma-config-store.ts`,
  feature 041's `integration_configs` table) — no schema change, no migration
**Testing**: Jest unit tests (`apps/core-api/src/integrations/integrations.service.spec.ts` or a
  new co-located spec) + the existing Testcontainers integration spec
  `apps/core-api/test/integration/oncall-egress-mode.integration-spec.ts`, which MUST pass unmodified (SC-002)
**Target Platform**: `apps/core-api` (NestJS service), Linux container, existing deployment path
**Project Type**: Web service (monorepo `apps/core-api` + `libs/integrations`) — backend-only change
**Performance Goals**: No new I/O — the change is a substitution inside a function that already
  reads `store.list(tenantId)` once; no additional store or network calls are introduced
**Constraints**: FR-006/FR-007 (no new secret-manager dependency on this read path); FR-010/FR-011
  (byte-identical posture for pre-existing configurations — no widening)
**Scale/Scope**: One function (`getEgressStatus`), one new small pure helper (eligible-provider-id
  derivation), zero new endpoints, zero new Prisma models

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: N/A — no new infrastructure component; reuses the existing
  `IntegrationRegistry.describe()` capability filter that already exists for this exact purpose
  (listing eligible providers), rather than adding a second parallel provider list. **PASS**
- **II. Security & Multi-Tenant Isolation First**: The change reads `store.list(tenantId)`, the
  same tenant-scoped call already made today — no new cross-tenant surface. The gate direction
  stays fail-closed (FR-008/FR-009). **PASS**
- **III. Built for Scale & Statelessness**: No new state, no new I/O; `getEgressStatus` remains a
  pure derivation over one existing store read. **PASS**
- **IV. Event-Sourced Truth & Immutable Auditability**: No new mutation path; `setRealEgress`
  (the only write) is unchanged. No audit-event shape changes. **PASS**
- **V. Human-in-the-Loop for State-Changing Actions**: N/A — this story does not add or change
  any state-changing/write action; it only changes which provider connections are recognized as
  eligible to arm an *already* admin-gated, already-audited setting (`setRealEgress`, unchanged
  by this story). **PASS**
- **VI. Monorepo & Framework Discipline**: Change stays inside the existing `apps/core-api` +
  `libs/integrations` NestJS structure; no new service, no new module. **PASS**
- **VII. Spec-Driven, Test-Backed Delivery**: FR-010/SC-002 make the existing integration spec a
  hard regression gate; new unit tests cover FR-001–FR-005, FR-008, SC-003–SC-005. **PASS**
- **Integration documentation (v1.1.0)**: N/A — this story changes an internal eligibility rule
  for an already-shipped, already-documented setting (feature 028's real-egress toggle); it adds
  no new externally-facing integration, provider, or setup flow. No docs-site FR required.

**Result**: PASS, no deviations. No Complexity Tracking entries needed.

## Project Structure

### Documentation (this feature)

```text
specs/088-egress-gate-tenant/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/            # Phase 1 output (behavioral contract only — no new HTTP surface)
└── tasks.md              # Phase 2 output (/speckit-tasks — not created by this command)
```

### Source Code (repository root)

```text
libs/integrations/src/
├── registry.ts                    # UNCHANGED — describe(capability) already exists
└── types.ts                       # UNCHANGED — Capability type already exists

apps/core-api/src/integrations/
├── integrations.service.ts        # MODIFIED — getEgressStatus() eligibility derivation
└── integrations.service.spec.ts   # NEW/EXTENDED — unit coverage for the new derivation

apps/core-api/src/comms/
└── comms.service.ts                # UNCHANGED — already calls isRealEgress(); test-double only

apps/core-api/src/oncall/
├── oncall.service.ts               # UNCHANGED call sites (:132, :231) — verified as regression, not edited
└── channel-mirror.service.ts       # UNCHANGED call site (:127) — verified as regression, not edited

apps/core-api/test/integration/
└── oncall-egress-mode.integration-spec.ts   # UNCHANGED — hard regression gate (SC-002)
```

**Structure Decision**: Single-service change confined to `apps/core-api/src/integrations/` (the
one file that owns `getEgressStatus`), using the already-existing capability-filter surface in
`libs/integrations/src/registry.ts`. No new project, app, or library.

## Complexity Tracking

*No violations — table intentionally omitted.*
