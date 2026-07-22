# Tasks: Base Platform Infrastructure

**Input**: Design documents from `/specs/001-base-infrastructure/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/ (all present)

**Tests**: INCLUDED — required by Constitution Principle VII and by spec Success Criteria that mandate verification (SC-005, SC-007, SC-008, SC-010, SC-013, SC-015).

**Organization**: Tasks are grouped by user story (US1–US10 from spec.md, in priority order) so each story is an independently testable increment.

**Tech stack** (from plan.md): pnpm + Nx monorepo · NestJS 11 (TypeScript, Node 22) · React + Vite · PostgreSQL 16 (+ RLS, pgvector) · Redis/Valkey · NATS JetStream · Keycloak 26 · OpenFGA · Stripe · OpenTelemetry · Kubernetes/Helm/Argo CD. Local deps via Docker Compose.

**Paths** (from plan.md structure): `apps/{gateway,core-api,billing,web}`, `libs/{contracts,auth,events,persistence,entitlements,config,observability,testing}`, `tools/generators`, `deploy/{docker,helm,argocd}`, `.github/workflows`.

---

## Phase 1: Setup (Shared Monorepo)

**Purpose**: Initialize the monorepo, tooling, local dependencies, and CI skeleton.

- [X] T001 Initialize pnpm + Nx workspace at repo root (`package.json`, `pnpm-workspace.yaml`, `nx.json`, `tsconfig.base.json`)
- [X] T002 [P] Configure ESLint + Prettier + TypeScript strict mode and Nx lint targets in repo root config files
- [X] T003 [P] Create empty NestJS apps `apps/gateway`, `apps/core-api`, `apps/billing` and React+Vite app `apps/web` via Nx generators
- [X] T004 [P] Create empty libs `libs/{contracts,auth,events,persistence,entitlements,config,observability,testing}` with path aliases in `tsconfig.base.json`
- [X] T005 [P] Author `deploy/docker/docker-compose.yml` with local dependencies: postgres(+pgvector), valkey, nats(JetStream), keycloak, openfga, mailhog, stripe-mock
- [X] T006 [P] Add `.env.example`, `.gitignore` entries for secrets, and `pnpm dev:up`/`dev:down` scripts wrapping compose in root `package.json`
- [X] T007 [P] Create CI pipeline `.github/workflows/ci.yml` running install → lint → typecheck → unit → integration → build; gate merges on success (FR-005)
- [X] T008 [P] Add multi-stage `Dockerfile` per backend service under `deploy/docker/` producing container artifacts (FR-006)

**Checkpoint**: `pnpm install` + `pnpm dev:up` succeed; empty apps build.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared libraries, base data model, and platform bootstrap that ALL user stories depend on.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

### Config, persistence & observability libs

- [X] T009 [P] Implement typed config loader + env schema validation in `libs/config/src` (`@nestjs/config`)
- [X] T010 [P] Implement observability bootstrap (OpenTelemetry traces/metrics, structured JSON logging, trace correlation) in `libs/observability/src` — logging + OTel bootstrap done; full export pipeline is T083
- [X] T011 [P] Implement Terminus health module exposing `/health/live` and `/health/ready` in `libs/observability/src/health` (FR-004)
- [X] T012 Set up Prisma in `libs/persistence` with `schema.prisma`, migration tooling, and connection module
- [X] T013 Implement RLS tenant-GUC helper (sets `SET LOCAL app.tenant_id` per transaction) + Prisma extension in `libs/persistence/src/tenant` (FR-021, FR-026, SC-005)

### Base data model & migrations (from data-model.md)

- [X] T014 Create migration for `Organization`(=Tenant), `User`, `Membership`, `Role`, `Session` tables with `tenant_id` + RLS policies in `libs/persistence/prisma/migrations` — SQL authored (RLS + append-only triggers); not yet applied to a live DB
- [X] T015 Seed default system roles (`owner`, `admin`, `billing_admin`, `responder`, `viewer`) in `libs/persistence/src/seed` (FR-020)
- [X] T016 [P] Define shared DTOs/zod schemas and event type unions in `libs/contracts/src` (mirrors contracts/openapi.yaml + events.md)

### Auth, tenant context & messaging

- [X] T017 Implement JWT/OIDC verification against Keycloak + `TenantContext` request scope resolving tenant from `/o/:slug` in `libs/auth/src` (FR-021)
- [X] T018 Implement coarse `RolesGuard` + `@RequireRole`/`@CurrentUser` decorators (default-deny) in `libs/auth/src` (FR-022, FR-023)
- [X] T019 Implement events lib: event base classes, NATS JetStream client, transactional outbox relay, `@nestjs/cqrs` projection framework in `libs/events/src` (FR-036, FR-042)
- [X] T020 Implement `AuditLogEntry` table migration + audit Interceptor that appends an entry for every state-changing/security-relevant action in `libs/observability/src/audit` (FR-030, audit-by-default) — persistence wired; hash-chain tamper-evidence is T081

### Platform bootstrap & gateway skeleton

- [ ] T021 [P] Author Keycloak bootstrap (single realm + Organizations enabled, magic-link authentication flow, OIDC clients) in `deploy/docker/keycloak/` (research §2)
- [ ] T022 [P] Author OpenFGA store + authorization model (relations: `member`, `admin`, `approver` on `organization`/`incident`) in `deploy/docker/openfga/` (research §3)
- [X] T023 Implement gateway skeleton: path-based `/o/:slug` tenant resolution, auth verification, `@nestjs/throttler` rate limiting, request→TenantContext wiring in `apps/gateway/src` (FR-010)
- [X] T024 [P] Wire all foundational libs (config, health, logging, auth, audit) into `apps/core-api` bootstrap in `apps/core-api/src/main.ts`
- [X] T025 [P] Set up Testcontainers fixtures (postgres, valkey, nats, keycloak, openfga) and auth/test factories in `libs/testing/src` — postgres/valkey/nats fixtures + data factories done; keycloak/openfga fixtures deferred to when SSO/authz integration tests need them

**Checkpoint**: Foundation ready — a service boots, resolves tenant, verifies auth, enforces RLS, emits health/telemetry/audit. User stories can begin.

---

## Phase 3: User Story 1 — Developer scaffolds & runs a service (Priority: P1) 🎯 MVP

**Goal**: A developer can generate a new service that inherits all foundations, run the platform locally, and have CI gate changes.

**Independent Test**: Clone → `pnpm dev:up` + `pnpm nx run-many -t serve` → reference service health green; `pnpm nx g @landfall/service X` produces a running service inheriting config/health/auth/observability; PR triggers CI gate.

### Tests for User Story 1

- [ ] T026 [P] [US1] Contract test: generated service exposes `/health/live` + `/health/ready` in `libs/testing/test/health.contract.spec.ts` (FR-004)
- [ ] T027 [P] [US1] Integration test: generated service inherits config, auth guard, tenant context, audit interceptor in `tools/generators/test/service-generator.spec.ts` (FR-002)

### Implementation for User Story 1

- [X] T028 [US1] Implement Nx generator `@landfall/service` in `tools/generators/service` that scaffolds a NestJS app pre-wired with config/health/logging/auth/tenant-context/observability (FR-002) — implemented as `tools/workspace-plugin` (`nx g @landfall/workspace-plugin:service <name>`); verified by generating + typechecking a throwaway service
- [X] T029 [US1] Add reference endpoint + startup wiring proving foundations in `apps/core-api/src` (bootable reference service) — verified: service boots, `/`, `/health/live`, `/health/ready` all respond
- [X] T030 [US1] Document local bootstrap + run + generate-service flow in `README.md` and verify against `quickstart.md` §1/§4 (SC-001, SC-002)
- [X] T031 [US1] Finalize CI gate (lint/typecheck/unit/integration/build) enforcement in `.github/workflows/ci.yml` (FR-005, SC-003) — lint/typecheck/test/build gate enforced and green across PRs #1–#4; integration (Testcontainers) job joins when story integration tests land

**Checkpoint**: MVP foundation is runnable and extensible; CI gates merges.

---

## Phase 4: User Story 2 — New customer onboards & creates organization (Priority: P1)

**Goal**: Self-service magic-link sign-up → create org → dedicated tenant + unique path URL → owner → default plan.

**Independent Test**: From clean state, magic-link verify, create org, confirm tenant provisioned, `/o/{slug}` resolves, caller is owner on free starter tier, data isolated.

### Tests for User Story 2

- [ ] T032 [P] [US2] Contract test for `/onboarding/magic-link`, `/onboarding/verify`, `/onboarding/organizations` in `apps/core-api/test/onboarding.contract.spec.ts`
- [X] T033 [P] [US2] Integration test: onboard → org created → tenant isolation (org A cannot see org B) in `apps/core-api/test/onboarding.e2e-spec.ts` (SC-004, SC-005)

### Implementation for User Story 2

- [X] T034 [US2] Implement magic-link request/verify flow via Keycloak (single-use, time-limited, replay-resistant) in `apps/core-api/src/onboarding` (FR-011)
- [X] T035 [US2] Implement organization creation: provision tenant, generate unique slug, create `owner` Membership, emit `org.created` audit + event in `apps/core-api/src/organizations` (FR-007, FR-008, FR-009)
- [X] T036 [US2] Implement default subscription provisioning (starter tier + trial) hook on org creation in `apps/core-api/src/organizations` (FR-008, FR-015 — depends on US5 entitlements lib; stub plan record if US5 not yet done)
- [X] T037 [US2] Implement `/o/{slug}` workspace resolution + `GET /o/{slug}/organization` in `apps/core-api/src/organizations` (FR-010)
- [X] T038 [P] [US2] Build web onboarding UI (email entry, magic-link landing, create-org form, workspace shell) in `apps/web/src/onboarding`

**Checkpoint**: A new customer can self-onboard to an isolated org workspace.

---

## Phase 5: User Story 3 — Invite teammates (Priority: P1)

**Goal**: Org admin invites teammates by email; invitees accept (magic link) and join only that tenant with a role; invitations expire/revocable; blocked over seat limit.

**Independent Test**: Invite → accept → active member in correct tenant with role; revoke/expire → cannot accept; over-seat invite blocked.

### Tests for User Story 3

- [ ] T039 [P] [US3] Contract test for invitation endpoints (`/o/{slug}/invitations`, `/invitations/accept`) in `apps/core-api/test/invitations.contract.spec.ts`
- [X] T040 [P] [US3] Integration test: invite→accept→membership; revoke/expire denial; cross-tenant placement blocked in `apps/core-api/test/invitations.e2e-spec.ts` (SC-006)

### Implementation for User Story 3

- [X] T041 [US3] Create `Invitation` table migration + repository in `libs/persistence` (FR-012)
- [X] T042 [US3] Implement invite create/list/revoke (authorized inviter only, expiry, hashed single-use token) in `apps/core-api/src/invitations` (FR-012)
- [X] T043 [US3] Implement accept flow (magic-link verify if no account; place only in inviting tenant; multi-org membership) in `apps/core-api/src/invitations` (FR-013)
- [X] T044 [US3] Enforce seat-limit check on invite/accept with upgrade-path error in `apps/core-api/src/invitations` (FR-017 — uses entitlements lib from US5)
- [X] T045 [P] [US3] Build web invitations UI (send, list, revoke, accept landing) in `apps/web/src/members`

**Checkpoint**: Teams can be built self-service via invitations.

---

## Phase 6: User Story 4 — Enterprise SSO + fine-grained authorization (Priority: P1)

**Goal**: Per-org OIDC SSO brokering; every protected action checked against roles + resource-scoped permissions (OpenFGA), default-deny.

**Independent Test**: Configure a test IdP for an org → SSO login scoped to tenant; action without permission denied; with permission allowed; resource-scoped check considers the specific resource.

### Tests for User Story 4

- [ ] T046 [P] [US4] Integration test: OIDC SSO login scoped to tenant; per-org IdP isolation in `apps/core-api/test/sso.e2e-spec.ts` (FR-021)
- [X] T047 [P] [US4] Integration test: `PoliciesGuard` allows/denies by role + resource-scoped OpenFGA relation; default-deny in `libs/auth/test/policies.spec.ts` (FR-022, FR-023, SC-009)

### Implementation for User Story 4

- [X] T048 [US4] Implement per-organization enterprise OIDC brokering config (enable/configure IdP) via Keycloak Organizations in `apps/core-api/src/identity` (FR-014, FR-021)
- [X] T049 [US4] Implement OpenFGA client + `PoliciesGuard` + `@RequirePermission(resource, relation)` decorator in `libs/auth/src` (FR-022)
- [X] T050 [US4] Write authorization tuples on org/membership/incident lifecycle (e.g. `incident:*#approver@user:*`) in `apps/core-api/src` domain handlers (FR-022)
- [X] T051 [P] [US4] Build web admin UI for SSO configuration (per-org IdP) in `apps/web/src/admin/identity`

