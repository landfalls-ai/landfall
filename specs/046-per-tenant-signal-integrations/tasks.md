# Tasks — 046 Per-Tenant Signal Integrations

Dependency-ordered. `[P]` = parallelizable with its neighbours.

## Phase 1 — Storage & the connection concept (blocks everything)

- [x] **T001** Migration `0022_integration_connections`: `connection_id TEXT NOT NULL DEFAULT 'default'`,
      `label TEXT`, widen the unique index to `(tenant_id, integration_id, connection_id)`. Prisma
      model updated to match. `pnpm nx run persistence:db:generate`.
- [x] **T002** `secretRef(tenantId, integrationId, connectionId, prefix)` — legacy path for
      `'default'`, `/{connectionId}` suffix otherwise (D4). Add `assertConnectionId`.
- [x] **T003** [P] `ConfigStore` port: `connectionId` + `label` on `StoredIntegration`;
      `get(t,i,connectionId)`; new `remove(t,i,connectionId)`. Update `InMemoryConfigStore`.
- [x] **T004** `PrismaConfigStore` implements the widened port; `remove()` deletes the secret **then**
      the row so a failure leaves the credential reachable and retryable, never orphaned (FR-024).
- [x] **T005** [P] `resolveConnection()` — FR-023's four outcomes, pure (contracts/connection-resolution.md).
- [x] **T006** [P] Unit tests for T005: all nine rows of the contract table.
- [x] **T007** Unit tests for T002/T004: legacy path identity for `'default'`, discriminated path
      otherwise, rejection of a path-escaping connection id.

## Phase 2 — AWS as a configurable provider (US2)

- [x] **T008** Add `@aws-sdk/client-sts` to `libs/integrations` + `libs/signals`.
- [x] **T009** `AwsIntegrationAdapter` — id `aws`, capabilities `telemetry`+`cloud`, config schema
      driving the wizard for both credential styles (FR-026).
- [x] **T010** `verify()` — `GetCallerIdentity`, or `AssumeRole` → `GetCallerIdentity` for role mode.
      Returns the account id so it can serve as FR-042 evidence. Injected client factory for tests.
- [x] **T011** Register `aws` in `IntegrationsService`'s registry (the 11th provider).
- [x] **T012** Verify-before-save in `configure()` for telemetry/cloud providers (D7); refuse with the
      adapter's own message and persist nothing on failure (FR-027).
- [x] **T013** Connection-scoped integrations API: create / list / remove a connection; the Datadog
      one-per-org cap (FR-009) refused with a message naming the cap.
- [x] **T014** [P] Unit tests: adapter schema, both credential styles, verify failure refuses the save.

## Phase 3 — The substitution (US1 — the core)

- [x] **T015** `TenantContext.connectionId?: string` (D2).
- [x] **T016** `CloudWatchPlugin` accepts an AWS SDK credential **provider** as well as a static pair,
      so an assumed role yields short-lived credentials by construction (FR-026b).
- [x] **T017** `TenantCredentialResolver` — the ONE place credentials become a plugin (FR-003):
      config store → `resolveConnection` → `createPluginRegistry` → plugin. 60s in-process cache keyed
      `(tenantId, integrationId, connectionId)`, negative results cached too (D5/FR-010/FR-034).
- [x] **T018** `TenantPluginRegistry extends PluginRegistry` — `invoke()` resolves per tenant;
      `list()` **throws**; `listFor(tenantId)` is the per-org capability listing (D1).
- [x] **T019** `TenantSignalsModule` exporting the `PluginRegistry` token; `SignalsModule` and
      `DashboardsModule` import it and **stop** calling `createPluginRegistry(config.aws, …)`.
- [x] **T020** `SignalsService.listPlugins(tenantId)`; controller passes the resolved tenant;
      `SloDefinitionsService.create` uses `listFor` (FR-033).
- [x] **T021** `SignalsService.invoke` accepts/forwards `connectionId`; controller accepts it in the
      invoke body; audit metadata records it (FR-020).
