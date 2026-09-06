# Tasks: Pluggable Core

**Input**: Design documents from `specs/20260906-202137-pluggable-core/`
**Prerequisites**: plan.md, spec.md, research.md (R1 to R26 plus the senior design review record),
data-model.md, contracts/ (plugin-contract, config-selectors, phase-0 to phase-3 ports),
quickstart.md.

**Tests**: required by the spec (FR-005 conformance suites, FR-007 guard spec, SC-001 default
proof), so every port has test tasks. Unit tests run in each project's Jest; production
implementations run their conformance suite in `apps/core-api/test/integration/*.integration-spec.ts`.

**Organization**: one phase per user story; each user story is one pull request to `dev`
(clarified 2026-09-06). US1 is Phase-0 PR, US2 is Phase-1 PR, US3 and US4 together are the
Phase-2 PR, US5 is the Phase-3 PR. Every task names the files it touches. `[P]` marks tasks that
touch different files and can run in parallel with their neighbours.

## Format: `[ID] [P?] [Story] Description`

## Path Conventions

Nx + pnpm monorepo: NestJS apps under `apps/`, pure libs under `libs/`. Ports live in the lib
that owns the concern; tokens, resolvers and production implementations that need Nest services
live in `apps/core-api/src/<area>/`. In-memory implementations live with the port.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: the helpers every port task uses.

- [x] T001 Add `Expect`/`Equal` type-assertion helpers in `libs/testing/src/type-assert.ts` and export from `libs/testing/src/index.ts` (research R20, review F25)
- [x] T002 [P] Add `assertNotProduction(name)` helper (throws when `NODE_ENV === 'production'`, the `libs/cxi/src/in-memory-driver.ts:27-29` rule) in `libs/config/src/not-production.ts` and export from `libs/config/src/index.ts`
- [x] T003 [P] Export the `BackgroundRole` union type from `libs/config/src/app-config.service.ts` (today inline at `:650`) via `libs/config/src/index.ts` (review F18)
- [x] T004 [P] Create the guard spec skeleton `apps/core-api/src/ports-injected-by-token.spec.ts` with an empty `PORTS` table `{ token, concrete: string[], allow: string[] }[]` and the source scan from `apps/core-api/src/diagnosis/diagnosis-launcher-only.spec.ts` (contract plugin-contract §8)
- [x] T005 [P] Create `apps/core-api/src/selectors-default.spec.ts` with two tables: `DEFAULTS` (empty env → the resolver returns the pre-feature class) and `REJECTS` (unknown value, recognized-but-unavailable value, missing companion → the resolver throws naming the variable and accepted values; SC-006) (contract plugin-contract §8)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: the contract document and the config plumbing every story extends.

- [x] T006 Copy `specs/20260906-202137-pluggable-core/contracts/plugin-contract.md` to `docs/architecture/plugin-contract.md` and link it from `docs/architecture/pluggability-map.md` section 2
- [x] T007 Add a `selectors` section marker in `libs/config/src/config.schema.ts` (comment block after `DIAGNOSIS_EXECUTION` at `:449`) and a `selectors` getter group in `libs/config/src/app-config.service.ts`, so each story adds its enum and getter in one place
- [x] T008 [P] Add `docs/architecture/pluggability-map.md` a "Shipped state" column note per phase (FR-012) so each story's checkpoint task edits one table

**Checkpoint**: helpers, guard spec skeleton, selectors-default spec skeleton and the contract doc exist; `pnpm nx run-many -t typecheck` green.

---

## Phase 3: User Story 1 - One plugin contract, proven on the cheapest components (Priority: P1) 🎯 MVP

**Goal**: MailTransport, ModelProvider, BillingProvider, single SecretsModule with an OpenBao
`vault` arm, dead CQRS removed; contract proven end to end. This is the Phase-0 PR.

**Independent Test**: deploy with no config change and confirm SMTP mail, default local model,
same secrets, all tests green; then `MAIL_TRANSPORT=memory`, `MODEL_PROVIDER=memory`,
`INTEGRATION_SECRETS_BACKEND=vault` against a dev-mode OpenBao each boot and pass conformance.

### Selectors

- [x] T009 [US1] Add `MAIL_TRANSPORT`, `MODEL_PROVIDER` (+ `LANDFALL_AGENT_PROVIDER` alias transform that fails when both are set to different values), `BILLING_PROVIDER`, `VAULT_ADDR`, `VAULT_TOKEN`, `VAULT_KV_MOUNT`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `OPENAI_COMPAT_BASE_URL`, `OPENAI_COMPAT_API_KEY`, `OPENAI_COMPAT_MODEL` to `libs/config/src/config.schema.ts` and typed getters to `libs/config/src/app-config.service.ts` (contracts/config-selectors.md, research R3)
- [x] T010 [US1] Add a shared `resolveModelProviderName(env)` helper in `libs/config/src/model-provider-name.ts` (reads `MODEL_PROVIDER ?? LANDFALL_AGENT_PROVIDER`) and switch `libs/diagnosis-agent/smoke-provider.mjs:10`, `libs/diagnosis-agent/local-harness/bootstrap.ts:131`, `libs/org-memory/scripts/backfill-embeddings.ts:44`, `apps/core-api/src/org-memory/org-memory-embedding.provider.ts:114` to it (research R3, review F15)

### MailTransport

- [x] T011 [P] [US1] Create `apps/core-api/src/mail/mail-transport.port.ts` (abstract class with `name`, `from`, `capabilities()`, `send(to, email)`, `MailTransportRejectedError`) per contracts/phase-0-ports.md
- [x] T012 [P] [US1] Create `apps/core-api/src/mail/smtp-mail-transport.ts` moving the `nodemailer` `createTransport` call and `MAIL_FROM` from `apps/core-api/src/onboarding/mailer.service.ts:7,29`
- [x] T013 [P] [US1] Create `apps/core-api/src/mail/in-memory-mail-transport.ts` (records `sent`, calls `assertNotProduction`)
- [x] T014 [US1] Create `apps/core-api/src/mail/resolve-mail-transport.ts` and `apps/core-api/src/mail/mail.module.ts` (`{ provide: MailTransport, useFactory: resolveMailTransport, inject: [AppConfigService] }`, exported)
- [x] T015 [US1] Refactor `apps/core-api/src/onboarding/mailer.service.ts` to inject `MailTransport` and delegate; keep its public `send` signature so its 14 importers are untouched; import `MailModule` where `MailerService` is provided
- [x] T016 [P] [US1] Write `apps/core-api/src/mail/conformance/mail-transport-conformance.ts` and run it in `apps/core-api/src/mail/in-memory-mail-transport.spec.ts` and `apps/core-api/test/integration/smtp-mail-transport-conformance.integration-spec.ts` (MailHog container already in the integration stack)

