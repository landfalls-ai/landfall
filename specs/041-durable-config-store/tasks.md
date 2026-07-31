---
description: "Task list for feature 041 — durable, secret-manager-backed integration ConfigStore"
---

# Tasks: Durable, Secret-Manager-Backed Integration ConfigStore

**Input**: Design documents from `/specs/041-durable-config-store/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/secrets-backend.md](./contracts/secrets-backend.md)

**Tests**: REQUIRED. Constitution Principle VII (test-backed delivery) plus the issue's own acceptance
("Config + health survive a restart (integration test)"). Every success criterion SC-001…SC-008 has a
named task below.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency)
- **[Story]**: US1 / US2 / US3, or blank for shared phases

---

## Phase 1: Setup (Shared)

- [x] **T001** Add `@aws-sdk/client-secrets-manager` to `apps/core-api/package.json` (dependencies are
      declared per project in this workspace, not at the root — `@aws-sdk/client-s3` sits there already
      from feature 025; match its `^3.700.0` major) and run `pnpm install`.
- [x] **T002** [P] Add `secretsmanager` to `LOCALSTACK_SERVICES` in `libs/testing/src/localstack.ts` and to
      the `SERVICES` env of the `localstack` service in `deploy/docker/docker-compose.yml`. Do **not**
      bump the pinned `localstack/localstack:4.9` community image (see the warning comment in that file).
- [x] **T003** [P] Add `INTEGRATION_SECRETS_BACKEND` (`z.enum(['aws','memory','vault']).default('aws')`)
      and `INTEGRATION_SECRETS_PREFIX` (default `landfall/tenants`) to `libs/config/src/config.schema.ts`
      with the explanatory comment from contracts §3; expose typed accessors on
      `libs/config/src/app-config.service.ts`; document both in `.env.example`.

---

## Phase 2: Foundational (Blocking — no user story can start before this)

- [x] **T004** Add the `IntegrationConfig` model to `libs/persistence/prisma/schema.prisma` exactly as
      specified in data-model.md §1 (including the doc comment explaining that secret VALUES never live
      here), plus the `integrationConfigs IntegrationConfig[]` back-relation on `Organization`.
- [x] **T005** Create migration `libs/persistence/prisma/migrations/0017_integration_configs/migration.sql`
      per data-model.md §1: table, `@@unique(tenant_id, integration_id)`, tenant index, FK to
      `organizations`, the `last_health_status` CHECK, and the `tenant_isolation` RLS policy
      (`ENABLE` + `FORCE` + `USING`/`WITH CHECK`) copied from `0011_slo_definitions`. **Renumbered
      to `0017` on the rebase onto `main`**: `0013`–`0016` were taken by features 037/032/036, and
      `0016_admission_policy` is main's head. Verify with `pnpm nx run persistence:db:generate` and
      `(cd libs/persistence && pnpm exec prisma migrate deploy)` against the dev database
      (`deploy/db-migrate.sh` is the deploy-time equivalent).
- [x] **T006** [P] Create `apps/core-api/src/integrations/config-store.token.ts` — the `CONFIG_STORE` DI
      token for the `ConfigStore` port (the port itself stays in `libs/integrations`, unchanged).

**Checkpoint**: schema + config + DI token in place; US1 and US2 can proceed.

---

## Phase 3: User Story 1 — Integration setup survives a restart (P1) 🎯 MVP

**Goal**: non-secret configuration + health history persist in a tenant-isolated table; the listing is
identical to today's after a restart.

**Independent Test**: configure a provider, record a health check, rebuild the app context against the
same database, read the listing back — everything is still there; a second org sees none of it.

### Implementation

- [x] **T007** [US1] Create `apps/core-api/src/integrations/prisma-config-store.ts` implementing the
      **unchanged** `ConfigStore` port over `PrismaService`. This task covers the **non-secret** half:
      `save()` upserts on `(tenantId, integrationId)`; `list()` maps rows → `StoredIntegration[]`
      (never touching secrets); `recordHealth()` is an `updateMany` that affects 0 rows for an
      unconfigured provider; `get()` returns the row (secret merge lands in T014). Every operation runs
      inside `withTenant(prisma, tenantId, tx => …)`. Map ISO strings ↔ `timestamptz` per data-model §2.
- [x] **T008** [US1] In `apps/core-api/src/integrations/integrations.service.ts`, replace the
      `private readonly store: ConfigStore = new InMemoryConfigStore()` field with
      `@Inject(CONFIG_STORE) private readonly store: ConfigStore`. Leave every `this.store.*` call site
      untouched — including feature 028's `oncall-egress` marker path (SC-005).
- [x] **T009** [US1] Make tenant resolution strict in the same file: `tenantId(slug)` must throw
      `NotFoundException` when no organization matches, instead of returning the slug (FR-014,
      research.md §3). Grep every call site first and confirm none depends on the fallback.
- [x] **T010** [US1] Wire `{ provide: CONFIG_STORE, useClass: PrismaConfigStore }` in
      `apps/core-api/src/integrations/integrations.module.ts`. **No** production fallback to
      `InMemoryConfigStore` (FR-018).

### Tests for User Story 1

- [x] **T011** [P] [US1] Unit spec for the row ↔ port mapping (`StoredIntegration` fields, ISO/timestamp
      conversion, `undefined` health when never checked) in `apps/core-api/src/integrations/`'s test file.
- [x] **T012** [US1] Integration spec `apps/core-api/test/integration/integration-config-durability.integration-spec.ts`
      (new, Postgres via the existing `startStack()`): configure a provider → **rebuild the Nest
      application context against the same database** → the listing still reports `configured`, the same
      `nonSecrets`, the same `secretKeys`, `configuredAt`, and the recorded `lastHealthStatus` /
      freshness (**SC-001**; spec US1 scenarios 1–2). Also assert: re-configuring produces exactly one
      row (scenario 4) and `recordHealth` on an unconfigured provider creates none (scenario 5).
- [x] **T013** [US1] In the same spec, two orgs: org A configures a provider, org B lists → sees nothing;
      additionally assert a direct query under org B's tenant GUC returns 0 of org A's rows, proving the
      isolation is RLS-enforced and not just application filtering (**SC-004**, scenario 3).

**Checkpoint**: US1 is independently shippable — durable, tenant-isolated integration config and health
history. (Secrets still flow through whatever backend T014+ wires; until then the in-memory backend.)

---

## Phase 4: User Story 2 — Credentials survive a restart without touching a DB column (P1) 🎯 MVP

**Goal**: secret values live only in the external secret manager, tenant-scoped, never returned anywhere.

**Independent Test**: configure a provider with a sentinel secret, rebuild the context, exercise a
server-side path that needs the credential — it works; the sentinel appears in no column, no response,
and no audit record.

### Implementation

- [x] **T014** [P] [US2] Create `apps/core-api/src/integrations/secrets-backend.port.ts`: the abstract
      `SecretsBackend` class (`put` / `get` / `delete`) with the doc comments from contracts §2, plus the
      pure `secretRef(tenantId, integrationId)` helper that embeds the tenant UUID in the name and
      rejects a non-UUID tenant id (reuse `assertTenantId` from `libs/persistence`).
- [x] **T015** [P] [US2] Create `apps/core-api/src/integrations/in-memory-secrets-backend.ts` — test-only,
      throws at construction when `NODE_ENV === 'production'` (FR-012).
- [x] **T016** [US2] Create `apps/core-api/src/integrations/aws-secrets-manager-backend.ts`:
      `SecretsManagerClient` configured from `AWS_ENDPOINT_URL` / `AWS_REGION` / the existing dummy
      credential keys (mirroring `apps/core-api/src/artifacts/s3-object-store.ts`). `put` =
      `CreateSecret`, falling back to `PutSecretValue` on `ResourceExistsException`; `get` =
      `GetSecretValue` returning `{}` for `ResourceNotFoundException` but **throwing** on any transport
      or other error (FR-015); `delete` = `DeleteSecret`, idempotent on not-found, with
      `ForceDeleteWithoutRecovery` only when `NODE_ENV !== 'production'`.
- [x] **T017** [US2] Add the `SecretsBackend` DI provider (`useFactory` over `AppConfigService`) in
      `integrations.module.ts`: `aws` → `AwsSecretsManagerBackend`, `memory` → `InMemorySecretsBackend`
      (rejected when `NODE_ENV === 'production'`), `vault` → throw "not implemented in this release".
- [x] **T018** [US2] Complete `PrismaConfigStore` for secrets (contracts §1, data-model §4): `save()`
      writes the secret set **first** via `SecretsBackend.put(secretRef(...))` and only then upserts the
      row with `secretRef` (so a secrets failure leaves nothing claiming `configured` — FR-016); `save()`
      writes **no** secret entry and stores `secretRef = NULL` when the provider has no secret fields or
      all values are empty/whitespace; `get()` merges the row with `SecretsBackend.get(secretRef)` and
      propagates a backend failure rather than substituting `{}`; `list()` remains secrets-free.

### Tests for User Story 2

- [x] **T019** [P] [US2] Unit spec for `secretRef` — tenant-scoped naming, a non-UUID tenant id is
      rejected, two tenants never produce the same name (tenant-boundary property behind SC-004).
- [x] **T020** [P] [US2] Unit spec for `InMemorySecretsBackend` (`put` replaces wholesale, `get` returns
      `{}` when absent, `delete` is idempotent) and for the production guard in T015.
- [x] **T021** [US2] Extend the durability integration spec (LocalStack alongside the stack, per
      `artifacts.integration-spec.ts`): configure a provider carrying `apiKey: 'sk-SENTINEL-041'` →
      rebuild the app context → a server-side credential-consuming path receives the original value
      (**SC-002**, spec US2 scenario 2).
- [x] **T022** [US2] The **no-leak** assertion, in the same spec (**SC-003**, US2 scenarios 3–5): after
      configuring the sentinel, assert it appears in (a) no column of `integration_configs` — dump every
      row as text and search; (b) no HTTP response from `GET /o/:slug/integrations`, the health-check
      response, or the egress-status response; (c) no audit-log record for the configure request.
- [x] **T023** [US2] Cross-tenant secret isolation, same spec (**SC-004**): two orgs configure the same
      provider with different secret values; each org's server-side resolution returns only its own, and
      the two secret-manager names differ by tenant UUID.
- [x] **T024** [US2] Confirm the existing `integrations.integration-spec.ts` and
      `oncall-egress-mode.integration-spec.ts` pass **unmodified** against the durable store — the
      "same port, no caller changes" gate (**SC-005**). If either needs a change beyond test-harness env
      wiring, stop and reconsider the design rather than editing the assertions.

**Checkpoint**: US1 + US2 = the issue's acceptance criteria met; this is the shippable MVP.

---

## Phase 5: User Story 3 — Clean rotation and fail-closed outage behavior (P2)

**Goal**: rotation leaves no stale value, and a secret-store outage degrades credential *use* only.

### Implementation

- [x] **T025** [US3] Ensure `save()` replaces the secret set **wholesale** so keys absent from the new
      config disappear from both `secret_keys` and the secret-manager entry (FR-013); when the new config
      has no secrets at all and a `secretRef` existed, call `SecretsBackend.delete()` and null the column.
- [x] **T026** [US3] Audit every credential-consuming path in `integrations.service.ts`
      (`configWithSecrets`, `healthCheck`, `readOnCall`, `lookupSlackUser`, `ensureSlackChannel`,
      `slackConfigResolver`) so a secrets-backend failure **propagates** and no provider adapter is
      invoked with an empty or partial config (FR-015). Distinguish "not configured" (`undefined`, the
      existing honest-failure path) from "configured but unresolvable" (throws) — these must not collapse.
- [x] **T027** [US3] Confirm `listProviders` / `getEgressStatus` read `list()` only, so they still answer
      during a secrets outage (FR-017). `getEgressStatus` already uses `list()` — assert it stays that way.

### Tests for User Story 3

- [x] **T028** [P] [US3] Integration test: re-configure with a changed value and a **removed** key →
      resolution returns only the new value, the removed key is gone from `secret_keys` and from the
      secret-manager entry; exactly one row and one secret entry remain (**SC-007**, US3 scenarios 1–2).
- [x] **T029** [US3] Fail-closed test: point the secrets backend at an unreachable endpoint (or inject a
      throwing backend) → a credential-consuming call fails explicitly and **no** external provider call
      is attempted; a configure fails and writes no row (**SC-006**, US3 scenarios 3 and 5).
- [x] **T030** [US3] Outage-tolerance test: with the same broken backend, `GET /o/:slug/integrations`
      still returns 200 with configured status + health history (FR-017, US3 scenario 4).

---

## Phase 6: Polish & Documentation

- [x] **T031** [P] Update `deploy/DEPLOY.md` and a header comment in `deploy/external-secrets/` with the
      two-path story from quickstart.md: ESO keeps syncing **platform** secrets; the app writes
      **per-tenant** integration secrets directly to the same secret manager, under the separate
      `landfall/tenants/*` prefix, needing its own least-privilege grant.
- [x] **T032** [P] Update the stale comments that this feature obsoletes: the "Dev/test store. Prod: a
      durable, vault-backed ConfigStore (same port)" note in `integrations.service.ts`, the header of
      `libs/integrations/src/config-store.ts`, and the `InMemoryConfigStore` doc comment (now: unit
      tests only).
- [x] **T033** [P] Update `CLAUDE.md`'s merged-features list and `specs/NEXT-SPEC.md` follow-up #1
      (mark the durable ConfigStore delivered; leave the Vault-adapter, caching, and org-deletion-purge
      items as open follow-ups).
- [x] **T034** Append the decision block to `.specify/autopilot/decisions.md`: the AWS-Secrets-Manager-
      over-Vault choice and its rationale (with the rejected alternatives from research.md §1), the
      audited-not-event-sourced choice, the strict tenant resolution, and the two flagged risks —
      LocalStack/real-AWS behavioral drift, and the now-persistent feature-028 real-egress opt-in.
- [x] **T035** Run the full gate: `pnpm nx run-many -t typecheck` + `pnpm nx run-many -t test` +
      the changed-project integration specs. Must be green before any PR (runbook step 7).

---

## Dependencies & parallelism

```
Setup (T001–T003) ─┬─> Foundational (T004–T006) ─┬─> US1 (T007–T013) ──┐
                   │                              └─> US2 (T014–T024) ─┼─> US3 (T025–T030) ─> Polish (T031–T035)
                   └─ T002/T003 are independent of each other
```

- **T018 depends on T007** (same file) and on **T014/T016/T017** (the backend must exist).
- **T024 depends on T008/T010/T017** — the regression gate only means something once the durable store
  is actually wired.
- Marked `[P]` tasks touch different files and can run concurrently.
- **MVP = Phases 1–4** (Setup + Foundational + US1 + US2). Phase 5 is a follow-on increment.

## Success-criteria coverage

| Criterion | Task(s) |
| --- | --- |
| SC-001 config/health survive restart | T012 |
| SC-002 credentials survive restart | T021 |
| SC-003 zero secret leakage (DB / HTTP / audit) | T022 |
| SC-004 zero cross-tenant reads | T013, T019, T023 |
| SC-005 zero caller changes | T024 |
| SC-006 fail closed on outage | T029 |
| SC-007 clean rotation | T028 |
| SC-008 no real cloud credentials needed | T002, T016, T021 |