- [x] **T022** [P] Unit tests: resolver cache hit/miss/expiry/rotation; no cross-tenant hit; the four
      resolutions surfacing as the documented `partial` envelopes.
- [x] **T023** **Outbound-boundary isolation test** (D12/SC-001/SC-011/SC-015): two orgs → two
      endpoints; one org → two AWS connections → two accounts; one keys + one role.
- [x] **T024** [P] SC-010 regression test: assert the five named paths reach a per-org registry with
      **no per-path wiring** — i.e. that each injects `PluginRegistry` and passes a real tenant.

## Phase 4 — Datadog unification (FR-009)

- [x] **T025** Build the Datadog plugin from the tenant's `datadog` connection; derive `apiBase` from
      the wizard's `site` so existing rows keep working with no re-entry (D8).
- [x] **T026** Delete `AppConfigService.datadog` and `DATADOG_API_BASE/API_KEY/APP_KEY` from the schema.
- [x] **T027** [P] Test: a pre-046 Datadog row (no `site`, `connection_id='default'`) resolves (SC-012).

## Phase 5 — Capability token & the sandbox (FR-030, 035–041)

- [x] **T028** `WIDGET_TOKEN_SECRET` config; the module refuses to construct without it outside tests.
- [x] **T029** `WidgetTokenService` — mint/verify per contracts/widget-capability-token.md; fixed
      algorithm, constant-time compare, audience binding.
- [x] **T030** `Scope.connectionId?` on the durable descriptor (FR-035); `DashboardsEngine` writes it
      at build time and surfaces the resolved connection in the render response (FR-042b, API level).
- [x] **T031** `POST /widget-data` — token-only scope, throttled, audited; the documented status table.
- [x] **T032** `CapabilityTokenDataProxy` in `sandbox-worker`; **remove** `PluginRegistry`,
      `createPluginRegistry` and the credential-bearing `AppConfigService` use from that app (FR-040).
- [x] **T033** [P] Tests: org-A token cannot fetch org-B (SC-022); out-of-scope resource refused;
      expired/mis-audienced refused identically; removed connection → `409` (SC-024).
- [x] **T034** [P] **Structural** test that `apps/sandbox-worker` source contains no AWS/Datadog SDK
      import, no `PluginRegistry`, no Prisma and no credential field (SC-021).

## Phase 6 — Agent inference (FR-042)

- [x] **T035** `inferConnection(context, connections)` — pure, fail-closed, records evidence (D11).
- [x] **T036** [P] Tests: one match resolves; two equally-matching → unresolved/ambiguous; none →
      unresolved. Never a pick (SC-026).

## Phase 7 — The demo stops being a special case (US3)

- [x] **T037** `config.demoAws` → `config.demoSandbox`; same `DEMO_AWS_*` env names (D6).
- [x] **T038** `DemoSeedService` seeds an ordinary `aws` connection at the sandbox with
      `provenance:'starter-sandbox'`, best-effort (FR-013/FR-015); `plantCtfFlags` uses it.
- [x] **T039** [P] Test: seeding failure still creates the organization; the seeded connection is an
      ordinary connection with no read-path branch.

## Phase 8 — Proving the bans

- [x] **T040** **Static** test (SC-002/SC-013): no signals/integrations source reads
      `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`/`DATADOG_*` from the environment, and no
      `createPluginRegistry` caller passes environment-derived credentials.
- [x] **T041** **Static** test (SC-006/FR-016): no `config.demoAws`, no `DEMO_PLUGIN_REGISTRY`, no
      `isSynthetic` anywhere in the tree.
- [x] **T042** Full verification run: `typecheck` + `test` with `--skip-nx-cache`.

## Deliberately NOT done

- [ ] **T043** Paint the resolved connection label in the React widget chrome (FR-042b's pixels).
      `apps/web` is owned by a concurrent feature; the API contract carries the label.
- [ ] **T044** Apply `0022` to the live `dev` database and re-verify there. Needs an operator.
- [ ] **T045** SC-005's recorded latency measurement at incident read frequency. Needs a populated
      environment; the cache bound is unit-tested, the wall-clock number is not measured.
