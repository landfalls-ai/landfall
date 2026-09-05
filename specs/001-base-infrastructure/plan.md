# Implementation Plan: Base Platform Infrastructure

**Branch**: `001-base-infrastructure` | **Date**: 2026-07-21 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/001-base-infrastructure/spec.md`

## Summary

Stand up the foundational **Landfall** platform: a single **pnpm + Nx monorepo** of **NestJS (TypeScript)** services plus a **React** frontend, delivering the cross-cutting foundations every future feature needs — self-service customer **onboarding** (passwordless magic link) with **per-organization tenancy** (path-based workspace URLs), enterprise **OIDC** SSO and **SCIM** provisioning, **RBAC + fine-grained** authorization, **subscription billing** (free starter tier + trial, seats + feature flags), the **event-sourced incident backbone**, **multi-node realtime**, an **immutable audit log**, self-**observability**, and a **horizontally scalable** container baseline.

The approach honors §14 of `docs/strategy/PRODUCT_PLAN.md`: **build only Landfall's core; adopt proven OSS/CNCF or a proven provider for everything else.** Concretely, identity/SSO/magic-link is delegated to **Keycloak** (with per-org SSO brokering), fine-grained authz to **OpenFGA**, billing/payments to **Stripe**, messaging to **NATS JetStream**, state to **PostgreSQL** (event store + read models, tenant-isolated via Row-Level Security) and **Redis/Valkey**, secrets to **External Secrets + a secret manager**, orchestration to **Kubernetes** (Helm + Argo CD), and self-observability to **OpenTelemetry + Prometheus/Grafana/Tempo**. What we *build* is the thin, well-tested Landfall layer that composes these: tenant context, onboarding/org lifecycle, entitlement enforcement, the event store + projections, the realtime gateway, the audit interceptor, and the service scaffolding that lets future features inherit all of it.

## Technical Context

**Language/Version**: TypeScript 5.x on Node.js 22 LTS
**Primary Dependencies**: NestJS 11 (services), React 18 + Vite (frontend), Nx (monorepo/build), Prisma (Postgres access + migrations), `@nestjs/cqrs` (event-sourced projections), NATS JetStream client, Socket.IO + Redis adapter (realtime), Passport OIDC + `openid-client` (enterprise SSO as RP), OpenFGA SDK (authz), Stripe SDK (billing), OpenTelemetry SDK, `class-validator`/`zod` (validation), `@nestjs/terminus` (health), `@nestjs/throttler` (rate limiting), `@nestjs/swagger` (OpenAPI)
**Storage**: PostgreSQL 16 (event store + read-model projections + audit log; tenant isolation via Row-Level Security; `pgvector` provisioned for future similarity search); Redis/Valkey (sessions cache, WebSocket pub/sub fan-out, ephemeral state)
**External platform dependencies (adopted, not built)**: Keycloak 26+ (authentication, passwordless magic link, enterprise OIDC brokering, SCIM inbound via extension/adapter), OpenFGA (relationship-based fine-grained authorization), Stripe (subscriptions/payments/customer portal), NATS JetStream (async bus + event distribution)
**Testing**: Jest (unit), Nest e2e + Supertest (service/contract), Testcontainers (Postgres/Redis/NATS/Keycloak/OpenFGA integration), Playwright (frontend e2e)
**Target Platform**: Linux containers on Kubernetes (prod); Docker Compose for local dev (parity dependencies)
**Project Type**: Web application — multi-service backend (NestJS) + SPA frontend (React) in one monorepo
**Performance Goals** (planning targets; refine with load tests): API p95 < 300 ms under nominal load; realtime state propagation < 2 s cross-instance (SC-012); magic-link/onboarding round-trip well within SC-004's 5-minute budget
**Constraints**: Stateless services (horizontal scale, SC-013); default-deny authorization on 100% of protected actions (SC-009); no raw payment-card data stored (SC-007); immutable/tamper-evident audit (SC-015); strict per-tenant isolation, zero cross-tenant leakage (SC-005)
**Scale/Scope** (initial baseline target): ≥ 10,000 concurrent connected participants across incidents and ≥ 500 concurrent active incidents without breaching the realtime latency budget; many small self-service tenants (shared-DB, shared-schema, RLS-isolated)

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

**No ratified constitution exists** — `.specify/memory/constitution.md` is the unpopulated template. **Recommendation:** run `/speckit-constitution` to ratify the principles below. In its absence, `docs/strategy/PRODUCT_PLAN.md §14` binding decisions are used as the de-facto gates:

| Gate (from §14) | Status | How this plan complies |
|---|---|---|
| **Monorepo + NestJS** | ✅ PASS | Single pnpm+Nx monorepo; every service is a NestJS app under `apps/`, shared code in `libs/`; Nx generator provides the "scaffold a new service with foundations inherited" path (FR-002). |
| **Built for scale from day one** | ✅ PASS | Stateless services; durable state externalized (Postgres/Redis/NATS); event-sourced core; async bus buffers bursts; multi-node realtime via Redis adapter; K8s horizontal scaling. |
| **Security first-class** | ✅ PASS | Keycloak (OIDC + magic link) + OpenFGA (fine-grained) + Nest Guards (default-deny); tenant isolation via RLS; audit-by-default interceptor; secrets in a secret manager; no card data stored. |
| **Buy/adopt over build; CNCF-first** | ✅ PASS | Identity, authz, billing, messaging, secrets, orchestration, observability all delegated to proven OSS/CNCF or a proven provider; §Phase 0 records what was evaluated and why (satisfies FR-043). CNCF: Kubernetes, OpenTelemetry, Prometheus, Argo CD, NATS, OpenFGA, Keycloak, External Secrets. |

**Post-Phase-1 re-check:** see [§ Post-Design Constitution Re-Check](#post-design-constitution-re-check) below — still PASS, no new violations.

## Project Structure

### Documentation (this feature)

```text
specs/001-base-infrastructure/
├── plan.md              # This file
├── research.md          # Phase 0 output — technology decisions (FR-043 evidence)
├── data-model.md        # Phase 1 output — entities, storage, RLS, event store
├── quickstart.md        # Phase 1 output — run locally, onboard, add a service, test
├── contracts/           # Phase 1 output — REST (OpenAPI), SCIM, realtime WS, events
│   ├── openapi.yaml
│   ├── scim.md
│   ├── realtime-ws.md
│   └── events.md
├── checklists/
│   └── requirements.md  # from /speckit-specify + /speckit-clarify
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created here)
```

### Source Code (repository root)

```text
apps/
├── gateway/          # NestJS edge/BFF: path-based tenant resolution (/o/:slug → tenant),
│                     #   auth verification (Keycloak JWT/OIDC), rate limiting, API composition
├── core-api/         # NestJS: organizations, memberships, invitations, tenant lifecycle,
│                     #   incident event store + projections, realtime WS gateway, audit query
├── billing/          # NestJS: Stripe integration, plans/entitlements, subscription webhooks,
│                     #   trial/dunning lifecycle → entitlement sync (isolated PCI boundary)
└── web/              # React + Vite SPA: onboarding (magic link), org/workspace shell,
                      #   invitations, billing/plan UI, admin (identity/SSO/SCIM config)