**Checkpoint**: Enterprise SSO works and all actions are authorization-gated.

---

## Phase 7: User Story 5 — Subscription plan & billing (Priority: P2)

**Goal**: Default free starter + trial; billing-admin can up/downgrade; entitlements (seats + feature flags) enforced; Stripe payments (no card data stored); trial-expiry/dunning lifecycle.

**Independent Test**: Org on starter+trial without payment; upgrade → entitlements change; over-limit blocked; failed payment → grace; no raw card data stored.

### Tests for User Story 5

- [X] T052 [P] [US5] Contract test for billing endpoints (plans, subscription, portal-session, webhook) in `apps/billing/test/billing.contract.spec.ts`
- [X] T053 [P] [US5] Integration test: upgrade/downgrade entitlement sync; seat + feature-flag enforcement; trial→starter revert; no card data stored in `apps/billing/test/billing.e2e-spec.ts` (SC-007)

### Implementation for User Story 5

- [X] T054 [US5] Create `Plan` + `Subscription` migrations and seed tiers (starter + paid) in `libs/persistence` (FR-015, FR-016)
- [X] T055 [US5] Implement entitlements lib (resolve plan → seat limit + feature flags; enforcement helpers) in `libs/entitlements/src` (FR-017)
- [X] T056 [US5] Implement Stripe integration: customer/subscription, Checkout, Customer Portal session in `apps/billing/src/stripe` (FR-018, no raw card data)
- [X] T057 [US5] Implement billing service endpoints (list plans, get subscription+entitlements, change plan [billing-admin only], portal session) in `apps/billing/src` (FR-016, FR-020)
- [X] T058 [US5] Implement signature-verified Stripe webhook → subscription lifecycle → entitlement sync (trialing, trial_expired→starter, past_due/dunning, canceled) with data retention in `apps/billing/src/webhook` (FR-019)
- [X] T059 [US5] Emit billing audit entries (plan change, payment-method change, subscription state change) via audit interceptor in `apps/billing/src` (FR-020, FR-030)
- [X] T060 [P] [US5] Build web billing UI (plan compare, upgrade/downgrade, portal link) in `apps/web/src/billing`