### ModelProvider (split CJS/ESM, research R5)

- [x] T017 [P] [US1] Declare `ModelProviderConfig` and `ModelProviderName` in `libs/diagnosis-agent/src/model-provider.d.mts`
- [x] T018 [US1] Refactor `libs/diagnosis-agent/src/model.mjs` so `buildModel(config)` takes a `ModelProviderConfig` and contains no `process.env` read; branches `ollama`, `bedrock` (keep the LocalStack env scrub), `openai-compatible`, `anthropic` (Strands `AnthropicModel`), `memory` (scripted `Model` in `libs/diagnosis-agent/src/providers/memory-model.mjs`)
- [x] T019 [P] [US1] Add `@anthropic-ai/sdk` `^0.109.1` to `libs/diagnosis-agent/package.json` and run `pnpm install` (review F9)
- [x] T020 [US1] Create `apps/core-api/src/diagnosis/model-provider.token.ts` (`MODEL_PROVIDER = Symbol`) and `apps/core-api/src/diagnosis/resolve-model-provider.ts` owning the single `{ name, modelId, label, baseUrl, apiKeyRef, maxTokens }` table; bind in `apps/core-api/src/diagnosis/diagnosis.module.ts`
- [x] T021 [US1] Delete the duplicated default-model table at `apps/core-api/src/diagnosis/diagnosis.service.ts:44-68`; read `name`/`modelLabel()` from `MODEL_PROVIDER` at `:59` and `:288`; pass `config` to `engine.buildModel(config)` at `:641`; same in `apps/core-api/src/diagnosis/chat-reaction.service.ts:443`
- [x] T022 [US1] Update callers that build a model outside NestJS to pass a config: `libs/diagnosis-agent/smoke.mjs`, `smoke-provider.mjs`, `live-session.mjs`, `eval.mjs`, `local-harness/bootstrap.ts`
- [x] T023 [US1] Rewrite `apps/core-api/src/diagnosis/agent-model-label.spec.ts` to assert `resolve-model-provider.ts` is the only label table and that `libs/diagnosis-agent/src/model.mjs` contains no `process.env` read
- [x] T024 [P] [US1] Write `libs/diagnosis-agent/test/model-provider.conformance.test.mjs` (node test runner, per existing lib convention): every provider name builds a `Model` with `stream`; `memory` replays a scripted tool call

### BillingProvider (port only, no behaviour change: constitution billing freeze)

- [x] T025 [P] [US1] Create `apps/core-api/src/billing/billing-provider.port.ts` (abstract class: `ensureCustomer`, `changeSubscription`, `createPortalSession`, `constructWebhookEvent`, `capabilities()`) with provider-neutral input types aliasing the existing `StripeCustomerInput`/`StripeSubscriptionInput`/`StripePlanInput` from `apps/core-api/src/billing/stripe.service.ts:6-19`
- [x] T026 [US1] Make `StripeService` (`stripe.service.ts:36`) extend `BillingProvider`; add `apps/core-api/src/billing/in-memory-billing-provider.ts`; add `apps/core-api/src/billing/resolve-billing-provider.ts`; bind `{ provide: BillingProvider, useFactory }` in `apps/core-api/src/billing/billing.module.ts`; switch the 4 importers of `StripeService` to `BillingProvider`
- [x] T027 [P] [US1] Write `apps/core-api/src/billing/billing-provider.conformance.spec.ts` against the in-memory provider (best-effort semantics: never throws to callers)

### Secrets: one module, OpenBao `vault` arm (research R7)

- [x] T028 [US1] Create `apps/core-api/src/secrets/resolve-secrets-backend.ts` (moved from `apps/core-api/src/integrations/integrations.module.ts:24-34`) and `apps/core-api/src/secrets/secrets.module.ts` providing and exporting `SecretsBackend` once
- [x] T029 [US1] Remove the duplicated factories from `apps/core-api/src/integrations/integrations.module.ts:24-34,69` and `apps/core-api/src/tenant-idp/tenant-idp.module.ts:46-56,130-134`; import `SecretsModule` in both
- [x] T030 [P] [US1] Create `apps/core-api/src/secrets/vault-secrets-backend.ts` (KV v2 over `fetch`: `POST/GET /v1/<mount>/data/landfall/<ref>`, `DELETE /v1/<mount>/metadata/landfall/<ref>`, 404 → `null`), wired as the `vault` arm requiring `VAULT_ADDR` and `VAULT_TOKEN`
- [x] T031 [P] [US1] Add an OpenBao Testcontainer (`openbao/openbao`, `server -dev`, root token) to `libs/testing/src/containers.ts` and write `apps/core-api/test/integration/vault-secrets-backend-conformance.integration-spec.ts` reusing the existing secrets conformance battery
- [x] T032 [P] [US1] Add a `pnpm dev:up` compose entry for OpenBao in `docker-compose.dev.yml` (dev mode, port 8200) and document in `specs/20260906-202137-pluggable-core/quickstart.md`

### Dead CQRS removal (research R8)

- [x] T033 [US1] Delete `libs/events/src/projection-base.ts`; remove `CqrsModule` from `libs/events/src/events.module.ts:19-21`; remove the `@nestjs/cqrs` re-exports at `libs/events/src/index.ts:17,22`; remove `@nestjs/cqrs` from `libs/events/package.json:9` and root lockfile via `pnpm install`

### Guard, defaults, docs, checkpoint

