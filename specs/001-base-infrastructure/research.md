# Phase 0 Research & Technology Decisions — Base Platform Infrastructure

**Feature**: `001-base-infrastructure` · **Date**: 2026-07-21

This document records the technology decisions for the foundation. It is also the **FR-043 evidence**: for every capability outside Landfall's differentiated core, it names what was adopted, why, and the alternatives evaluated. CNCF projects are preferred for infra-shaped capabilities per `docs/strategy/PRODUCT_PLAN.md` §14.4.

Legend: **Core-build** = we build it (Landfall's differentiator). **Adopt** = proven OSS/CNCF/third-party, integrated not rebuilt.

---

## 1. Monorepo tooling & language — *Core-build substrate*

- **Decision**: pnpm workspaces + **Nx**; TypeScript 5 on Node.js 22 LTS; **NestJS 11** for services, **React 18 + Vite** for the SPA.
- **Rationale**: §14.1 mandates a monorepo of NestJS services. NestJS monorepo mode covers Nest apps/libs but not a React SPA, a future CLI, or code generators. Nx adds multi-target builds, affected-graph caching (fast CI), and **generators** that directly implement FR-002 (scaffold a new service that inherits foundations). Node 22 LTS + NestJS 11 are current and supported.
- **Alternatives considered**: NestJS built-in monorepo mode (outgrown immediately — no SPA/generator support); Turborepo + pnpm (lighter, but weaker code-generation and Nest/React generators); Lerna (legacy). §14.1 explicitly permits a workspace manager when the built-in tooling is outgrown.

## 2. Identity, SSO & magic link — *Adopt (Keycloak)*

- **Decision**: **Keycloak 26+** as the identity platform — user store, passwordless **magic-link** email authentication (authenticator/authentication flow), and **enterprise OIDC brokering** (per-organization identity providers). Landfall services act as OIDC **relying parties** to Keycloak via Passport + `openid-client`.
- **Multi-tenancy model**: **single realm** with Keycloak **Organizations** (GA in Keycloak 26) representing customer orgs, enabling **per-organization IdP brokering** (each org federates its own Okta/Entra/etc.). This scales to many self-service tenants, unlike realm-per-tenant (heavy, poor for self-service). Landfall keeps its own `Tenant`/`Organization` records as the authoritative tenancy boundary and links users by Keycloak subject (`sub`).
- **Rationale**: §14.4 names Keycloak/Ory for identity; identity is explicitly buy-not-build. Keycloak is CNCF (incubating), the most proven OSS IdP, supports magic-link and per-org SSO brokering natively in v26, and offloads all credential handling.
- **Alternatives considered**: **Zitadel** (excellent native multi-org + passwordless; not CNCF; smaller ecosystem) — strong runner-up; **Ory** (Kratos+Hydra+Oathkeeper: very scalable/composable but more assembly, and org modeling is DIY); **Auth0/Okta** (SaaS, recurring cost, less control, still viable if self-hosting is undesirable); **build in-app** (rejected — federation + passwordless + session security is exactly what §14.4 says not to build).
- **Open risk**: **SCIM inbound is not native to Keycloak** — see §4.

## 3. Fine-grained authorization — *Adopt (OpenFGA) + Nest Guards*

- **Decision**: Two-layer authorization.
  - **Coarse RBAC** via roles (owner, admin, billing-admin, responder, …) carried in the Keycloak-issued token and checked by a NestJS **`RolesGuard`**.
  - **Fine-grained, resource-scoped** permissions via **OpenFGA** (relationship-based, Google-Zanzibar model) checked by a NestJS **`PoliciesGuard`** — e.g. "user X may `approve_remediation` on incident Y in tenant T".
- **Rationale**: The spec's resource-scoped permission requirement (FR-022, e.g. "approve a remediation in *this* incident") is a relationship-authz problem. OpenFGA is CNCF (sandbox), purpose-built for it, and horizontally scalable. Nest Guards are the framework-native enforcement point (§14.3). Default-deny everywhere (FR-023).
- **Alternatives considered**: **Ory Keto** (also Zanzibar; viable, chosen against to avoid coupling to full Ory stack); **Casbin** (policy engine; less suited to per-object relationship graphs at scale); **OPA/Rego** (great for policy, awkward for relationship data); **roles-only** (rejected — cannot express per-incident scoping).

## 4. SCIM provisioning (inbound) — *Adopt-with-thin-adapter*

- **Decision**: Expose **SCIM 2.0** `/Users` and `/Groups` endpoints so a customer IdP can provision into Landfall. Prefer a **maintained Keycloak SCIM extension**; if it does not meet needs, implement a thin **SCIM adapter service/module** using an existing SCIM server library that writes through to Keycloak (users) and Landfall (memberships/roles). Group→role mapping is configurable per org.
- **Rationale**: SCIM is a standard, not a differentiator (FR-043 → adopt). Keycloak has no first-class inbound SCIM server, so a maintained extension or a thin library-backed adapter is the least-build option. Provisioning maps to the same `Membership`/`Role` model used by invites.
- **Alternatives considered**: fully hand-rolled SCIM (rejected — protocol surface is large; use a library); a commercial SCIM gateway (overkill for now). **Flagged risk**: confirm the chosen extension/library's maintenance status during US6; keep the adapter thin so it can be swapped.

## 5. Billing & payments — *Adopt (Stripe)*

- **Decision**: **Stripe** (Billing + Checkout + Customer Portal) for subscriptions, payment methods, invoicing, trials, and dunning. Landfall stores **no raw card data** (SC-007); Stripe hosts payment collection. A Landfall **`billing` service** holds Stripe customer/subscription references and reacts to Stripe **webhooks** to keep entitlements in sync.
- **Plan/entitlement model (Landfall-owned)**: a small **entitlements** library maps the active plan → **seat limit + feature flags** (Q4 clarification). The **free starter tier + time-limited trial** (Q3) is modeled as: org starts on `starter` (free, in Stripe as a $0 product) with a Stripe **trial** on a higher tier; on trial end (Stripe webhook) it **reverts to `starter`** unless a paid subscription exists (FR-019). Trial expiry and dunning timers are handled by **Stripe** (no custom durable-workflow engine needed yet — see §9).
- **Rationale**: §14.4 permits a proven third-party provider for billing; Stripe is the standard, minimizes PCI scope, and natively supports trials/dunning/portal — avoiding a large build.
- **Alternatives considered**: **Lago** (open-source billing, self-hosted; strong if avoiding Stripe lock-in, but adds ops + still needs a payment processor) — documented as the OSS fallback; **Kill Bill** (mature OSS but heavy); **build** (rejected — payments/PCI is explicitly not core).

## 6. State: event store & read models — *Core-build on PostgreSQL*

- **Decision**: **PostgreSQL 16** as the system of record. The **incident event backbone** is an **append-only event table** (per-tenant, per-incident stream with a monotonic sequence and **optimistic concurrency**), with **projections** to read-model tables built via **`@nestjs/cqrs`** and driven off the event stream / NATS. Access via **Prisma** (type-safe, migrations); the append-only event store and concurrency use focused raw SQL. **pgvector** is provisioned (unused now) for future similar-incident search.
- **Tenant isolation**: **shared database, shared schema, `tenant_id` column + Postgres Row-Level Security**; the tenant id is set as a session GUC (`SET LOCAL app.tenant_id`) per request transaction from the authenticated `TenantContext`. This scales to many small self-service tenants and gives defense-in-depth (leakage-proof even on a query bug) — directly serving SC-005.
- **Rationale**: §6/§14 specify Postgres and event-sourcing as the source of truth. Postgres append-only + RLS is proven, operationally simple, and avoids a separate event-store product. `@nestjs/cqrs` is the framework-native fit for command/event/projection.
- **Alternatives considered**: **EventStoreDB** (purpose-built, but another datastore to run and §6 says Postgres); **Kafka as the log** (great at scale, heavier ops than needed for the foundation; NATS JetStream covers async needs — §7); **schema-per-tenant / db-per-tenant** (rejected — does not scale to many self-service orgs, painful migrations); ORMs **TypeORM/Drizzle** (viable; Prisma chosen for type-safety + migration DX, with the noted RLS-via-GUC pattern).

## 7. Async messaging & event distribution — *Adopt (NATS JetStream)*

- **Decision**: **NATS JetStream** as the async bus: distributes committed domain events to projection builders and to the realtime layer, and buffers bursty/async work (e.g. alert storms in future features). Delivered from Postgres via a **transactional outbox** to guarantee at-least-once publication without dual-write races.
- **Rationale**: §14.4 names NATS first; it is CNCF, lightweight, and its JetStream persistence covers durable streams without Kafka's operational weight. Fits "buffer under load rather than synchronous fan-out" (FR-042).
- **Alternatives considered**: **Kafka/Redpanda** (superior for very high throughput/retention; heavier ops — adopt later if throughput demands); **RabbitMQ** (solid, but NATS is lighter and CNCF-aligned); **Redis Streams** (already have Redis, but weaker delivery guarantees than JetStream for the event backbone).

## 8. Realtime (multi-node) — *Core-build on Socket.IO + Redis*

- **Decision**: **WebSocket** via a NestJS **Socket.IO gateway** with the **Redis adapter** for cross-instance fan-out (FR-034); clients subscribe to an incident channel and receive projected event updates; reconnect triggers a state resync (FR-035). Backend events arrive via NATS; the Redis adapter handles WS delivery across replicas.
- **Rationale**: Socket.IO + Redis adapter is the proven, framework-native multi-node WebSocket pattern and meets the <2 s cross-instance budget (SC-012) while keeping services stateless (session/pub-sub state in Redis).
- **Alternatives considered**: raw `ws` + custom fan-out (more build); **SSE** (one-way; the room needs bidirectional later); a hosted realtime SaaS (unnecessary dependency given Redis is already present); NATS-direct-to-browser (weaker browser/reconnect ergonomics than Socket.IO).

## 9. Scheduling / durable workflows — *Defer; minimal now*

- **Decision**: **Do not adopt Temporal for the foundation.** Billing timers (trial end, dunning) are handled by **Stripe**. Any other periodic jobs use a lightweight scheduler (`@nestjs/schedule`) plus a durable queue (**BullMQ on Redis**) if needed.
- **Rationale**: Avoid over-building. §14.4 lists Temporal for *long-running remediation/incident workflows* — a **later feature** concern, not base infra. Introduce Temporal when durable multi-step remediation arrives.
- **Alternatives considered**: adopting Temporal now (rejected — no base-infra workflow justifies its operational cost yet).

## 10. Secrets management — *Adopt (External Secrets + secret manager)*

- **Decision**: No secrets in source or plaintext config (FR-041). In-cluster, use the **External Secrets Operator** (CNCF) to sync from a cloud secret manager (e.g. AWS Secrets Manager / GCP Secret Manager) into K8s secrets; **HashiCorp Vault** is a supported backend if self-managed. Local dev uses `.env` files git-ignored + a documented example.
- **Rationale**: §14.4 names Vault/external-secrets; least-privilege, rotation-friendly, and standard on Kubernetes.
- **Alternatives considered**: Vault-only (heavier to operate); raw K8s Secrets (not encrypted-at-rest by default, no rotation) — rejected as the sole mechanism.

## 11. Runtime, packaging & delivery — *Adopt (Kubernetes + Helm + Argo CD)*

- **Decision**: Containerized services (multi-stage Dockerfiles) on **Kubernetes**; **Helm** charts per service (replicas, liveness/readiness probes from `@nestjs/terminus`, HPA); **Argo CD** for GitOps delivery. Local dev via **Docker Compose** running parity dependencies (Postgres, Valkey, NATS, Keycloak, OpenFGA, MailHog for magic-link email, stripe-mock).
- **Rationale**: §14.4 (Kubernetes/Argo, all CNCF); horizontal scale + resilience baseline (FR-039/040, SC-013). Compose gives fast, faithful local startup (SC-001).
- **Alternatives considered**: plain Docker Compose in prod (no self-healing/scaling); serverless (poor fit for stateful WebSocket + long-lived connections); Nomad (smaller ecosystem than K8s).

## 12. Self-observability — *Adopt (OpenTelemetry + Prometheus/Grafana/Tempo)*

- **Decision**: **OpenTelemetry** SDK in every NestJS service (traces + metrics), exported via the **OTel Collector** to **Prometheus** (metrics) + **Grafana** (dashboards) + **Tempo/Jaeger** (traces). Structured JSON logging with trace-correlation. Health via `@nestjs/terminus` (FR-038, FR-004).
- **Rationale**: §14.4 (OpenTelemetry, Prometheus — all CNCF). This is Landfall observing **its own** stack, distinct from customer telemetry future features ingest.
- **Alternatives considered**: vendor APM (Datadog/New Relic) — recurring cost and against the "observe our own stack with OSS" intent; ad-hoc logging only (insufficient for FR-038).

## 13. Cache / ephemeral state — *Adopt (Redis / Valkey)*

- **Decision**: **Redis** (or **Valkey**, the Linux Foundation OSS fork) for the WebSocket pub/sub adapter, session/short-lived caches, rate-limit counters (`@nestjs/throttler`), and a BullMQ queue if needed.
- **Rationale**: §6 specifies Redis; keeps services stateless (FR-039). Valkey noted to avoid licensing concerns.
- **Alternatives considered**: in-memory per-instance state (breaks multi-node correctness); Memcached (no pub/sub / streams).

## 14. API style & contracts — *Core-build*

- **Decision**: **REST** (OpenAPI via `@nestjs/swagger`) for external/client APIs; **WebSocket** for realtime; **NATS** for internal service-to-service events. **SCIM 2.0** for inbound provisioning. Validation with `class-validator`/`zod`. No GraphQL for now (add later only if a client need justifies it).
- **Rationale**: REST + OpenAPI gives a generated typed client for the SPA and clear contracts for `/speckit-tasks`; matches the resource-shaped domain.
- **Alternatives considered**: GraphQL (unneeded complexity now); gRPC for internal (NATS chosen for event/async fit, gRPC can be added for sync internal RPC later).

---

## Cross-cutting notes / residual risks

- **SCIM-on-Keycloak** is the main integration unknown (see §4) — validated in US6; kept behind a thin adapter so the backing choice can change without ripping out callers.
- **Concrete plan tiers/prices/seat counts/trial length and the exact concurrency scale number** remain product/planning values (spec Assumptions); the *mechanisms* here are agnostic to them.
- **Prisma + RLS** requires setting the tenant GUC per transaction; the `persistence` lib centralizes this so feature code cannot forget it (defense-in-depth for SC-005).
- All NEEDS CLARIFICATION items from Technical Context are resolved above; none remain open.
