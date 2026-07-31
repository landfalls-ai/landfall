# Research: Durable, Secret-Manager-Backed Integration ConfigStore (feature 041)

Phase 0 research for GitHub issue #120. Each decision records what was evaluated and why the
alternatives were rejected — required by Constitution Principle I (Buy/Adopt Over Build) for
anything infra-shaped, and secret storage is the canonical example.

## 1. Where do per-tenant integration secrets actually live? — *Adopt the secret manager ESO already targets*

**Context.** The issue says "secret VALUES to the External Secrets / Vault path from feature 010".
Feature 010 shipped `deploy/external-secrets/cluster-secret-store.yaml` (a `ClusterSecretStore` with
`spec.provider.aws` → AWS Secrets Manager, Vault documented as a swap) and
`deploy/external-secrets/external-secret.yaml` (maps `landfall/database` + `landfall/app` remote keys
into the `landfall-app-secrets` Kubernetes Secret).

**The finding that shapes this feature**: the External Secrets Operator is a *sync controller*, not a
runtime secret API. It polls the upstream store on a `refreshInterval` and materializes Kubernetes
Secrets that pods read at boot. It has no write path, and it is scoped to platform-level secrets known
at deploy time. A tenant admin typing a Datadog API key into the wizard at 3am is a **runtime write of a
per-tenant secret** — ESO structurally cannot serve it.

**Decision**: keep ESO exactly as it is for platform secrets, and write per-tenant integration secrets
**directly to the upstream secret manager ESO is already pointed at**, behind a new `SecretsBackend`
port. The shipped adapter targets **AWS Secrets Manager**, reached through the AWS SDK v3 client the
monorepo already depends on and the `AWS_ENDPOINT_URL` / `AWS_REGION` / dummy-credential configuration
that already exists in `libs/config/src/config.schema.ts`.

**Rationale**:
- It is the provider `cluster-secret-store.yaml` already configures — one secret-manager story to
  operate, one identity/IAM story, one audit trail, rather than introducing a second component.
- `AWS_ENDPOINT_URL` points at **LocalStack** in dev (`deploy/docker/docker-compose.yml` already runs
  `localstack/localstack:4.9`) and at the `startLocalStack()` Testcontainers fixture in CI
  (`libs/testing/src/localstack.ts`; precedent: `artifacts.integration-spec.ts` boots LocalStack
  alongside the stack for S3). `secretsmanager` is in the LocalStack **community** image, so the whole
  path is exercisable **with no real cloud credentials** — an autopilot hard guardrail.
- No new dependency to operate in dev; `@aws-sdk/client-secrets-manager` is the only package addition,
  matching the `@aws-sdk/client-s3` precedent from feature 025.

**Alternatives considered**:
- **HashiCorp Vault KV v2 (what the issue title literally says).** Vault is named in PRODUCT_PLAN §14.4
  and is a fully legitimate backend — ESO supports it by swapping `spec.provider.aws` for
  `spec.provider.vault`. Rejected *for this slice only*: it adds a container to dev compose, a new test
  fixture, and a new client dependency, to reach the same place the AWS adapter reaches through
  infrastructure that already exists. It is explicitly specified as a drop-in second implementation of
  the same port (`contracts/secrets-backend.md`) so the swap is a configuration change, not a rewrite.
  **This is the one place this feature deliberately reads the issue's intent ("an external secret
  manager, never a DB column") over its literal wording ("Vault").**
- **Envelope encryption in Postgres** (ciphertext column + a KMS-held data key). Rejected: it is a
  bespoke build of the exact capability Principle I says to adopt (key rotation, versioning, access
  audit, re-wrapping), it still places credential material in the database the issue asks to keep it out
  of, and it makes the blast radius of a database compromise a cryptographic argument rather than an
  access-control one.
- **Kubernetes Secrets written directly by the app.** Rejected: requires granting the application
  cluster-write RBAC, does not work off-Kubernetes (the Fly.io deploy path), is not encrypted at rest by
  default, and has no rotation story — the same reasoning `001-base-infrastructure/research.md` §10
  already recorded for rejecting raw K8s Secrets as the sole mechanism.
- **A hosted secrets SaaS (Doppler / Infisical / 1Password Connect).** Rejected: a new vendor and a new
  credential to hold, for no capability the already-configured secret manager lacks.

## 2. Where does the durable store live in the monorepo? — *core-api adapter, pure port stays in the lib*

**Decision**: `libs/integrations` keeps the pure `ConfigStore` interface, `StoredIntegration*` types and
`redact()` (no NestJS, no Prisma — it stays jest-testable in isolation, and the `InMemoryConfigStore`
remains there for unit tests). The Prisma-backed implementation and the secrets adapters live in
`apps/core-api/src/integrations/`.

**Rationale**: this is exactly the shape feature 025 already established — `ObjectStore` is an abstract
port at `apps/core-api/src/artifacts/object-store.port.ts` with `S3ObjectStore` beside it and the pure
policy/addressing logic in `libs/artifacts`. Following it keeps `libs/integrations` free of a Prisma
dependency and makes the store swappable by DI provider (`{ provide: ..., useClass: ... }`) rather than
by `new`-ing a concrete class in a service field (which is what makes the current code untestable
against a real database).