**Checkpoint**: Monetization + entitlement enforcement work end-to-end.

---

## Phase 8: User Story 6 — Automated provisioning (SCIM) (Priority: P2)

**Goal**: Per-org SCIM 2.0 inbound provisioning; group→role mapping; prompt deprovision; coexists with invites.

**Independent Test**: SCIM create user → member with mapped role; group change → permissions change; deprovision → access revoked + sessions invalid.

### Tests for User Story 6

- [X] T061 [P] [US6] Contract test for SCIM `/Users` + `/Groups` (create/update/patch/delete, ServiceProviderConfig) in `apps/core-api/test/scim.contract.spec.ts` (contracts/scim.md)
- [X] T062 [P] [US6] Integration test: provision→member; group→role; deprovision revokes sessions promptly in `apps/core-api/test/scim.e2e-spec.ts` (SC-010, FR-025)

### Implementation for User Story 6

- [X] T063 [US6] Evaluate & integrate Keycloak SCIM extension OR implement thin SCIM adapter (library-backed) in `apps/core-api/src/scim` (research §4 — resolve the flagged risk)
- [X] T064 [US6] Implement SCIM Users/Groups → Membership/Role sync + per-org group→role mapping config in `apps/core-api/src/scim` (FR-024)
- [X] T065 [US6] Implement prompt deprovision: Membership `deprovisioned` + session revocation in `apps/core-api/src/scim` (FR-025)
- [X] T066 [US6] Add per-org SCIM enable + token issuance in admin, with audit in `apps/core-api/src/admin` (FR-014, FR-030)