- [x] T034 [US1] Register Phase-0 ports in `apps/core-api/src/ports-injected-by-token.spec.ts` (`MailTransport`/`SmtpMailTransport`, `MODEL_PROVIDER`, `BillingProvider`/`StripeService`, `SecretsBackend`/`AwsSecretsManagerBackend`/`VaultSecretsBackend`) with allow-lists limited to each module and resolver file
- [x] T035 [US1] Add Phase-0 rows to `apps/core-api/src/selectors-default.spec.ts`: `DEFAULTS` (`smtp`, `ollama`, `stripe`, `aws`) and `REJECTS` (`MAIL_TRANSPORT=bogus`, `MODEL_PROVIDER=anthropic` without `ANTHROPIC_API_KEY`, `INTEGRATION_SECRETS_BACKEND=vault` without `VAULT_ADDR`, `MODEL_PROVIDER` and `LANDFALL_AGENT_PROVIDER` set to different values)
- [x] T036 [P] [US1] Update `docs/architecture/pluggability-map.md` grades for mail, model provider, billing, secrets, event store row (CQRS removed)
- [x] T037 [US1] Checkpoint: `pnpm nx affected -t lint,typecheck,test`; run `apps/core-api` integration suites `smtp-mail-transport-conformance` and `vault-secrets-backend-conformance` one at a time; boot `core-api` with `MAIL_TRANSPORT=memory MODEL_PROVIDER=memory`; open PR "feat(pluggable-core): plugin contract and Phase 0 ports" to `dev` (merge is the operator's call: `dev` deploys to production) — done: draft PR #2188 from branch `pluggable-core/phase-0`

**Checkpoint**: US1 fully functional and mergeable on its own.

---

## Phase 4: User Story 2 - Shared plumbing behind ports (Priority: P2)

**Goal**: `libs/kv` triad, `EventBus` port, `ScheduledJobsModule` with structural single-owner,
entrypoint bootstrap, `WidgetExecutor` with the sandbox worker's missing routes, typed
`AgentPorts`. This is the Phase-1 PR.

**Independent Test**: full unit suite green with `KV_STORE=memory EVENT_BUS=memory`; two worker
processes owning `sweeps` run each job once; `WIDGET_EXECUTOR=sandbox-worker` renders identically.

### Selectors

- [x] T038 [US2] Add `KV_STORE`, `EVENT_BUS`, `WIDGET_EXECUTOR`, `SANDBOX_WORKER_URL`, `SANDBOX_WORKER_TOKEN`, `WIDGET_DATA_ENDPOINT` to `libs/config/src/config.schema.ts` and getters to `libs/config/src/app-config.service.ts`; read `WIDGET_DATA_ENDPOINT` through config in `apps/sandbox-worker/src/sandbox/sandbox.service.ts:70`

### libs/kv (research R9)

- [x] T039 [US2] Scaffold `libs/kv` by copying `libs/cxi`'s `package.json`, `project.json`, `jest.config.ts`, `tsconfig.json`, `tsconfig.lib.json`, `tsconfig.spec.json`; add `@landfall/kv` to `tsconfig.base.json` paths, `apps/core-api/package.json` (`workspace:*`), `apps/core-api/jest.integration.config.ts` `moduleNameMapper`; `pnpm install`
- [x] T040 [P] [US2] Create `libs/kv/src/ports.ts` (`KeyValueStore`, `DistributedLock`, `LockHandle`, `PubSub`, tokens `KV_STORE`, `DISTRIBUTED_LOCK`, `PUB_SUB`) and `libs/kv/src/index.ts`
- [x] T041 [P] [US2] Create `libs/kv/src/in-memory/{kv.ts,lock.ts,pubsub.ts}` (TTL by timers, compare-and-delete release, `assertNotProduction`)
- [x] T042 [P] [US2] Write `libs/kv/conformance/kv-conformance.ts` (TTL expiry, atomic incr under concurrency, lock mutual exclusion across two instances, stale-token release no-op, pub/sub fan-out) and `libs/kv/test/in-memory.conformance.spec.ts`
- [x] T043 [US2] Create `apps/core-api/src/kv/redis-client.provider.ts` (`REDIS_CLIENT` token, one lazy-connect fail-open `ioredis` client per process, error listener logged once per outage) and `apps/core-api/src/kv/{redis-kv.ts,redis-lock.ts,redis-pubsub.ts}`; move `TRY_ACQUIRE_SCRIPT` from `apps/core-api/src/diagnosis/shared-rate-window.ts:41` into `redis-lock.ts` and `INCREMENT_SCRIPT` from `apps/core-api/src/rate-limit/redis-throttler-storage.ts:87` into `redis-kv.ts`
- [x] T044 [US2] Create `apps/core-api/src/kv/resolve-kv.ts` and `apps/core-api/src/kv/kv.module.ts` (`@Global()`, binds the three tokens and `REDIS_CLIENT` by `KV_STORE`)
- [x] T045 [US2] Migrate the 15 `new Redis(` sites to the ports or `REDIS_CLIENT`: `tenant-idp/sign-in-state.store.ts:55`, `artifacts/artifacts.service.ts:126`, `health/redis-readiness.ts:35`, `edge/postgres-context-driver.ts:82`, `edge/edge-shortlink.store.ts:43`, `selfmon/selfmon-reconcile.service.ts:104`, `voice/voice-retention.service.ts:70`, `slo/slo-burn-rate.cache.ts:70`, `rate-limit/redis-throttler-storage.ts`, `diagnosis/shared-rate-window.ts`, and the raw-client keepers `realtime/redis-io.adapter.ts:44`, `main.ts:207`, `worker.main.ts:35`, `trigger-ingest.main.ts:49`, `edge/cxi-grpc-server.main.ts:102` (obtain the client from `REDIS_CLIENT`)
- [x] T046 [US2] Make `RedisThrottlerStorage` a provider built on `KeyValueStore` and replace the four `new RedisThrottlerStorage(config)` sites at `app.module.ts:105`, `ingest/ingest-app.module.ts:39`, `realtime/gateway-app.module.ts:43`, `worker/worker-app.module.ts:56`
- [x] T047 [P] [US2] Write `apps/core-api/test/integration/redis-kv-conformance.integration-spec.ts` running the kv conformance against the Redis implementations

### EventBus (research R10)

- [x] T048 [P] [US2] Create `libs/events/src/event-bus.ts` (`EventBus` interface, `EVENT_BUS` token) and `libs/events/src/in-memory-event-bus.ts` (durable-name resume semantics, `assertNotProduction`); export from `libs/events/src/index.ts`
- [x] T049 [US2] Make `NatsEventBus` (`libs/events/src/nats-event-bus.ts:58`) implement `EventBus`; add `libs/events/src/resolve-event-bus.ts`; bind `EVENT_BUS` in `libs/events/src/events.module.ts` by `EVENT_BUS` selector; keep `OutboxService` publishing through the port
- [x] T050 [US2] Switch the 18 non-spec `NatsEventBus` importers to `@Inject(EVENT_BUS) bus: EventBus` (list via `grep -rl "NatsEventBus" apps libs --include='*.ts' | grep -v spec`)
- [x] T051 [P] [US2] Write `libs/events/conformance/event-bus-conformance.ts`, `libs/events/test/in-memory-event-bus.conformance.spec.ts`, and `apps/core-api/test/integration/nats-event-bus-conformance.integration-spec.ts`

### Scheduled jobs (research R11)

- [x] T052 [P] [US2] Add `@landfall/config` and `@nestjs/schedule` to `libs/observability/package.json`; create `libs/observability/src/schedule/{scheduled-job.ts,decorator.ts,registry.ts,index.ts}` (`ScheduledJob`, `@ScheduledJobProvider()`, `ScheduledJobRegistry` using `DiscoveryService`, `SchedulerRegistry.addCronJob`, `runsBackgroundRole`, `DistributedLock`, per-job state)
- [x] T053 [US2] Create `apps/core-api/src/jobs/scheduled-jobs.module.ts` (imports `ScheduleModule.forRoot()` once, `DiscoveryModule`, provides the registry) and `apps/core-api/src/health/jobs.controller.ts` (`GET /health/jobs`); import `ScheduledJobsModule` in `apps/core-api/src/app.module.ts` and `apps/core-api/src/worker/worker-app.module.ts` only
- [x] T054 [US2] Remove `ScheduleModule.forRoot()` from `tenant-idp.module.ts:71`, `edge/edge.module.ts:54`, `selfmon/selfmon.module.ts:35`, `voice/voice.module.ts:29`, `slo/slo.module.ts:17`, `mcp-gateway/mcp-gateway.module.ts:51`, `oncall/oncall.module.ts:41`
- [x] T055 [US2] Convert the 10 `@Cron` sites to `ScheduledJob` providers and delete their `runsBackgroundRole('sweeps')` preambles: `tenant-idp/domain-claim.service.ts:181`, `tenant-idp/cli-handoff-sweep.service.ts:35`, `edge/provisional-sweep.service.ts:70`, `selfmon/selfmon-reconcile.service.ts:149`, `voice/voice-retention.service.ts:86`, `slo/slo-evaluator.service.ts:48`, `mcp-gateway/mcp-sweep.service.ts:33`, `buzz/buzz-delivery-sweep.service.ts:36`, `oncall/escalation-sweep.service.ts:62`, `oncall/oncall-handoff-sweep.service.ts:41`
- [x] T056 [P] [US2] Write `libs/observability/test/scheduled-job-registry.spec.ts` (two registries sharing one in-memory lock, both owning `sweeps`, fire one job once; non-owner records `deferred`) and `apps/core-api/src/jobs/no-cron-outside-registry.spec.ts` (source scan: no `@Cron(` and no `ScheduleModule.forRoot()` outside `apps/core-api/src/jobs/`)

### Entrypoint bootstrap (research R12)

- [x] T057 [US2] Create `apps/core-api/src/bootstrap/bootstrap-entrypoint.ts` (telemetry init, logger, `REDIS_CLIENT`-backed emitter binding, throttler provider, health-probe `skipIf`) returning the app; rewrite `apps/core-api/src/main.ts`, `worker.main.ts`, `trigger-ingest.main.ts`, `realtime-gateway.main.ts`, `edge/cxi-grpc-server.main.ts` as declarations that still call `app.enableShutdownHooks()` then `listen()` literally (keeps `apps/core-api/test/service-entrypoints.structural.spec.ts` green)

### WidgetExecutor and sandbox routes (research R13)

- [x] T058 [P] [US2] Create `libs/dashboard-engine/src/ports/executor.ts` (`WidgetExecutor` over `ModuleManifest`, `RenderRequest`, `ExecutionResult`; `WIDGET_EXECUTOR` token) and `libs/dashboard-engine/src/executors/in-memory-executor.ts`; export from `libs/dashboard-engine/src/index.ts`
- [x] T059 [P] [US2] Add `POST /sandbox/publish` and `POST /sandbox/render` to `apps/sandbox-worker/src/sandbox/sandbox.controller.ts` routing to `SandboxService.build`/`render`, guarded by `apps/sandbox-worker/src/sandbox/worker-token.guard.ts` (bearer `SANDBOX_WORKER_TOKEN`); replace `StubCodeGenerator` at `sandbox.service.ts:54` with the published manifest path
- [x] T060 [US2] Create `apps/core-api/src/dashboards/{in-process-widget-executor.ts,sandbox-worker-widget-executor.ts,resolve-widget-executor.ts}`; make `apps/core-api/src/dashboards/dashboards.engine.ts:296` inject `WIDGET_EXECUTOR` instead of `new PanelHost`; bind in `apps/core-api/src/dashboards/dashboards.module.ts`
- [x] T061 [P] [US2] Write `libs/dashboard-engine/conformance/executor-conformance.ts` and `apps/core-api/test/integration/widget-executor-parity.integration-spec.ts` (same manifest and request give identical `ExecutionResult` in-process and via a locally started sandbox worker)

### AgentPorts (research R14)

- [x] T062 [P] [US2] Declare `AgentPorts` and `AgentContext` in `libs/diagnosis-agent/src/ports.d.mts`; add `allowJs`, `checkJs`, `src/**/*.mjs` to `libs/diagnosis-agent/tsconfig.lib.json` and run it from `libs/diagnosis-agent/project.json` typecheck; add JSDoc `@type` imports in `libs/diagnosis-agent/src/{tools.mjs,runner.mjs,answer.mjs,scenario.mjs}`
- [x] T063 [US2] Type `DiagnosisEngine` in `apps/core-api/src/diagnosis/esm-loader.ts:6-52` against `AgentPorts`/`AgentContext`; type the constructions in `apps/core-api/src/diagnosis/diagnosis.service.ts`, `chat-reaction.service.ts`, `live-data.ts:228` (`buildLiveDataPorts` return type), `verification.service.ts`

### Guard, defaults, docs, checkpoint

- [x] T064 [US2] Register Phase-1 ports in `apps/core-api/src/ports-injected-by-token.spec.ts` (`KV_STORE`/`DISTRIBUTED_LOCK`/`PUB_SUB` vs `Redis*`, `EVENT_BUS` vs `NatsEventBus`, `WIDGET_EXECUTOR` vs `InProcessWidgetExecutor`, plus a `new Redis(` scan allowing only `apps/core-api/src/kv/`); add `DEFAULTS` and `REJECTS` rows to `selectors-default.spec.ts` (`WIDGET_EXECUTOR=sandbox-worker` without `SANDBOX_WORKER_URL`)
- [x] T065 [P] [US2] Update `docs/architecture/pluggability-map.md` grades for Redis, event bus, scheduler, entrypoints, widget execution, agent ports
- [x] T066 [US2] Checkpoint: `pnpm nx affected -t lint,typecheck,test`; run integration suites `redis-kv-conformance`, `nats-event-bus-conformance`, `widget-executor-parity` one at a time; full unit suite with `KV_STORE=memory EVENT_BUS=memory`; open PR "feat(pluggable-core): plumbing ports" to `dev` stacked on Phase 0

**Checkpoint**: US2 mergeable after US1.

---

## Phase 5: User Story 3 - Replaceable organization memory (Priority: P3)

**Goal**: `MemoryStore` and `MemoryRetriever` over the repository's full surface, Postgres,
in-memory and Zep implementations, boot-time dimension check. First half of the Phase-2 PR.

**Independent Test**: `ORG_MEMORY_BACKEND=memory` closes an incident and offers the same memory
in a new one; conformance passes on postgres, memory and (with `ZEP_API_KEY`) zep.

- [ ] T067 [US3] Add `ORG_MEMORY_BACKEND`, `ZEP_API_KEY` to `libs/config/src/config.schema.ts` and getters; add `@getzep/zep-cloud` `^3.28.0` to `apps/core-api/package.json`; `pnpm install`
- [ ] T068 [P] [US3] Add `readonly dimensions: number` to `EmbeddingProvider` (`libs/org-memory/src/embedding.ts:22`); set 1024 on `BedrockEmbeddingProvider:41` and `OllamaEmbeddingProvider:82` in `apps/core-api/src/org-memory/org-memory-embedding.provider.ts`
- [ ] T069 [P] [US3] Create `libs/org-memory/src/ports.ts` (`MemoryStore` with the 12 store methods, `MemoryRetriever` with `findRelevant`, `findRelevantByEmbedding`, `summary`, `indexEntry`; `MemoryCapabilities`; `MemoryBackendMismatchError`, `MemoryAdmissionError`; tokens `MEMORY_STORE`, `MEMORY_RETRIEVER`) and export from `libs/org-memory/src/index.ts`
- [ ] T070 [P] [US3] Create `libs/org-memory/src/in-memory/{store.ts,retriever.ts}` (lexical-only retrieval, `embeddingDimensions: null`, `assertNotProduction`)
- [ ] T071 [P] [US3] Create `libs/org-memory/src/admission-guard.ts`: a wrapper applied to every store's `applyWrite` that rejects entries whose `sourceClaimSeq` is not in the caller-supplied admitted set with `MemoryAdmissionError` (contracts/phase-2-ports.md)
- [ ] T072 [US3] Split `apps/core-api/src/org-memory/org-memory.repository.ts` into `postgres-memory-store.ts` (methods at `:139,:168,:204,:218,:325,:456,:481,:502,:558` plus `getById`, `recordCitation`, `downgrade`) and `postgres-memory-retriever.ts` (`:245-269` search, `:126` embedding update); keep `OrgMemoryRepository` as a thin facade for one release or delete it once all 8 injectors are moved
- [ ] T073 [US3] Create `apps/core-api/src/org-memory/zep/{zep-memory-store.ts,zep-memory-retriever.ts,zep-mapping.ts}` (`graphId = 'landfall-' + tenantId`, `graph.add` JSON episodes with `createdAt`, `graph.search` scope `edges` mapping `valid_at`/`invalid_at`; `embeddingDimensions: null`, `temporal: true`, `extractsItself: true`)
- [ ] T074 [US3] Create `apps/core-api/src/org-memory/resolve-memory-backend.ts` (selector, `ZEP_API_KEY` companion, dimension check against `EMBEDDING_PROVIDER.dimensions`) and bind both tokens in `apps/core-api/src/org-memory/org-memory.module.ts:43` area
- [ ] T075 [US3] Move the 8 injectors of `OrgMemoryRepository` to the tokens: `org-memory-read.service.ts`, `org-memory-extraction.service.ts`, `org-memory-downgrade.service.ts`, `org-memory-backfill.service.ts`, `org-memory-admin.controller.ts`, `org-memory-summary.controller.ts`, `apps/core-api/src/diagnosis/diagnosis.service.ts:522`, `apps/core-api/src/mcp-gateway/incident-reader.ts`
- [ ] T076 [P] [US3] Write `libs/org-memory/conformance/memory-conformance.ts` (applyWrite/getById, listVisible excludes downgraded and deleted, createManual/correct/delete transitions, citations, findRelevant own subject, degraded lexical on embed failure, tenant isolation, admission rejection) and `libs/org-memory/test/in-memory.conformance.spec.ts`
- [ ] T077 [P] [US3] Write `apps/core-api/test/integration/postgres-memory-conformance.integration-spec.ts` and `apps/core-api/test/integration/zep-memory-conformance.integration-spec.ts` (the latter `describe.skip` unless `ZEP_API_KEY` is set) plus `apps/core-api/src/org-memory/zep/zep-mapping.spec.ts` on a recorded fixture `apps/core-api/src/org-memory/zep/fixtures/graph-search.json`
- [ ] T078 [US3] Register memory ports in `apps/core-api/src/ports-injected-by-token.spec.ts` and `selectors-default.spec.ts` (`DEFAULTS`: `postgres`; `REJECTS`: `zep` without `ZEP_API_KEY`, dimension mismatch); update `docs/architecture/pluggability-map.md` sections 3.1 and 5; add the Zep and Graphiti note from research R15 to `apps/docs/src/pages/architecture/OrgMemory.tsx`

**Checkpoint**: memory conformance passes on three backends; default behaviour unchanged.

---

## Phase 6: User Story 4 - Integrations that land on registries, not switch statements (Priority: P4)

**Goal**: `SourcePluginFactory` registry, generic MCP source with full Definition of Done,
`TriggerProvider` registry with the vocabulary unified, `OnCallProvider`, capability ports, Teams
and Telegram sends. Second half of the Phase-2 PR.

**Independent Test**: a fake source, a fake trigger and a fake on-call provider each land with one
new file plus one registration; the MCP fixture server's read-only tools appear in the catalog.

### Telemetry source factories and MCP source (research R16)

- [ ] T079 [US4] Add `@modelcontextprotocol/sdk` `1.29.0` and `zod` `^3.25` to `libs/signals/package.json`; create `libs/signals/src/plugins/mcp/mcp-sdk.d.ts` ambient declarations for `client/index` and `client/streamableHttp` (pattern: `apps/core-api/src/mcp-gateway/mcp-sdk.d.ts`); `pnpm install`
- [ ] T080 [P] [US4] Create `libs/signals/src/plugins/factory.ts` (`SourcePluginFactory`, `FactoryDeps`) and `libs/signals/src/registry/factory-registry.ts` (`SourcePluginFactoryRegistry`, duplicate id throws); export from `libs/signals/src/index.ts`
- [ ] T081 [US4] Add a `factory.ts` next to each of the nine plugins under `libs/signals/src/plugins/{cloudwatch,datadog,coralogix,github,sentry,prometheus,loki,grafana,buzz}/` carrying the credential schema and `buildFrom` moved from `apps/core-api/src/signals/tenant-credential-resolver.ts:387-533` and `libs/signals/src/proxy/proxy.ts:103-112`
- [ ] T082 [US4] Reduce `apps/core-api/src/signals/tenant-credential-resolver.ts` and `libs/signals/src/proxy/proxy.ts` to `registry.get(source).buildFrom(config, secrets, deps)`; register the nine factories in `apps/core-api/src/signals/tenant-signals.module.ts`; keep `apps/core-api/src/signals/sc010-no-bespoke-wiring.spec.ts` green
- [ ] T083 [P] [US4] Create `libs/signals/src/plugins/mcp/{mcp-source-plugin.ts,factory.ts}` (`Client` + `StreamableHTTPClientTransport`, `tools/list` filtered to `annotations.readOnlyHint === true` with excluded tools logged, `tools/call` passthrough, errors → `partial: true`)
- [ ] T084 [P] [US4] Create `libs/integrations/src/mcp-server-adapter.ts` (id `mcp-server`, capability `telemetry`, fields `url`, `bearerToken` secret, `label`, `docsPath: 'integrations/mcp-server'`, `verify` = `initialize` + `tools/list`) and register it in `apps/core-api/src/integrations/integrations.service.ts:138-189`
- [ ] T085 [US4] Record a read-only `tools/list` + `tools/call` capture from a locally run `mcp-grafana` (Docker, against the local Grafana from `pnpm dev:up`) into `libs/signals/test/fixtures/mcp/mcp-grafana-capture.json`; write the replay server `libs/signals/test/fixtures/mcp/fixture-server.ts` and an Nx target `signals:mcp-fixture-server` in `libs/signals/project.json`
- [ ] T086 [P] [US4] Write `libs/signals/test/mcp-source-plugin.spec.ts` against the fixture server (read-only filtering, unannotated tool excluded, catalog shape) and add the MCP source to the existing catalog integration test `apps/core-api/test/integration/signals-catalog.integration-spec.ts` if present, else create it
- [ ] T087 [P] [US4] Docs: create `apps/docs/src/pages/integrations/McpServer.tsx`, add the `/integrations/mcp-server` route and `nav.ts` entry and `DocsIndex` card (pattern: `apps/docs/src/pages/integrations/Coralogix.tsx`); add screenshot placeholders with alt text listing the frames the operator must capture; update `apps/docs/src/pages/architecture/Integrations.tsx` with the factory registry and MCP source; add a "Triggering Integrations" subsection stating MCP servers are read-only sources (not applicable) with the reason
- [ ] T088 [P] [US4] Add a `ProviderLogo` icon entry for `mcp-server` in `apps/web/src/features/integrations/ProviderLogo.tsx:72`

### Trigger providers (research R17)

- [ ] T089 [P] [US4] Create `libs/triggers/src/provider.ts` (`TriggerProvider`, `TriggerAuth`) and export; make `libs/triggers/src/types.ts:5` re-export `TriggerSource` from `@landfall/contracts`
- [ ] T090 [US4] Widen `TriggerSourceSchema` at `libs/contracts/src/trigger-events.ts:64` with `grafana`; rewrite `libs/contracts/test/trigger-events.spec.ts:40-61` to assert the enum equals the registered provider ids (import the id list from a new `libs/contracts/src/trigger-sources.ts`)
- [ ] T091 [US4] Create `apps/core-api/src/triggers/providers/{datadog,cloudwatch,coralogix,sentry,pagerduty,opsgenie,alertmanager,github,buzz,grafana}.provider.ts` moving each `normalizeX`/`isX` from `apps/core-api/src/triggers/normalize.ts` and each `resolve.ts:131-293` arm, with `auth`, `maxBodyBytes` (from the matching `*-body-limit.ts`), `severity`; create `apps/core-api/src/triggers/registry.ts`
- [ ] T092 [US4] Create `apps/core-api/src/triggers/trigger-webhook.guard.ts` (dispatch on `auth.mode`: `hmac-sha256` from `pagerduty-signature.guard.ts`/`github-webhook-signature.guard.ts`, `shared-header` from `opsgenie-webhook.guard.ts`/`alertmanager-webhook.guard.ts`/`buzz-webhook.guard.ts`, `ingest-token` from `ingest-token.guard.ts`), `trigger-body-limit.ts`, and `triggers-provider.controller.ts` (`POST /triggers/:provider`); make the existing per-provider controllers delegate to the registry; leave `slack-signature.guard.ts` untouched
- [ ] T093 [US4] Add `handle /triggers/*` routed to `trigger-ingest:3012` **below** the `/triggers/slack/*` entry in `deploy/aws/modules/app_instance/templates/Caddyfile.tftpl:104-197` (Terraform apply is the operator's, per CLAUDE.md)
- [ ] T094 [P] [US4] Write `apps/core-api/src/triggers/providers/providers.spec.ts` replaying every existing trigger fixture through the registry (same incident, entity and severity as before) and `apps/core-api/src/triggers/trigger-webhook.guard.spec.ts` for the three auth modes

### On-call provider and capability ports (research R18)

- [ ] T095 [P] [US4] Create `libs/integrations/src/oncall-provider.ts` (`OnCallProvider` over `OnCallQuery`/`ScheduleQuery`/`EscalationPolicyQuery` from `pagerduty-adapter.ts:29`) and `libs/integrations/src/capability-ports.ts` (`OnCallReadPort`, `ChatPort`, `RelayPort`)
- [ ] T096 [US4] Create `apps/core-api/src/oncall/{oncall-provider.token.ts,pagerduty-oncall-provider.ts,in-memory-oncall-provider.ts,resolve-oncall-provider.ts}`; add `ONCALL_PROVIDER` to config; change `EscalationChainSource` at `libs/oncall/src/types.ts:192` to `'provider-policy'` with `providerId` in provenance; switch `apps/core-api/src/oncall/oncall.service.ts:145,251,265,286` to the port
- [ ] T097 [US4] Replace the provider-named methods at `apps/core-api/src/integrations/integrations.service.ts:657-800` with `onCallReadPort(slug)`, `chatPort(slug, providerId)`, `relayPort(slug)` resolved from the registry by `Capability`; update their callers (`oncall.service.ts`, `comms.service.ts`, `buzz/*`)
- [ ] T098 [P] [US4] Add `sendMessage` to `libs/integrations/src/teams-adapter.ts` (incoming-webhook URL field, Adaptive Card payload) and `libs/integrations/src/telegram-adapter.ts` (Bot API `sendMessage`, bot token + chat id fields), `lookupUser`/`ensureChannel` unsupported in `capabilities()`
- [ ] T099 [US4] Create `libs/comms/src/{teams-comms-adapter.ts,telegram-comms-adapter.ts}` over `ChatPort`; add `channelKinds()` to `CommsAdapter` (`libs/comms/src/adapter.ts:27`) and prefer it in `selectAdapter` (`:33`); add both to `CommsService.adaptersFor` (`apps/core-api/src/comms/comms.service.ts:81-95`)
- [ ] T100 [P] [US4] Write `libs/comms/test/teams-telegram-adapters.spec.ts` (send goes through `canSend` gate; unapproved never sends), `apps/core-api/src/oncall/oncall-provider.conformance.spec.ts` against the in-memory provider, and a case in `apps/core-api/src/integrations/capability-ports.spec.ts` where a tenant's configured provider is missing: the request fails with a clear error and the process-level default is not used

### Guard, defaults, docs, checkpoint

- [ ] T101 [US4] Register Phase-2 ports in `apps/core-api/src/ports-injected-by-token.spec.ts` (`ONCALL_PROVIDER`, `MEMORY_*`, factory registry vs concrete plugin classes outside `libs/signals/src/plugins/*/factory.ts`) and `selectors-default.spec.ts` (`DEFAULTS` and `REJECTS` rows for `ONCALL_PROVIDER`)
- [ ] T102 [P] [US4] Update `docs/architecture/pluggability-map.md` grades for org memory, telemetry sources, trigger pipeline, on-call, integration capabilities, comms
- [ ] T103 [US4] Checkpoint: `pnpm nx affected -t lint,typecheck,test`; integration suites `postgres-memory-conformance`, `signals-catalog`, trigger fixtures; boot with `ORG_MEMORY_BACKEND=memory`; open PR "feat(pluggable-core): memory, sources, triggers, on-call" to `dev` stacked on Phase 1; list the operator-owed items (docs screenshots for the MCP page, Caddy apply, Zep key for the live test)

**Checkpoint**: US3 + US4 mergeable after US2.

---

## Phase 7: User Story 5 - Long-lived contracts others build on (Priority: P5)

**Goal**: `WidgetTypePlugin`, propose-only `RemediationAdapter`, `Authorizer`, `AuditSink`,
OpenFeature flags, `WorkflowRunner`. This is the Phase-3 PR.

**Independent Test**: a fixture widget type registers and renders; the remediation shape test
fails on any execute member; permission tests pass on the in-memory authorizer; a flag toggles
per tenant.

- [ ] T104 [US5] Add `AUTHORIZER`, `AUDIT_SINK`, `AUDIT_SINK_FANOUT`, `FEATURE_FLAGS_PROVIDER`, `FLAGD_HOST`, `FLAGD_PORT`, `WORKFLOW_RUNNER` to `libs/config/src/config.schema.ts` and getters; add `@openfeature/server-sdk` `^1.23.0` and `@openfeature/core` `^1.12.0` to `apps/core-api/package.json`; `pnpm install`

### Widget type plugins (research R19)

- [ ] T105 [P] [US5] Create `libs/widget-catalog/src/plugin.ts` (`WidgetTypePlugin`, `registerWidgetType`, duplicate throws) and convert `WIDGET_CATALOG` (`libs/widget-catalog/src/catalog.ts:30`) into the registry snapshot with one plugin file per type under `libs/widget-catalog/src/types/`
- [ ] T106 [P] [US5] Create `libs/warroom-ui/src/widgets/registry.ts` (`Record<WidgetType, WidgetRenderer>`) and replace the switches at `libs/warroom-ui/src/widgets/WidgetCard.tsx:109,131` with lookups
- [ ] T107 [US5] Make `OP_FOR` at `libs/diagnosis-agent/src/codegen.mjs:8` and `FALLBACK_WIDGET_TYPES` at `libs/diagnosis-agent/src/tools.mjs:19` read the shared plugin table; update `libs/widget-catalog/test/drift.spec.ts` to keep the Go-CLI enum check at `:37` and drop only the `tools.mjs` text-scrape
- [ ] T108 [P] [US5] Write `libs/widget-catalog/test/widget-type-plugin.spec.ts` (register a fixture type; it appears in `catalogForAgents()`, has an `op`, validates) and a render test in `libs/warroom-ui/test/registry.spec.tsx`

### Remediation adapter (research R20)

- [ ] T109 [P] [US5] Create `libs/remediation/src/adapter.ts` (`RemediationAdapter`: `name`, `capabilities`, `describe`, `dryRun`), `libs/remediation/src/in-memory-adapter.ts`; export; token `REMEDIATION_ADAPTER` and resolver in `apps/core-api/src/remediation/`
- [ ] T110 [P] [US5] Write `libs/remediation/test/adapter-shape.spec.ts` (`Expect<Equal<keyof RemediationAdapter, ...>>`) and `libs/remediation/test/no-execute-members.spec.ts` (source scan of `libs/remediation/src` and `apps/core-api/src/remediation` for `execute|apply|rollback` members)

### Authorizer (research R21)

- [ ] T111 [US5] Create `libs/auth/src/authorizer.ts` (`Authorizer`: `check`, `writeTuples`, `deleteTuples`; token `AUTHORIZER`), make `OpenFgaService` (`libs/auth/src/openfga.service.ts:111`) implement it, add `libs/auth/src/in-memory-authorizer.ts` (relations of the model at `:45`) and `libs/auth/src/resolve-authorizer.ts`; bind in the auth module; switch the 15 importers to `@Inject(AUTHORIZER)`
- [ ] T112 [P] [US5] Write `libs/auth/conformance/authorizer-conformance.ts` (default deny, write-then-check, tenant scoping), run against in-memory in `libs/auth/test/in-memory-authorizer.conformance.spec.ts` and against OpenFGA in `apps/core-api/test/integration/openfga-authorizer-conformance.integration-spec.ts`; run the existing permission specs with `AUTHORIZER=memory`

### Audit sink (research R22)

- [ ] T113 [US5] Rename `AuditSink` at `libs/dashboard-engine/src/ports/ports.ts:83` to `RenderAuditSink` and update `apps/sandbox-worker/src/sandbox/sandbox.service.ts:39`, `libs/dashboard-engine/src/host/host.ts:31`, and the core-api no-op in `apps/core-api/src/dashboards/dashboards.engine.ts`
- [ ] T114 [US5] Create `libs/observability/src/audit/{audit-sink.ts,postgres-audit-sink.ts,in-memory-audit-sink.ts,fan-out-audit-sink.ts,resolve-audit-sink.ts}` (`record` only; `verifyAuditChain` stays in `audit.verify.ts:24`); make `AuditService` (`audit.service.ts:42`) delegate to `AUDIT_SINK`; bind in `libs/observability/src/audit/audit.module.ts:19-22`
- [ ] T115 [P] [US5] Write `libs/observability/conformance/audit-sink-conformance.ts` (chain verifies after N, tamper fails, fan-out delivers) with in-memory and Postgres runs

### Feature flags (research R23)

- [ ] T116 [P] [US5] Create `apps/core-api/src/flags/{flags.module.ts,flags.service.ts,builtin-flag-provider.ts,resolve-flag-provider.ts}` (OpenFeature `Provider`; plan `featureFlags` from `billing.service.ts:55` then env booleans; `flagd` arm wired by selector); leave `validatedFlag()` call sites untouched
- [ ] T117 [P] [US5] Write `apps/core-api/src/flags/flags.service.spec.ts` (flag on one tenant's plan is false for another; env boolean fallback matches `validatedFlag`)

### Workflow runner (research R24)

- [ ] T118 [P] [US5] Create `apps/core-api/src/workflows/{runner.port.ts,in-memory-workflow-runner.ts,resolve-workflow-runner.ts}` (`WorkflowRunner.runStage`); make `WorkflowStepRunnerService` (`workflow-step-runner.service.ts:45`) implement it with the NATS subscription at `:56` calling the port; bind `WORKFLOW_RUNNER` in the workflows module
- [ ] T119 [P] [US5] Write `apps/core-api/src/workflows/workflow-runner.spec.ts` (default runner runs a stage as before; in-memory runner records the call)

### Guard, defaults, docs, checkpoint

- [ ] T120 [US5] Register Phase-3 ports in `apps/core-api/src/ports-injected-by-token.spec.ts` (`AUTHORIZER` vs `OpenFgaService`, `AUDIT_SINK` vs `PostgresAuditSink`, `WORKFLOW_RUNNER`, `REMEDIATION_ADAPTER`) and `selectors-default.spec.ts` (`DEFAULTS` and `REJECTS` rows, including `FEATURE_FLAGS_PROVIDER=flagd` without `FLAGD_HOST`)
- [ ] T121 [P] [US5] Update `docs/architecture/pluggability-map.md` grades for widget types, remediation, authorization, audit, feature flags, workflow; set the spec status line in `specs/20260906-202137-pluggable-core/spec.md` to Implemented with the four PR numbers
- [ ] T122 [US5] Checkpoint: `pnpm nx affected -t lint,typecheck,test`; integration suites `openfga-authorizer-conformance`, audit; open PR "feat(pluggable-core): long-lived contracts" to `dev` stacked on Phase 2

**Checkpoint**: all five stories delivered as four stacked PRs.

---

## Phase 8: Polish & Cross-Cutting Concerns

- [ ] T123 [P] Update `CLAUDE.md`'s Active-plan pointer only once the Phase-3 PR merges (operator rule: lean pointer, updated when a feature ships)
- [ ] T124 [P] Write `specs/20260906-202137-pluggable-core/verification-deployed.md` after each phase's `dev` push: integration run link, selector defaults observed in the deployed `.env`, `GET /health/jobs` output from the API and worker processes, and the operator runbook note for the cross-process "job no process owns" check (research R11)
- [ ] T125 [P] Record follow-ups in `specs/20260906-202137-pluggable-core/plan.md` under Complexity Tracking: Graphiti-server memory adapter, `flagd` in CI, a second on-call provider (Opsgenie shutdown 2027-04-05), Postgres advisory-lock `DistributedLock`
- [ ] T126 Close the analysis findings recorded in `specs/20260906-202137-pluggable-core/plan.md` (Complexity Tracking, "Analysis findings") and confirm every FR-001 to FR-037 maps to at least one completed task

---

## Dependencies & Execution Order

- **Phase 1 → Phase 2 → US1**: helpers and the guard spec skeleton precede every port.
- **US1 (Phase-0 PR)** has no story dependency and is the MVP.
- **US2 (Phase-1 PR)** depends on US1 only for the `SecretsModule` pattern and the guard spec; it
  provides `DistributedLock` (needed by US2's own scheduler) and `EventBus`/`KeyValueStore`
  (needed by US3's in-memory tests).
- **US3 (memory)** depends on US2 (`libs/kv` in-memory for tests) and on US1's `EmbeddingProvider`
  work being untouched. **US4 (integrations)** depends on US2 (`EventBus` for trigger fixtures) and
  ships in the same PR as US3.
- **US5 (Phase-3 PR)** depends on US2 only for the `libs/kv` in-memory implementations its tests
  use; `Authorizer`, flags, audit and workflow are otherwise independent, so it can start once US2
  merges and does not wait for US3/US4.
- Within a story, tasks marked `[P]` touch disjoint files and may run in parallel; unmarked tasks
  follow the listed order because they edit shared files (`config.schema.ts`, module files, the
  guard spec).

## Parallel Execution Examples

- **US1**: T011, T012, T013 (mail) alongside T017, T019 (model) alongside T025 (billing) alongside
  T030, T031, T032 (vault); then T014→T015→T016, T018→T020→T021→T022→T023, T026→T027, T028→T029,
  T033; then T034→T035→T036→T037.
- **US2**: T040, T041, T042 (kv) alongside T048 (bus) alongside T052 (schedule) alongside T058,
  T059 (executor) alongside T062 (agent ports); then the sequential wiring tasks.
- **US3 + US4**: memory (T068 to T077) and sources (T079 to T088) are disjoint and can run as two
  parallel tracks; triggers (T089 to T094) and on-call/comms (T095 to T100) are a third and fourth.

## Implementation Strategy

1. **MVP = US1**: land the contract on the cheapest ports and merge Phase 0 first; everything
   after copies its shape.
2. **Incremental delivery**: each story is a stacked PR that leaves every default unchanged; the
   `selectors-default` spec and the full existing suite are the regression proof for every PR.
3. **Operator-owed items** (recorded, not blocking): MCP docs screenshots, the Caddy Terraform
   apply, a `ZEP_API_KEY` for the live Zep conformance run, and PR merges to `dev` (production).
