# Implementation Plan: Telemetry Integration Readable-Source Honesty

**Branch**: `073-telemetry-readable-check` | **Date**: 2026-08-09 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/073-telemetry-readable-check/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

The integrations listing (`GET /o/:slug/integrations`) currently reports a telemetry-capable
provider (e.g. Coralogix) as simply "configured" the moment it verifies, identically to a
provider the diagnosis agent can actually query (Datadog, CloudWatch). This plan adds a derived
`readable` (+ `readableReason` when false) field to each telemetry-capable provider entry,
computed at read time by comparing the live provider registry's `telemetry`-capability set
against the live source-resolution mapping's readable-source set — both already exist and are
already exported; nothing is restated or hand-maintained. A standing structural test asserts the
subset relationship holds, so a future adapter that ships without a matching read plugin fails an
automated check instead of shipping silently. No storage, no migration, no new endpoint, no
change to what is persisted or to what the diagnosis agent is offered.

## Technical Context

**Language/Version**: TypeScript (NestJS 10 backend, React 18 frontend) — matches the rest of the monorepo.
**Primary Dependencies**: `@landfall/integrations` (provider registry, adapters), `apps/core-api/src/signals/tenant-credential-resolver.ts` (source-resolution mapping) — both already in use by `IntegrationsService`/`apps/web`; no new package.
**Storage**: N/A — readability is derived at read time from two already-in-memory definitions (the provider registry, the source-resolution mapping); nothing is persisted about it.
**Testing**: Jest — unit tests for `IntegrationsService.listProviders()`'s new field, plus one new structural regression spec (mirrors `apps/core-api/src/signals/sc010-no-bespoke-wiring.spec.ts`'s pattern of asserting a real, derived invariant rather than a hand-maintained list).
**Target Platform**: Linux server (`apps/core-api`) + browser (`apps/web`), both already-deployed monorepo targets.
**Project Type**: Web application (existing NestJS backend + React frontend, additive change only).
**Performance Goals**: No measurable change — the added computation is an in-memory set-membership check over a handful of registered adapters, with zero additional I/O; `listProviders()` must remain Postgres-only per feature 041's FR-017 (it must keep answering through a secrets-manager outage).
**Constraints**: Must not add a sixth value to the existing five-value source-resolution refusal vocabulary (FR-008); must not change what `configure()`/`verify()` persist (FR-006); must not change the diagnosis agent's advertised capability list (FR-007, SC-005).
**Scale/Scope**: Bounded by the number of registered integration adapters (currently 11) — not a scale-sensitive path.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: N/A — no new infrastructure component; reuses two already-adopted, already-in-repo definitions (`IntegrationRegistry.describe()`, `INTEGRATION_TO_SOURCE`). PASS.
- **II. Security & Multi-Tenant Isolation First**: Readability is a property of the *provider definition* (which adapters exist, which sources have plugins), never of tenant-specific data or credentials — it requires no tenant context and reads no secret, so there is no new cross-tenant surface. PASS.
- **III. Built for Scale & Statelessness**: No state is introduced; the computation is pure and stateless per request, same as the rest of `listProviders()`. PASS.
- **IV. Event-Sourced Truth & Immutable Auditability**: Readability is a computed display fact about global provider configuration, not an incident-domain fact — it has no timeline, no event, and needs none (mirrors how `healthFreshness` is already computed fresh on every read, never stored). PASS.
- **V. Human-in-the-Loop**: N/A — no state-changing action; this is a read-only listing enhancement. PASS.
- **VI. Monorepo & Framework Discipline**: Implemented entirely inside the existing `apps/core-api` `IntegrationsModule`, `libs/integrations`, and `apps/web` integrations feature — no new service, no new module. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: Every functional requirement maps to an acceptance scenario; adds a standing regression test (FR-010) that fails before the fix and passes after, proving it actually detects the defect. PASS.

No Complexity Tracking entries required — no principle is bent or deviated from.

## Project Structure

### Documentation (this feature)

```text
specs/073-telemetry-readable-check/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md         # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/integrations/src/
├── registry.ts                    # IntegrationRegistry — gains an exported
│                                   #   createIntegrationRegistry(awsAdapter) factory,
│                                   #   extracted from IntegrationsService's inline
│                                   #   registration list so tests derive the SAME
│                                   #   provider set as production (no duplication).
└── index.ts                       # export the new factory

apps/core-api/src/
├── signals/
│   └── tenant-credential-resolver.ts   # SOURCE_TO_INTEGRATION / INTEGRATION_TO_SOURCE
│                                        # already exported — comment corrected (FR-009);
│                                        # no behavioral change to resolution itself.
└── integrations/
    ├── integrations.service.ts    # listProviders() gains readable/readableReason,
    │                               #   uses the new createIntegrationRegistry() factory,
    │                               #   imports INTEGRATION_TO_SOURCE for the derived check.
    ├── integrations.service.spec.ts   # existing unit test file — new cases for
    │                                   #   readable/readableReason on Coralogix vs Datadog.
    └── telemetry-readable.spec.ts     # NEW — the standing structural/derived-subset
                                        #   regression test (FR-010 / User Story 2).

apps/web/src/
├── api/integrations.ts            # Provider interface gains readable?/readableReason?
└── features/integrations/
    └── IntegrationsPanel.tsx      # renders "connected but not readable" distinctly
                                    #   from the existing configured/health badges.
```

**Structure Decision**: Purely additive changes inside the three places that already own this
surface — `libs/integrations` (provider registry), `apps/core-api/src/integrations` +
`apps/core-api/src/signals` (the listing endpoint and the source-resolution mapping it derives
from), and `apps/web/src/features/integrations` (the page an operator actually looks at). No new
app, module, or library.

## Complexity Tracking

> Fill ONLY if Constitution Check has violations that must be justified

*No violations — table intentionally omitted.*