**Checkpoint**: Enterprise auto-provisioning works alongside invites.

---

## Phase 9: User Story 7 — Incident event backbone (Priority: P2)

**Goal**: Create incident; append immutable, totally-ordered events with optimistic concurrency; current state as projection; replay to any point.

**Independent Test**: Create incident, append events, read ordered timeline, state == projection, replay to earlier point yields historical state.

> **Note**: US8 (realtime) depends on this. Build alongside US2 domain work per plan §Phase 2 note if staffing allows.

### Tests for User Story 7

- [X] T067 [P] [US7] Contract test for incident endpoints (create, append event, get state, replay via `throughSeq`) in `apps/core-api/test/incidents.contract.spec.ts`
- [X] T068 [P] [US7] Integration test: append-only immutability, total order, optimistic-concurrency conflict (409), replay correctness, concurrent appends in `apps/core-api/test/incidents.e2e-spec.ts` (SC-008, FR-018)

### Implementation for User Story 7

- [X] T069 [US7] Create `Incident` + append-only `TimelineEvent` migrations (UNIQUE(incident_id, seq), no UPDATE/DELETE grants) in `libs/persistence` (FR-014, FR-015, FR-018)
- [X] T070 [US7] Implement event-store repository: append with expectedSeq optimistic concurrency + outbox publish in `libs/events/src/store` (FR-018, FR-036)
- [X] T071 [US7] Implement projection handlers (event stream → Incident read-model) via `@nestjs/cqrs` in `apps/core-api/src/incidents/projections` (FR-016)
- [X] T072 [US7] Implement incident endpoints: create, append event, get timeline, get state (current + `throughSeq` replay) in `apps/core-api/src/incidents` (FR-017, FR-031)

