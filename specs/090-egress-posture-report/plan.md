# Implementation Plan: Report the egress posture of every registered provider

**Branch**: `090-egress-posture-report` | **Date**: 2026-08-10 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/090-egress-posture-report/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

`GET /o/:slug/oncall/egress` (feature 028) reports egress posture as two hardcoded booleans —
`slackConfigured` and `pagerDutyConfigured` — against a registry of eleven registered providers
(Slack, PagerDuty, Opsgenie, Telegram, Teams, Datadog, Coralogix, Azure, GCP, AWS, plus an
internal Mock/template adapter). An administrator whose organization uses Teams instead of Slack
gets a response that looks identical to "nothing connected." The fix: `EgressStatus` gains a
`providers` collection derived from `IntegrationRegistry.describe()` (the same registry-derived
pattern `IntegrationsService.listProviders()` already uses one method away, at
`apps/core-api/src/integrations/integrations.service.ts:158-182`) crossed with `ConfigStore.list()`
— never `configWithSecrets` — so the response stays fully derivable without a secret-manager read
and survives a secrets-backend outage (FR-006/FR-007, inherited from the existing FR-017
guarantee `getEgressStatus` already provides today). Each entry carries the provider's declared
`capabilities` (`Capability = 'paging' | 'chat' | 'telemetry' | 'cloud' | 'oncall-read'`, already
declared per-adapter in `libs/integrations/src/types.ts`), from which an `egressCapable` flag is
derived (`'chat'` or `'paging'` present) — the mechanism that lets "not applicable" (a
telemetry/cloud-only provider) read differently from "not configured" (an outbound-capable
provider nobody connected). The two legacy fields (`slackConfigured`, `pagerDutyConfigured`) and
the existing `realEgressEnabled` derivation are left byte-identical, so
`oncall-egress-mode.integration-spec.ts` passes unmodified and no `apps/web` change is required
(verified: zero references to this endpoint or `EgressStatus` anywhere in `apps/web/src`).

## Technical Context

**Language/Version**: TypeScript 5.x, Node.js (NestJS 10) — matches the rest of `apps/core-api`
**Primary Dependencies**: `@nestjs/common` (existing controller/guard stack), `@landfall/integrations` (`IntegrationRegistry`, `Capability`, `IntegrationDescriptor` — all pre-existing, no new package)
**Storage**: PostgreSQL via the existing `ConfigStore`/`PrismaConfigStore` (`integration_configs` table, feature 041) — read-only, no schema change, no migration
**Testing**: Jest (unit, for the pure derivation) + the existing Testcontainers integration suite (`apps/core-api/test/integration/oncall-egress-mode.integration-spec.ts`, extended)
**Target Platform**: Linux server — `apps/core-api` (existing deployable), no new service
**Project Type**: web-service (backend-only change; no `apps/web` consumer exists for this endpoint today — verified by grep, zero hits)
**Performance Goals**: No new goal beyond the existing endpoint's — this remains a single tenant-scoped Postgres read plus an in-memory registry iteration (11 adapters), no new I/O per SC-004/FR-007
**Constraints**: MUST NOT read the secrets backend (FR-006/FR-007); MUST NOT leak any credential value/fragment/reference (FR-005); MUST preserve the current response shape's two legacy fields (FR-009)
**Scale/Scope**: One service method (`IntegrationsService.getEgressStatus`), one exported interface (`EgressStatus`), zero new endpoints, zero new files beyond tests

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. No infrastructure introduced; this is a pure derivation over
  an already-adopted registry (`IntegrationRegistry`) and an already-adopted store (`ConfigStore`).
  No Complexity Tracking entry needed.
- **II. Security & Multi-Tenant Isolation First** — PASS. The endpoint is already behind
  `SessionAuthGuard` + `PoliciesGuard`/`RequirePermission('admin', ...)` (unchanged). Tenant
  scoping is unchanged (`this.tenantId(slug)` → `store.list(tenantId)`, the same tenant-bound read
  every other method in this service already performs). No credential is read or returned
  (FR-005/FR-006/FR-007) — this is a *tightening* relative to a feature that could have been
  tempted to call `configWithSecrets` for richer detail, and explicitly does not.
- **III. Built for Scale & Statelessness From Day One** — PASS. No new state; the response is
  computed fresh per request from the same per-tenant Postgres read the endpoint already performs.
  No caching introduced, none needed at this scale (11 adapters, one list() call).
- **IV. Event-Sourced Truth & Immutable Auditability** — N/A. Read-only surface; no state change,
  no new event type. (The existing `AuditInterceptor` already covers the sibling `PUT` route,
  unchanged by this feature.)
- **V. Human-in-the-Loop for State-Changing Actions** — N/A. This story only changes what a `GET`
  reports; it does not change who may arm egress or how (that is sibling stories #301/#302).
- **VI. Monorepo & Framework Discipline (NestJS)** — PASS. Change lives entirely inside the
  existing `apps/core-api` NestJS app and the existing `@landfall/integrations` library; no new
  service, no new module.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. This plan traces every FR/SC to a task in
  `tasks.md` (next phase); the existing integration spec is extended, not replaced.
- **Integration documentation gate** (constitution v1.1.0) — N/A. This story does not add or
  materially change an externally-facing integration; it changes what an *existing* admin-only
  status endpoint reports about already-registered integrations. No new provider, no new setup
  flow, no docs-site change required.

No violations. No Complexity Tracking entries needed.

## Project Structure

### Documentation (this feature)

```text
specs/090-egress-posture-report/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
│   └── egress-status.md
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
apps/core-api/src/integrations/
├── integrations.service.ts        # EgressStatus interface + getEgressStatus() — MODIFIED
└── integrations.service.spec.ts   # unit coverage for the new derivation — MODIFIED (create if absent)

apps/core-api/src/oncall/
└── oncall-egress.controller.ts    # GET/PUT /o/:slug/oncall/egress — UNCHANGED (return type widens, route untouched)

apps/core-api/test/integration/
└── oncall-egress-mode.integration-spec.ts  # extended with new provider-collection assertions — MODIFIED

libs/integrations/src/
├── registry.ts   # IntegrationRegistry.describe() — UNCHANGED, reused as-is
└── types.ts      # Capability, IntegrationDescriptor — UNCHANGED, reused as-is
```

**Structure Decision**: Single project (backend-only, NestJS monorepo mode — Option 1). The
change is confined to one existing service method in `apps/core-api/src/integrations/` plus its
test coverage; no new `apps/` or `libs/` package, no `apps/web` change (no consumer exists today).

## Complexity Tracking

*No entries — Constitution Check has no unjustified violations.*
