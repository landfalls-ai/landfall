# Implementation Plan: Durable, Secret-Manager-Backed Integration ConfigStore

**Branch**: `impl/041-durable-config-store` (authored as `035-durable-config-store` on `autopilot/slot-1`; renumbered on the rebase onto `main`) | **Date**: 2026-07-29 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/041-durable-config-store/spec.md` (GitHub issue #120)

## Summary

Close the last production-durability gap on the Integrations surface: replace the dev-only
`InMemoryConfigStore` with a durable implementation **behind the unchanged `ConfigStore` port**, so no
caller changes. Non-secret configuration and health history move to a new tenant-scoped, RLS-protected
`integration_configs` table (`withTenant`, identical policy shape to `slo_definitions`). Secret **values**
move to a new `SecretsBackend` port whose shipped adapter writes to the external secret manager that
feature 010's `ClusterSecretStore` already targets (AWS Secrets Manager, reached through the existing
`AWS_ENDPOINT_URL` path → **LocalStack** in dev and CI, so the whole feature is verifiable with **no real
cloud credentials**). Secret values never touch a database column, never appear in a response, log, or
audit record, and credential resolution **fails closed** when the secret manager is unavailable.

Two behavior corrections ride along because a tenant-isolated table forces them: an unknown org slug is
now a 404 instead of a fabricated pseudo-tenant id (`org?.id ?? slug`, a latent tenant-boundary hazard),
and feature 028's real-egress opt-in now survives a restart instead of silently reverting.

Deliberately **out of scope** (spec Assumptions + contracts §6): any REST change, a `delete` on the
`ConfigStore` port, org-deletion secret purging, secret caching, the Vault adapter, and any
`033-buzz-integration` keypair storage — 033 consumes the port this slice ships, it does not shape it.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (pnpm + Nx monorepo)
**Primary Dependencies**: NestJS 11 (`IntegrationsModule`, DI providers); existing `libs/persistence`
(`PrismaService` + `withTenant` RLS wrapper); existing `libs/integrations` (unchanged `ConfigStore` port,
`redact`, `partitionSecrets`, `validateConfig`, `healthFreshness`); existing `libs/config` (zod-validated
env) and `libs/observability` global `AuditInterceptor` (reused, no new audit path);
**`@aws-sdk/client-secrets-manager` (NEW package)** — the only dependency addition, mirroring
`@aws-sdk/client-s3` adopted for feature 025.
**Storage**: PostgreSQL — one NEW tenant-scoped RLS table `integration_configs` (migration
`0017_integration_configs`), no backfill (the prior store was never durable). Secret **values**:
external secret manager only, one JSON entry per `(tenant, integration)` named
`landfall/tenants/{tenantId}/integrations/{integrationId}`.
**Testing**: Jest unit specs for the pure pieces (`secretRef` naming/tenant-boundary,
`InMemorySecretsBackend`, the row ↔ port mapping); a Testcontainers integration spec booting Postgres +
LocalStack (precedent: `apps/core-api/test/integration/artifacts.integration-spec.ts`) covering
restart-durability, secret-never-returned with a sentinel value, cross-tenant isolation, rotation, and
fail-closed. The existing `integrations.integration-spec.ts` and `oncall-egress-mode.integration-spec.ts`
must pass unchanged — that is the "same port, no caller changes" proof (SC-005).
**Target Platform**: Linux containers (Fly.io / K8s), multi-instance — the store must be correct with
concurrent writers from several instances (unique-key upsert).
**Project Type**: Web application — NestJS backend + React SPA in one monorepo. **No web work**: the
Integrations tab renders the same listing shape it already receives.
**Performance Goals**: no new SLA. `list()` is a single indexed per-tenant read (replacing a Map lookup);
credential resolution adds one secret-manager round trip on low-frequency paths (health check, on-call
lookup, approved Slack send) — deliberately uncached (research.md §6).
**Constraints**: 0 secret values in any DB column, response, log, or audit record (SC-003); 0 cross-tenant
reads of config or secrets (SC-004); 0 external provider calls with empty/partial credentials during a
secret-store outage (SC-006); 0 caller/port changes (SC-005); 0 real cloud credentials required to build
or test (SC-008); no silent fallback to a non-durable store (FR-018).
**Scale/Scope**: a handful of integrations per tenant; one row and at most one secret entry per
(tenant, provider) — bounded, no growth path.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design — still passing.*

- **I. Buy/Adopt Over Build — Core-Only**: **PASS.** Secret storage is the textbook "adopt, never build"
  capability, and research.md §1 records the full evaluation: the shipped backend is the secret manager
  the platform's own External Secrets `ClusterSecretStore` already configures (AWS Secrets Manager),
  reached through the AWS SDK the monorepo already uses and emulated locally by the LocalStack container
  already in dev compose. **Rejected with reasons**: HashiCorp Vault KV v2 (equally valid, deferred to a
  drop-in adapter behind the same port — it would add a container, a fixture and a client to reach the
  same place); envelope encryption in Postgres (a bespoke build of rotation/versioning/access-audit, and
  still puts credential material in the DB); app-written Kubernetes Secrets (cluster-write RBAC, no
  rotation, breaks the Fly.io path — same rejection `001/research.md` §10 already recorded); a secrets
  SaaS (new vendor, no new capability). Nothing infra-shaped is hand-rolled: persistence is Prisma +
  Postgres, isolation is the existing RLS wrapper, wiring is NestJS DI providers, auditing is the
  existing global interceptor.
- **II. Security & Multi-Tenant Isolation First**: **PASS — this feature is a net security improvement.**
  `integration_configs` is RLS-protected with the identical `tenant_isolation` policy as every tenant
  table, `FORCE ROW LEVEL SECURITY`, and all access flows through `withTenant` (which validates the
  tenant id is a UUID). The secret name embeds the tenant UUID, so the tenant boundary holds in the
  secret manager too. Endpoints keep their existing `SessionAuthGuard` + `PoliciesGuard` +
  `RequirePermission('admin', …)` gate. Credential resolution **defaults to deny** — a secrets outage
  raises rather than degrading to an empty credential set. Verified during research: the global
  `AuditInterceptor` records only method/URL/actor/tenant (never request bodies), so configure requests
  carrying credentials produce credential-free audit records; FR-009 pins that as a requirement. And the
  slug→tenant fallback (`org?.id ?? slug`) that could mint a pseudo-tenant is removed (FR-014).
- **III. Built for Scale & Statelessness From Day One**: **PASS.** This *removes* the codebase's clearest
  single-node assumption: today a per-process `Map` means two instances of core-api disagree about which
  integrations a tenant has configured, and a restart wipes both. After this change all instances read
  one durable, tenant-isolated source; concurrent configures converge through a `(tenant_id,
  integration_id)` unique-key upsert. No instance affinity, no in-process state, no synchronous fan-out.
  (Same class of fix as PR #117, which moved burn-rate state off a per-process `Map`.)
- **IV. Event-Sourced Truth & Immutable Auditability**: **PASS** with the same deliberate, documented
  narrowing already accepted for `SloDefinition` (032) and `Organization.guestJoinEnabled` (024):
  integration configuration is **admin org configuration, not incident truth**, so it is a current-state
  row whose changes are captured by the existing global audit interceptor rather than a bespoke
  incident-timeline event. No incident projection consumes integration-config history. Spec
  Clarifications record the question and the answer explicitly.
- **V. Human-in-the-Loop for State-Changing Actions**: **PASS — untouched.** This feature stores
  credentials; it never decides to use them. Every approval gate, dry-run adapter and default-OFF egress
  posture (007 `SimulationWriteAdapter`, 009 approvals, 028 real-egress opt-in) is unchanged. One
  consequence is called out honestly in the spec's Edge Cases: because feature 028's `oncall-egress`
  marker is now durable, a tenant's **explicit** real-egress opt-in survives a restart instead of
  silently reverting to OFF. That is the correct behavior for an admin decision that was already
  admin-gated and audited — the *default* for a tenant that never opted in remains OFF — but it is a
  real change in posture, so it is documented in the spec, the quickstart, and the decisions log rather
  than shipped quietly.
- **VI. Monorepo & Framework Discipline (NestJS)**: **PASS.** Pure port + types + `redact` stay in
  `libs/integrations` (no Prisma dependency); the Prisma store and secret adapters live in
  `apps/core-api/src/integrations/`, exactly the shape feature 025 established with
  `object-store.port.ts` / `S3ObjectStore`. Backend selection is a NestJS DI `useFactory` over the
  existing `AppConfigService`, not an `if` in a service. New env keys go through the existing zod schema.
- **VII. Spec-Driven, Test-Backed Delivery**: **PASS.** Full artifact set (spec/plan/research/data-model/
  contracts/quickstart/tasks/checklist) before code. Every success criterion has a named test in
  tasks.md, including an adversarial one: configure a sentinel credential, then assert it appears in
  **no** table column, **no** HTTP response, and **no** audit record. The existing integrations and
  on-call integration specs are the regression gate for "no caller changes".

**Result: PASS — no deviation to justify, no Complexity Tracking entry required.**

## Project Structure

### Documentation (this feature)

```
specs/041-durable-config-store/
├── spec.md
├── plan.md              # this file
├── research.md          # buy-vs-build evidence (Principle I)
├── data-model.md        # table, migration, field mapping, write order
├── contracts/
│   └── secrets-backend.md
├── quickstart.md
├── checklists/
│   └── requirements.md
└── tasks.md
```

### Source (repository)

```
libs/integrations/src/
├── config-store.ts                     # UNCHANGED port + redact + InMemoryConfigStore (tests)
libs/persistence/prisma/
├── schema.prisma                       # + model IntegrationConfig, Organization back-relation
└── migrations/0017_integration_configs/migration.sql   # NEW
libs/config/src/config.schema.ts        # + INTEGRATION_SECRETS_BACKEND, INTEGRATION_SECRETS_PREFIX
apps/core-api/src/integrations/
├── integrations.controller.ts          # UNCHANGED
├── integrations.service.ts             # store injected, not new'd; strict tenant resolution
├── integrations.module.ts              # DI providers for the store + secrets backend
├── config-store.token.ts               # NEW  DI token
├── prisma-config-store.ts              # NEW  durable ConfigStore (Postgres + SecretsBackend)
├── secrets-backend.port.ts             # NEW  abstract port + secretRef()
├── aws-secrets-manager-backend.ts      # NEW  shipped adapter
└── in-memory-secrets-backend.ts        # NEW  test-only adapter
apps/core-api/test/integration/
├── integration-config-durability.integration-spec.ts   # NEW (Postgres + LocalStack)
├── integrations.integration-spec.ts                    # must pass UNCHANGED
└── oncall-egress-mode.integration-spec.ts              # must pass UNCHANGED
libs/testing/src/localstack.ts          # + 'secretsmanager' in LOCALSTACK_SERVICES
deploy/docker/docker-compose.yml        # + secretsmanager in the localstack SERVICES list
deploy/DEPLOY.md, deploy/external-secrets/README (or header comments), .env.example
```

**Structure Decision**: Web-application monorepo layout, following the feature-025 precedent — pure
domain contract in `libs/`, infrastructure adapters beside the module that owns them in `apps/core-api/`.

## Phased delivery

| Phase | Content | Ships? |
| --- | --- | --- |
| Setup + Foundational | Prisma model + migration, config keys, LocalStack `secretsmanager`, DI token | with US1 |
| **US1 (P1)** | `PrismaConfigStore` non-secret path + health history; service injection; strict tenant resolution | **MVP** |
| **US2 (P1)** | `SecretsBackend` port + AWS adapter + in-memory adapter; secrets on the save/get path; sentinel-leak test | **MVP** |
| US3 (P2) | Rotation/removal semantics, fail-closed propagation, listing-survives-outage | follow-on |
| Polish | Deploy/env docs, decisions log, follow-ups (Vault adapter, caching, org-deletion purge) | with US3 |

US1 and US2 are both P1 because either alone leaves the surface half-durable (US1 without US2 =
configured-but-broken integrations after a restart; US2 without US1 = credentials with nothing pointing
at them). They are still independently *testable*, per the spec's Independent Test sections.

## Risks & mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| LocalStack `secretsmanager` behaves differently from real AWS Secrets Manager | Green CI, broken prod | Use only the three most basic operations (`CreateSecret`/`PutSecretValue`/`GetSecretValue`/`DeleteSecret`); pin the already-verified `localstack/localstack:4.9` community image; keep the adapter thin enough to eyeball |
| Removing the `org?.id ?? slug` fallback changes behavior for an unknown slug | A caller relying on the fallback gets 404 | Grep every call site before changing; the guard chain already requires an admin membership on a real org, so a reachable unknown slug should not exist — the 404 is the honest answer (FR-014) |
| Feature 028 real-egress opt-in now persists across restart | A tenant that opted in stays opted in | Intended and documented (Constitution Check V, spec Edge Cases, quickstart); the opt-in was always admin-gated + audited, and default-OFF is unchanged for anyone who never opted in |
| One extra secret-manager round trip per credential use | Latency on egress paths | Paths are low-frequency; caching deliberately deferred with a stale-rotation rationale (research.md §6) |
| Prod deploy loses in-memory configs | Admins must re-enter credentials once | Documented in quickstart; unavoidable and already true on every restart today |
| Migration number collides with a concurrent branch | Migration fails to apply | **Materialized**: the original `0013` collided with 037's `0013_password_auth`. Renumbered to `0017` on the rebase; `0016_admission_policy` is main's head |