**Checkpoint**: The event-sourced spine is usable by future features.

---

## Phase 10: User Story 8 — Realtime propagation across instances (Priority: P2)

**Goal**: State changes pushed to subscribed clients in real time, across server instances; reconnect resync.

**Independent Test**: Two clients on two different instances both receive an update within budget; reconnect resyncs without loss.

**Depends on**: US7 (event backbone).

### Tests for User Story 8

- [X] T073 [P] [US8] Integration test: multi-instance fan-out (client on instance A gets event from instance B) within <2s in `apps/core-api/test/realtime.e2e-spec.ts` (SC-012, FR-034)
- [X] T074 [P] [US8] Integration test: reconnect `resync` replays missed events by seq, no loss in `apps/core-api/test/realtime-resync.e2e-spec.ts` (FR-035)

### Implementation for User Story 8

- [X] T075 [US8] Implement Socket.IO gateway (`/o/{slug}/realtime`) with auth + tenant/incident room scoping in `apps/core-api/src/realtime` (contracts/realtime-ws.md, FR-033)
- [X] T076 [US8] Add Redis adapter for cross-instance fan-out + subscribe NATS incident events → room emit in `apps/core-api/src/realtime` (FR-034)
- [X] T077 [US8] Implement `incident.snapshot`/`resync` (state snapshot + replay since seq) in `apps/core-api/src/realtime` (FR-035)
- [X] T078 [P] [US8] Wire web client realtime subscription + live incident view in `apps/web/src/incidents`

**Checkpoint**: Shared live view works across scaled instances.

---

## Phase 11: User Story 9 — Audit query & full observability (Priority: P3)

**Goal**: Immutable, tamper-evident audit log queryable by tenant/actor/time; platform metrics + traces exported.

**Independent Test**: Allowed + denied actions both appear in audit with full fields; entries tamper-evident; metrics/health/traces scrapeable.

### Tests for User Story 9

- [X] T079 [P] [US9] Integration test: audit coverage of state-changing/security actions (incl. billing, invites, role changes) + tamper-evidence in `apps/core-api/test/audit.e2e-spec.ts` (SC-009, SC-015, FR-030)
- [X] T080 [P] [US9] Integration test: audit query by tenant/actor/time range; no cross-tenant results in `apps/core-api/test/audit-query.e2e-spec.ts` (FR-031)

### Implementation for User Story 9

- [X] T081 [US9] Add hash-chain tamper-evidence (`prev_hash`, `entry_hash`) to `AuditLogEntry` + verifier in `libs/observability/src/audit` (FR-031, SC-015)
- [X] T082 [US9] Implement audit query endpoint `GET /o/{slug}/audit` (authorized operators, filters) in `apps/core-api/src/audit` (FR-031)
- [X] T083 [US9] Finalize OpenTelemetry export pipeline (OTel Collector → Prometheus/Grafana/Tempo) config in `deploy/` + metrics/traces in all services (FR-038)
- [X] T084 [P] [US9] Add Grafana dashboards + Prometheus scrape config in `deploy/observability/`

**Checkpoint**: Full auditability and self-observability in place.

---

## Phase 12: User Story 10 — Scale & resilience baseline (Priority: P3)

**Goal**: Stateless services run multi-replica behind a balancer; survive instance loss; scale horizontally.