**Alternative considered**: putting the Prisma store in `libs/persistence`. Rejected — it would invert
the dependency (persistence would need to know the integrations domain types) and no other feature does
this.

## 3. Table shape and tenant isolation — *copy the existing RLS pattern verbatim*

**Decision**: one new table `integration_configs`, keyed `@@unique([tenantId, integrationId])`, with the
identical `tenant_isolation` RLS policy used by `slo_definitions` (migration `0011`) and, before it,
`incidents` in `0001_init`:

```sql
ALTER TABLE "integration_configs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "integration_configs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "integration_configs"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
```

All access goes through `withTenant(prisma, tenantId, tx => …)` (`libs/persistence/src/tenant/with-tenant.ts`),
which validates the tenant id is a UUID and sets the `app.tenant_id` GUC transaction-locally.

**Consequence worth calling out**: `withTenant` **rejects a non-UUID tenant id**. The current
`IntegrationsService.tenantId()` returns `org?.id ?? slug` — a slug fallback that would throw here. That
fallback is not a compatibility feature to preserve; it is a latent tenant-boundary hazard (an unknown
slug becoming a pseudo-tenant), and this feature replaces it with a 404 (FR-014, spec Clarifications).

**Alternative considered**: an `integration_secrets` sibling table holding only key names. Rejected as
redundant — a `String[]` column plus the secret-manager reference on the single row carries the same
information with no join.

## 4. Event-sourced or audited? — *audited, matching the 024/032 precedent*

**Decision**: integration config is a current-state row; its *changes* are captured by the existing
global `AuditInterceptor` (`libs/observability/src/audit/audit.interceptor.ts`), which already audits
every POST/PUT/PATCH/DELETE. No new incident-timeline event type, no new audit mechanism.

**Rationale**: identical to the reasoning recorded in `032-slo-error-budget/plan.md` for `SloDefinition`
and in feature 024 for `Organization.guestJoinEnabled` — admin-managed org settings are not incident
facts, and no incident projection consumes their history. Principle IV's event-sourced mandate governs
*incident truth*, not org configuration.

**Verified while researching**: `AuditInterceptor.buildRecord()` reads only method, URL, actor and
tenant — it does **not** capture request bodies. So a `POST /o/:slug/integrations/:id/configure` carrying
credentials produces an audit record with no credential material today, and FR-009 pins that as a
requirement rather than an accident.

## 5. Secret naming and lifecycle — *one JSON secret per (tenant, integration)*

**Decision**: name `landfall/tenants/{tenantId}/integrations/{integrationId}`, holding a JSON object of
`{ secretKey: value }`. Configure does an upsert (create-or-put-value); re-configure replaces the whole
object, so removed keys disappear atomically (FR-013) without a per-key diff.

**Rationale**: AWS Secrets Manager names permit `A-Za-z0-9/_+=.@-`, so the tenant UUID and the provider
id both slot in unchanged. One entry per pair keeps the tenant boundary in the *name* — a tenant's read
literally cannot address another tenant's secret — and makes a whole-set replace a single API call.
Vault KV v2 addresses the same shape as a path with a JSON value, so the naming survives the backend
swap unchanged.

**Rejected**: one secret per key (`…/integrations/slack/botToken`). More API calls, needs a list-and-diff
to implement removal, and Secrets Manager bills per secret.

## 6. Caching — *none in this slice*

**Decision**: read through to the secret manager at each point of use.

**Rationale**: the read paths are low-frequency (a health check the admin triggers, an on-call lookup, a
Slack send behind the approval gate). A cache adds a stale-credential window after rotation (directly
undercutting US3) and keeps plaintext credentials resident in process memory between uses. Recorded as a
measured follow-up, not a preemptive optimization.

## 7. Failure posture — *fail closed*

**Decision**: a secret read failure raises, and callers that resolve credentials (`configWithSecrets`)
propagate it rather than returning a partial config. A secret write failure fails the configure request
before any durable row claims `configured: true` (write secrets first, then the row — FR-016).

**Rationale**: the alternative — resolving to `{}` and letting the provider adapter attempt a call with
no credentials — produces a confusing "authentication failed" from a third party for what is actually a
platform outage, and (worse) could send a real request to a real provider in a degraded state. Principle
II's default-deny posture applies to credential resolution as much as to authorization. The listing path
(`list()`) deliberately does **not** touch the secrets backend at all, so an outage degrades credential
*use* only (FR-017).

## Dependency summary

| Adopted | Why not built | Where |
| --- | --- | --- |
| PostgreSQL + RLS (existing) | Tenant isolation is DB-enforced platform-wide already | `integration_configs` table, `withTenant` |
| AWS Secrets Manager (existing ESO backend) via `@aws-sdk/client-secrets-manager` (**new package**) | Secret storage is explicitly a buy-not-build capability (Principle I; PRODUCT_PLAN §14.4) | `AwsSecretsManagerBackend` |
| LocalStack (existing dev + CI fixture) | Emulates the secret manager offline; no real cloud creds | `docker-compose.yml`, `startLocalStack()` |
| External Secrets Operator (existing, unchanged) | Continues to handle platform secrets; not extended | `deploy/external-secrets/` |
| NestJS DI providers (existing) | Store selection by provider token, not by `new` | `IntegrationsModule` |
