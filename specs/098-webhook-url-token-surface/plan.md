# Implementation Plan: Webhook URL + Ingest-Token Surface for Alert Sources

**Branch**: `098-webhook-url-token-surface` | **Date**: 2026-08-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/098-webhook-url-token-surface/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Two independent gaps, closed with zero new storage: (1) no provider declares whether it can send
alerts inbound — `IntegrationsService.listProviders()` gains a derived, per-provider
`canOpenIncident: boolean` computed from a single new canonical constant,
`INGEST_CAPABLE_SOURCES` (`libs/triggers/src/ingest-capability.ts`), crossed with a small
provider-id↔trigger-source map local to that same file — never a hand-edited flag on any adapter's
static `capabilities` array; (2) the already-shipped `POST /o/:slug/triggers/ingest-token` has no
UI anywhere — a new `AlertSourcePanel` in `apps/web/src/features/integrations/` calls that
endpoint verbatim, renders the token exactly once, and computes the displayed webhook URL from the
app's own configured API base (never a hand-typed literal). `INGEST_CAPABLE_SOURCES` is
deliberately the ONE place #321's routing work also updates when it wires Coralogix/Grafana
through the new door (research.md R1) — this feature reads it, never forks a second copy.

## Technical Context

**Language/Version**: TypeScript (NestJS backend, React frontend), matching `apps/core-api` /
`apps/web`.
**Primary Dependencies**: None new — reuses the existing `IntegrationRegistry`, the existing
`POST /o/:slug/triggers/ingest-token` route, and `apps/web`'s existing fetch client / integrations
feature module.
**Storage**: None new — the alert-source indicator is derived at read time; the token stays
SHA-256-hashed exactly as today.
**Testing**: Jest unit tests for the derivation function; a Testcontainers integration spec
extending the existing `integrations.integration-spec.ts` for `listProviders()`'s new field; a web
component test for the mint-once/rotate-warning UI; one end-to-end test that posts to the exact
URL string the UI renders (SC-003/FR-009).
**Target Platform**: Linux server (core-api) + browser (web SPA).
**Project Type**: Web application (NestJS backend + React frontend) — both sides touched, no new
app.
**Performance Goals**: N/A — read-time derivation over an already-loaded in-memory registry, no
new I/O.
**Constraints**: MUST NOT add a new database column/table (spec's own "reuse the existing GET
listing and the existing token route" constraint); MUST NOT render any raw tenant/org id or UUID
(FR-008); the displayed URL MUST be the literal real route (FR-005/FR-009).
**Scale/Scope**: One new small pure module (`libs/triggers/src/ingest-capability.ts`), one
additive field on `IntegrationsService.listProviders()`'s response + the `Provider` web type, one
new web panel + its API client function (reusing the existing token-issue endpoint), no new
backend endpoint.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: No new dependency on either side — the web panel is ordinary React
  reusing the existing `fetchJson`/`orgPath` client helpers. PASS.
- **II. Security & Multi-Tenant Isolation First**: The token-mint endpoint is already
  owner/admin-gated and audited (feature 002); this plan adds no new trust boundary, only a UI in
  front of it. The displayed URL carries no tenant/org id (FR-008), consistent with feature
  024/031's identity guardrail. PASS.
- **III. Built for Scale & Statelessness**: The capability derivation is a pure, stateless
  function over the already-loaded registry + a static constant — no per-request I/O, no cache
  needed. PASS.
- **IV. Event-Sourced Truth & Auditability**: No new event type — token issuance already appends
  `trigger.ingest_token.issued` via the existing audit call; this plan changes nothing about that.
  PASS.
- **V. Human-in-the-Loop**: N/A — this is a read-and-mint admin surface, not an automated write
  path.
- **VI. Monorepo & Framework Discipline**: Ordinary additive changes inside
  `apps/core-api/src/integrations/`, `libs/triggers/src/`, and
  `apps/web/src/features/integrations/`. No new deployable service. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: FR-001–FR-009 and SC-001–SC-005 are each directly
  testable, including an end-to-end test that posts to the surface's own rendered URL (SC-003) —
  proof, not inspection. PASS.

No violations requiring a Complexity Tracking entry.

## Project Structure

### Documentation (this feature)

```text
specs/098-webhook-url-token-surface/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
│   └── alert-source-surface.md
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/triggers/src/
└── ingest-capability.ts                             # NEW: INGEST_CAPABLE_SOURCES constant,
                                                       # provider-id↔source map, supportsInboundAlerting()

apps/core-api/src/integrations/
└── integrations.service.ts                          # MODIFY: listProviders() gains
                                                       # canOpenIncident per provider

apps/web/src/api/
└── integrations.ts                                   # MODIFY: Provider gains canOpenIncident;
                                                       # NEW: issueIngestToken(), the token-mint call

apps/web/src/features/integrations/
├── AlertSourcePanel.tsx                              # NEW: mint-once display + rotate-with-warning
├── useIngestToken.ts                                 # NEW: hook wrapping issueIngestToken()
└── IntegrationsPanel.tsx                             # MODIFY: renders the alert-source indicator
                                                       # + entry point into AlertSourcePanel

apps/core-api/test/integration/
└── integrations.integration-spec.ts                  # MODIFY: extend for canOpenIncident + a
                                                       # real-URL-post end-to-end assertion

libs/triggers/test/
└── ingest-capability.spec.ts                         # NEW
```

**Structure Decision**: Web application structure (NestJS backend + React frontend), both touched
additively. No new deployable app, no new npm dependency, no new database migration.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

None.