**Independent Test**: Run ≥2 replicas, kill one mid-use, requests keep serving with zero committed-state loss; adding replicas increases throughput.

### Tests for User Story 10

- [X] T085 [P] [US10] Resilience test: kill one replica under load, assert continuity + zero committed-state loss in `apps/core-api/test/resilience.e2e-spec.ts` (SC-013, FR-040)
- [X] T086 [P] [US10] Statelessness test: requests correct across replicas with no sticky sessions (state in Postgres/Redis/NATS) in `apps/core-api/test/stateless.e2e-spec.ts` (FR-039)

### Implementation for User Story 10

- [X] T087 [US10] Author Helm charts per service (replicas, liveness/readiness probes, HPA) in `deploy/helm/`
- [X] T088 [US10] Author Argo CD Application manifests (GitOps delivery) in `deploy/argocd/`
- [X] T089 [US10] Configure External Secrets Operator + secret-manager backend wiring in `deploy/` (FR-041)
- [X] T090 [US10] Load/scale test harness verifying realtime latency budget at baseline concurrency in `apps/core-api/test/load/` (SC-011, SC-014)

**Checkpoint**: Platform meets the scale/resilience baseline.

---

## Phase 13: Polish & Cross-Cutting Concerns

- [X] T091 [P] Provision `pgvector` extension + placeholder migration for future similarity search in `libs/persistence` (data-model.md)
- [X] T092 [P] Generate typed API client for the SPA from `contracts/openapi.yaml` in `libs/contracts/src/client`
- [X] T093 [P] Run full `quickstart.md` validation end-to-end and fix gaps (SC-001..SC-015 traceability table)
- [X] T094 [P] Security hardening pass (default-deny audit, rate limits, secret scan, dependency audit) across services
- [X] T095 [P] Documentation: update `README.md` + `CLAUDE.md` operational notes; per-service READMEs

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)** → no dependencies.
- **Foundational (Phase 2)** → depends on Setup; **BLOCKS all user stories**.
- **User Stories (Phases 3–12)** → all depend on Foundational.
  - US1 (P1) first — delivers the runnable/extensible MVP skeleton.
  - US2, US3, US4 (P1) — US3 uses seat enforcement from US5's entitlements lib (stub until US5); US4 hardens authz used by US2/US3 (which run on coarse RBAC from Foundational until then).
  - US5 (P2) billing; US6 (P2) SCIM depends on US4 identity + membership/role.
  - **US8 (realtime) depends on US7 (event backbone).**
  - US9 completes audit/observability begun in Foundational; US10 hardens scale.
- **Polish (Phase 13)** → after targeted stories complete.

### Independent test criteria (per story)

Each user story phase includes an **Independent Test** line above; every story is demonstrable on its own once Foundational is complete.

### Parallel opportunities

- Setup: T002–T008 [P] in parallel after T001.
- Foundational: T009/T010/T011 [P], T016 [P], T021/T022 [P], T025 [P] in parallel; T012→T013→T014 sequential (persistence chain).
- Within a story: `[P]` test tasks run together first; web UI tasks (`[P]`) parallel to backend; models before services before endpoints.
- With staffing, US2/US3/US7 can proceed in parallel after Foundational; US4 and US5 in parallel; US8 after US7.

---

## Implementation Strategy

### MVP first
1. Phase 1 Setup → 2. Phase 2 Foundational → 3. Phase 3 US1 → **STOP & VALIDATE** (clone-run-generate-service, CI gate). Deploy/demo the runnable foundation.

### Incremental delivery (by priority)
US1 → US2 → US3 → US4 (P1 core: onboard, invite, secure) → US5, US6 (P2 enterprise: billing, provisioning) → US7 → US8 (P2 incident spine + realtime) → US9 → US10 (P3 audit/observability + scale). Each story is tested independently and deployed before the next.

### Parallel team strategy
After Foundational: Team A → US1/US2/US3; Team B → US4/US6 (identity/authz/SCIM); Team C → US5 (billing); Team D → US7/US8 (event backbone + realtime). US9/US10 fold in as stories land.

---

## Notes

- `[P]` = different files, no incomplete dependencies. `[USn]` maps a task to its user story for traceability.
- Tests included per Constitution Principle VII; verify tests fail before implementing.
- Commit after each task or logical group (git user: `pickjonathan`).
- Product-deferred values (plan tiers/prices/seat counts/trial length; exact concurrency number) are configuration, filled at implementation without changing task structure.