libs/
├── contracts/        # Shared DTOs, zod/class-validator schemas, generated OpenAPI types, event types
├── auth/             # TenantContext, JWT/OIDC verify, RolesGuard, PoliciesGuard (→ OpenFGA),
│                     #   @CurrentUser/@RequirePermission decorators, session handling
├── events/           # Event base classes, NATS JetStream client, transactional outbox,
│                     #   projection framework (@nestjs/cqrs), optimistic-concurrency helpers
├── persistence/      # Prisma client, RLS/tenant-GUC helpers, append-only event-store repo, migrations
├── entitlements/     # Plan model + entitlement resolution/enforcement (seats + feature flags)
├── config/           # @nestjs/config schema + env validation
├── observability/    # OpenTelemetry bootstrap, structured logging, audit interceptor, health (terminus)
└── testing/          # Testcontainers fixtures, factories, auth test helpers

tools/
└── generators/       # Nx generator: `nx g @landfall/service <name>` → new NestJS service wired with
                      #   config/health/logging/auth/tenant-context/observability (implements FR-002)

deploy/
├── docker/           # Dockerfiles (per service) + docker-compose.yml (local deps: postgres, valkey,
│                     #   nats, keycloak, openfga, mailhog, stripe-mock)
├── helm/             # Helm chart(s) per service (replicas, probes, HPA)
└── argocd/           # Argo CD Application manifests (GitOps delivery)

.github/workflows/    # CI: install → lint → typecheck → unit → integration (Testcontainers) → build images → gate merge
nx.json · pnpm-workspace.yaml · package.json · tsconfig.base.json
```

**Structure Decision**: Web-application, multi-service monorepo. Chosen because the spec spans distinct deployable concerns (edge/tenant routing, core domain + realtime, an isolated billing/PCI boundary, and a SPA) that must scale independently, while sharing one contract/auth/persistence/observability substrate. Nx (over NestJS built-in monorepo mode) is selected because the workspace includes a React app, a future CLI, and code generators — beyond what NestJS monorepo mode targets — and Nx's generators directly implement FR-002's "generate a new service that inherits the foundations." Service count is kept deliberately small (3 backend services + web) to avoid premature microservice sprawl (honoring "don't build what isn't core"); further splits happen when a future feature justifies them, using the same generator.

## Complexity Tracking

No Constitution gate violations to justify. One deviation from a §14 *default* is recorded here for transparency:

| Deviation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|--------------------------------------|
| Nx workspace instead of NestJS built-in monorepo mode (§14.1 default) | Workspace must hold a React SPA, a future `warroom` CLI, and custom service generators; Nx gives multi-target builds, affected-graph caching, and generators that implement FR-002 | NestJS monorepo mode targets Nest apps/libs only; it does not manage a React frontend or provide the scaffolding generator, so it would be outgrown immediately — §14.1 explicitly permits a workspace manager "if we outgrow the built-in tooling." |

## Post-Design Constitution Re-Check

After Phase 1 design (data-model, contracts): **PASS, no new violations.** Tenant isolation is enforced at the data layer (Postgres RLS + tenant GUC) and the edge (gateway tenant resolution), authorization is default-deny at every boundary (Guards + OpenFGA), the audit interceptor covers all state-changing/security-relevant actions including billing, and no capability outside Landfall's core is being hand-built. The billing service holds no raw card data (Stripe-hosted). All adopted components have a recorded rationale in `research.md` (FR-043 satisfied).

## Phase 2 note

`/speckit-tasks` will decompose this into dependency-ordered tasks. Suggested slicing follows the spec's user-story priorities: US1 (monorepo + service skeleton + CI + generator + local compose) → US2/US3 (onboarding, tenancy, invites) → US4 (enterprise SSO + RBAC/OpenFGA) → US5 (billing) → US6 (SCIM) → US7 (event backbone) → US8 (realtime) → US9 (audit/observability) → US10 (scale/resilience hardening). US7 (event backbone) is a dependency for US8 and should be built alongside the US2 domain work even though its user-facing priority is P2.
