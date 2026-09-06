# Research: Pluggable Core

All decisions below were checked against `origin/dev` `a67dcc7b` (the worktree this feature is
built in) on 2026-09-06. File and line citations are to that revision. Where a decision reuses
an existing mechanism, the mechanism was opened and read, not inferred from prose.

## R1. The plugin contract: reuse the CXI driver shape verbatim

**Decision**: Every new port copies the five pieces `ContextDriver` already has.

| Piece | Live precedent |
|---|---|
| Port in a pure lib, `name` + `capabilities()` | `libs/cxi/src/driver.ts:47` (`ContextDriver`), `libs/cxi/src/types.ts:54` (`DriverCapabilities`) |
| Token | `apps/core-api/src/edge/context-driver.token.ts:14` (`CONTEXT_DRIVER = Symbol(...)`); abstract-class-as-token at `apps/core-api/src/object-store/object-store.port.ts:23` and `apps/core-api/src/integrations/secrets-backend.port.ts:9` |
| Resolver in its own file | `apps/core-api/src/edge/resolve-context-driver.ts:23` (sync or `Promise`, throws on `grpc` without endpoint) |
| `useFactory` provider entry | `apps/core-api/src/edge/edge.module.ts:171` |
| Conformance suite | `libs/cxi/conformance/conformance-suite.ts` (`runContextDriverConformance(getHarness)`, one `it()` per behaviour, baseline-relative) run by `libs/cxi/test/in-memory-driver.conformance.spec.ts` and core-api's `test/integration/postgres-context-driver-conformance.integration-spec.ts` (plus `cxi-grpc-driver-conformance.integration-spec.ts`) |
| Config selector | `libs/config/src/config.schema.ts:405` (`CONTEXT_DRIVER: z.enum([...]).default('postgres')`) + a typed getter on `AppConfigService` |
| Per-tenant override | `apps/core-api/src/signals/tenant-signals.module.ts:41` (`{ provide: PluginRegistry, useExisting: TenantPluginRegistry }`) |
| Guard spec | `apps/core-api/src/diagnosis/diagnosis-launcher-only.spec.ts` (source scan with an allow-list, comment lines skipped) |

**Rationale**: the shape is proven in production, documented in `docs/architecture/cxi-as-built.md`,
and its conformance suite is the house precedent for CSI's `csi-sanity`. Inventing a second
shape would leave two plugin idioms in the repo.

**Alternatives considered**: a generic `PortRegistry<T>` class that all ports register into
(rejected: hides which module owns a port, and NestJS DI already is that registry); decorators
such as `@Port('memory')` (rejected: adds reflection magic on top of Nest's, and the guard spec
would then need the decorator metadata rather than a plain source scan).

**Naming rule** (one rule, already in use): `Symbol('X')` token when the port is a TS interface
with no runtime value; the abstract class as its own token when the port can be a class. The
in-memory implementation of every port throws in production, as `libs/cxi/src/in-memory-driver.ts`
does.

## R2. Where the guard spec lives and what it scans

**Decision**: one spec per app, `apps/core-api/src/ports-injected-by-token.spec.ts` (and a
sibling in `apps/sandbox-worker`), scanning non-spec `.ts` files for `private readonly x:
<ConcreteImpl>` and `new <ConcreteImpl>(` outside an allow-list of the owning module and the
resolver file. The list of `(port, concrete class names)` pairs is a table at the top of the spec
and is appended to per phase.

**Rationale**: mirrors `diagnosis-launcher-only.spec.ts` and `no-bare-slug-org-reads.spec.ts`
exactly; no build tooling change; fails with the offending file path.

**Alternatives considered**: an ESLint `no-restricted-imports` rule per concrete class
(rejected: lint is a placeholder `echo` in most `project.json` targets, e.g. `libs/cxi/project.json`,
so it would not gate anything today).

## R3. Config selectors and fail-closed validation

**Decision**: one `z.enum` per selector in `libs/config/src/config.schema.ts`, default equal to
today's behaviour, plus a typed getter on `AppConfigService`. Companion settings are validated
in the resolver, not the schema, because the requirement is conditional (as
`CXI_ENDPOINT` is "required, and only meaningful, when CONTEXT_DRIVER=grpc",
`config.schema.ts:407`). Selectors added by this feature:

| Selector | Values (default first) | Resolver |
|---|---|---|
| `MAIL_TRANSPORT` | `smtp`, `memory` | `apps/core-api/src/mail/resolve-mail-transport.ts` |
| `MODEL_PROVIDER` | `ollama`, `bedrock`, `anthropic`, `openai-compatible`, `memory` | `apps/core-api/src/diagnosis/resolve-model-provider.ts` |
| `BILLING_PROVIDER` | `stripe`, `memory` | `apps/core-api/src/billing/resolve-billing-provider.ts` |
| `INTEGRATION_SECRETS_BACKEND` | existing `aws`, `memory`, `vault` (now implemented) | `apps/core-api/src/integrations/resolve-secrets-backend.ts` (extracted; today's factory is inline at `integrations.module.ts:24-34` and copied at `tenant-idp.module.ts:50-54`) |
| `KV_STORE` | `redis`, `memory` | `apps/core-api/src/kv/resolve-kv.ts` |
| `EVENT_BUS` | `nats`, `memory` | `libs/events/src/resolve-event-bus.ts` |
| `WIDGET_EXECUTOR` | `inprocess`, `sandbox-worker` | `apps/core-api/src/dashboards/resolve-widget-executor.ts` |
| `ORG_MEMORY_BACKEND` | `postgres`, `memory`, `zep` | `apps/core-api/src/org-memory/resolve-memory-backend.ts` |
| `ONCALL_PROVIDER` | `pagerduty`, `memory` (per-tenant override via integration config) | `apps/core-api/src/oncall/resolve-oncall-provider.ts` |
| `AUTHORIZER` | `openfga`, `memory` | `libs/auth/src/resolve-authorizer.ts` |
| `AUDIT_SINK` | `postgres`, `memory` | `libs/observability/src/audit/resolve-audit-sink.ts` |
| `FEATURE_FLAGS_PROVIDER` | `builtin`, `flagd` | `apps/core-api/src/flags/resolve-flag-provider.ts` |
| `WORKFLOW_RUNNER` | `steps`, `memory` | `apps/core-api/src/workflows/resolve-workflow-runner.ts` |

`LANDFALL_AGENT_PROVIDER` stays accepted for one release as an alias for `MODEL_PROVIDER`
(schema-level `transform`; both set to different values fails startup). The six raw
`LANDFALL_AGENT_PROVIDER` reads are handled as follows (review F15): `org-memory-embedding.provider.ts:114`
and `diagnosis.service.ts:59` move to the `AppConfigService` getter; `libs/diagnosis-agent/src/model.mjs:18`
stops reading env at all and takes a provider config object (R5); `libs/diagnosis-agent/smoke-provider.mjs:10`
and `libs/org-memory/scripts/backfill-embeddings.ts:44` read `MODEL_PROVIDER ?? LANDFALL_AGENT_PROVIDER`
through one shared helper; `libs/diagnosis-agent/local-harness/bootstrap.ts:131` keeps its
deliberate ollama-only rejection, reading the same helper.

**Rationale**: `AppConfigModule.forRoot()` validates `process.env` once at boot
(`libs/config/src/app-config.module.ts`), so an unknown value already fails startup with the
zod message naming the variable; conditional companions follow the existing CXI rule.

## R4. Mail transport

**Decision**: `abstract class MailTransport { abstract send(to: string, email: RenderedEmail):
Promise<void> }` in `apps/core-api/src/mail/`, carrying `from` (today a hardcoded constant at
`mailer.service.ts:7`), `SmtpMailTransport` wrapping today's `nodemailer` `createTransport`
call at `apps/core-api/src/onboarding/mailer.service.ts:29`, and
`InMemoryMailTransport` recording sent mail for tests. `MailerService` keeps its class and
public method so its 14 importers do not change; it delegates to the port.

**Rationale**: the spec's cheapest proof; `RenderedEmail` (`libs/email-templates`) is already
the only input shape, which is what makes the port one method.

## R5. Model provider

**Decision** (revised after review F9/F10): the port is split across the CJS/ESM boundary so
the model label stays available before the engine loads. On the CJS side,
`apps/core-api/src/diagnosis/resolve-model-provider.ts` owns the single table of
`{ name, modelId, label, baseUrl?, apiKeyRef?, maxTokens }` (a `ModelProviderConfig`) keyed on
`MODEL_PROVIDER`, and `MODEL_PROVIDER` (token) resolves to `{ name, config, modelLabel() }`.
`diagnosis.service.ts:36-43` explains why the label must be known before
`loadDiagnosisEngine()` (`:382`): the `agent.run.started` event at `:288` carries it so a run is
visible on the timeline even when the engine fails to load. That failure mode is preserved
because the label never crosses the ESM boundary. `diagnosis.service.ts:44-68`'s duplicated
default table is deleted; `agent-model-label.spec.ts` (which reads `model.mjs` as text) is
rewritten to assert the resolver is the single source and that `model.mjs` contains no env read.

On the ESM side, `libs/diagnosis-agent/src/model.mjs`'s `buildModel(config: ModelProviderConfig)`
takes the config object instead of reading `process.env` (`model.mjs:18-50` today), and returns
a Strands `Model` (the base class exposes `stream`/`streamAggregated`, `model.d.ts:181,231`).
Implementations: `ollama` (existing `OpenAIModel` branch), `bedrock` (existing `BedrockModel`
branch, keeping the LocalStack env scrub), `openai-compatible` (the `OpenAIModel` branch with
configurable base URL and key; covers vLLM, LiteLLM, LM Studio, OpenRouter), `anthropic`
(Strands' `AnthropicModel`, `dist/src/models/anthropic.d.ts:39`, whose optional peer
`@anthropic-ai/sdk ^0.109.1` is not installed and is added to `libs/diagnosis-agent/package.json`),
and `memory` (a scripted `Model` for tests). `ModelProviderConfig` is declared once in
`libs/diagnosis-agent/src/model-provider.d.mts` and imported by both sides.

**Rationale**: `EmbeddingProvider` (`libs/org-memory/src/embedding.ts:22`,
`org-memory.module.ts:43`) is the template for the token and resolver; keeping the label on the
CJS side is what the existing spec protects.

**Alternatives considered**: an LLM gateway (LiteLLM, Bifrost) as the only abstraction
(rejected for this feature: it is an operational choice a deployment can make behind
`openai-compatible` with no code; the port still needs to exist for Bedrock and for the label).

## R6. Billing provider

**Decision**: `abstract class BillingProvider` with `ensureCustomer` (`stripe.service.ts:68`),
`changeSubscription` (`:92`), `createPortalSession` (`:125`), `constructWebhookEvent` (`:145`),
the four public methods of `StripeService` (class at `:36`), `StripeBillingProvider` wrapping the
existing class, `InMemoryBillingProvider` for tests. No behaviour, route or plan changes.

**Rationale**: four importers; the standing freeze on billing work is honoured by adding no
capability. The constitution's "Billing/payments work is FROZEN" clause forbids new billing
features; a port that changes nothing is a refactor of existing shipped code, recorded here so
the Constitution Check can cite it.

## R7. Secrets backend: dedupe the factory, implement `vault` against OpenBao

**Decision**: today `IntegrationsModule` (`integrations.module.ts:24-34`) and `TenantIdpModule`
(`tenant-idp.module.ts:46-56,130-134`) each provide their own `SecretsBackend` instance, so
`memory` yields two disjoint stores (review F16). Fix: a new `SecretsModule`
(`apps/core-api/src/secrets/secrets.module.ts`) provides `SecretsBackend` once via
`resolve-secrets-backend.ts` and exports it; both modules import `SecretsModule` and drop their
factories. Implement `VaultSecretsBackend` against the KV v2 HTTP API
(`GET/POST/DELETE /v1/<mount>/data/<path>`, `DELETE /v1/<mount>/metadata/<path>`) with plain
`fetch` and a token, `VAULT_ADDR`, `VAULT_TOKEN`, `VAULT_KV_MOUNT` (default `secret`). OpenBao
is API-compatible with Vault, so one backend serves both; the integration test runs against the
`openbao/openbao` image in dev mode via Testcontainers.

**Rationale**: OpenBao is the Linux Foundation, MPL-licensed fork and the CNCF-adjacent choice
the constitution prefers; `node-vault@0.12.0` is unmaintained relative to the API surface used
here (three calls), so a 60-line fetch client is less risk than a dependency. Sources:
[OpenBao HTTP API](https://openbao.org/api-docs/), [OpenBao vs Vault](https://www.openlogic.com/blog/hashicorp-vault-alternatives-openbao-vs-vault).

**Alternatives considered**: Infisical (rejected: different API, no transit; would be a fourth
backend, not the `vault` arm the schema already declares); HashiCorp Vault itself (BSL licence;
still works with the same backend).

## R8. Remove `@nestjs/cqrs` and `ProjectionBase`

**Decision**: delete `libs/events/src/projection-base.ts`, the `CqrsModule` import in
`libs/events/src/events.module.ts`, the re-export at `libs/events/src/index.ts:20-22`, and the
`@nestjs/cqrs@11.0.3` dependency. Verified: `grep -rn "CommandHandler\|QueryHandler\|EventsHandler\|CommandBus\|QueryBus\|ProjectionBase" apps libs` returns hits only inside `libs/events`.

**Rationale**: dead scaffolding shipped in every image; the constitution's "CQRS for the
event-sourced core" refers to the pattern (timeline as truth, hand-written reactors), which
remains. Recorded in the Constitution Check under Principle VI so the wording is not read as
requiring the package.

## R9. Redis triad

**Decision**: three ports in a new pure lib `libs/kv`: `KeyValueStore` (`get/set/del/expire/
incr` with TTL), `DistributedLock` (`tryAcquire(key, ttlMs): Promise<LockHandle | null>`,
`release(handle)`), `PubSub` (`publish(channel, msg)`, `subscribe(channel, handler)`). Redis
implementations in `apps/core-api/src/kv/` built on one shared `ioredis@5.11.1` client provider
(`REDIS_CLIENT`) with the existing lazy-connect and fail-open behaviour; in-memory
implementations in the lib. The lock implementation moves `TRY_ACQUIRE_SCRIPT` from
`apps/core-api/src/diagnosis/shared-rate-window.ts:41` and the `INCREMENT_SCRIPT` from
`rate-limit/redis-throttler-storage.ts:87` (whose comment at `:35-36` already names the
duplication). The 15 `new Redis(` sites in `apps/core-api/src` are migrated to inject the ports
or the shared client. Raw-client keepers: `realtime/redis-io.adapter.ts:44` (Socket.IO adapter)
and the four `new Emitter(` sites (`main.ts:207`, `worker.main.ts:35`, `trigger-ingest.main.ts:49`,
`edge/cxi-grpc-server.main.ts:102`), all obtaining the client from `REDIS_CLIENT`.
`RedisThrottlerStorage` is `new`'d in all four root modules (`app.module.ts:105`,
`ingest-app.module.ts:39`, `gateway-app.module.ts:43`, `worker-app.module.ts:56`) and becomes a
provider built on `KeyValueStore`.

**New lib wiring** (review F12): `libs/kv` needs everything `libs/cxi` has: `package.json`,
`project.json` (lint placeholder, typecheck, jest target), `jest.config.ts`, `tsconfig.json`,
`tsconfig.lib.json`, `tsconfig.spec.json`, a `tsconfig.base.json` `paths` entry, a
`"@landfall/kv": "workspace:*"` dependency in `apps/core-api/package.json`, a `moduleNameMapper`
line in `apps/core-api/jest.integration.config.ts:18-42`, and `pnpm install` to relink.

**Rationale**: highest-leverage dedupe in the repo; Valkey, Dragonfly and ElastiCache remain
wire-compatible so the Redis implementation is the only production one.

**Alternatives considered**: `@nestjs/cache-manager` (rejected: covers `KeyValueStore` only,
no lock or pub/sub, and adds a second client); Postgres advisory locks for `DistributedLock`
(kept as a documented second implementation for deployments without Redis, not built here).

## R10. Event bus port

**Decision**: `EventBus` interface in `libs/events/src/event-bus.ts` with `publish`,
`subscribe`, `subscribeDurable`, `assertReachable` (the four methods of `NatsEventBus`,
`libs/events/src/nats-event-bus.ts:58`), token `EVENT_BUS`, `NatsEventBus implements EventBus`,
`InMemoryEventBus` with durable-consumer semantics emulated per subscriber name. The 18
non-spec importers switch to the token. The interface is exported from `libs/events/src/index.ts`
only after the `export * from '@nestjs/cqrs'` line (`:22`, which re-exports a cqrs `EventBus`
nothing imports) is removed in Phase 0 (R8), so the two names never coexist. `OutboxService` and the relay stay as they are (they publish
through the port). Stream name and subjects stay as constants in the lib.

**Rationale**: the bus is the one CNCF component the constitution names; the port makes tests
run without NATS and keeps NATS the only production implementation.

## R11. Scheduled jobs and single-owner enforcement

**Decision**: `ScheduledJob` interface in `libs/observability/src/schedule/` (`name`,
`cron`, `ownedBy: BackgroundRole`, `run(): Promise<void>`; `BackgroundRole` is newly exported
from `libs/config` since today it is an inline union at `app-config.service.ts:650`).
`libs/observability/package.json` gains `@landfall/config` and `@nestjs/schedule` (cycle-free:
`libs/config` has no Landfall dependency; review F18).

**Ownership** (review F2): `ScheduleModule.forRoot()` is imported today by seven feature
modules (`tenant-idp.module.ts:71`, `edge.module.ts:54`, `selfmon.module.ts:35` conditional,
`voice.module.ts:29`, `slo.module.ts:17`, `mcp-gateway.module.ts:51` conditional on
`MCP_GATEWAY_ENABLED`, `oncall.module.ts:41`), and `ingest-app.module.ts` deliberately avoids
`EdgeModule` to keep the scheduler out of the ingest process. All seven imports are removed. A
new `ScheduledJobsModule` (`apps/core-api/src/jobs/`) imports `ScheduleModule.forRoot()` once,
provides `ScheduledJobRegistry`, and is imported by exactly two root modules: `app.module.ts`
and `worker/worker-app.module.ts`. `ingest-app.module.ts` and `realtime/gateway-app.module.ts`
never import it, so no scheduler exists in those processes. Feature modules declare their jobs
as ordinary providers decorated `@ScheduledJobProvider()`; the registry finds them with
`@nestjs/core`'s `DiscoveryService` on module init, so a feature module that is not mounted in a
root (the conditional selfmon and mcp-gateway registrations) contributes no job there.

**Run rule**: the registry registers each discovered job with `SchedulerRegistry.addCronJob`
(`scheduler.registry.d.ts:8-15`) only when `AppConfigService.runsBackgroundRole(job.ownedBy)`
(`app-config.service.ts:650-658`) is true, and wraps every run in `DistributedLock.tryAcquire
('job:'+name, ttl)` so two owners never run one job concurrently (spec US2 scenario 3). Jobs a
process does not own are logged once at startup as `deferred`; the registry exposes
`GET /health/jobs` listing local ownership, and the operator runbook documents the cross-process
check. The **10** `@Cron` sites (review F1: `domain-claim.service.ts:181`,
`cli-handoff-sweep.service.ts:35`, `provisional-sweep.service.ts:70`,
`selfmon-reconcile.service.ts:149`, `voice-retention.service.ts:86`, `slo-evaluator.service.ts:48`,
`mcp-sweep.service.ts:33`, `buzz-delivery-sweep.service.ts:36`, `escalation-sweep.service.ts:62`,
`oncall-handoff-sweep.service.ts:41`), all `sweeps`-owned, become `ScheduledJob` classes and
lose their guard preamble. The other ten `runsBackgroundRole` callers are NATS reactors in
`onModuleInit`, not scheduled jobs, and stay as they are.

**Rationale**: `runsBackgroundRole` is the existing three-valued rule (unset means legacy);
the lock reuses R9; `SchedulerRegistry` and `DiscoveryService` are the framework's own building
blocks (Principle VI).

## R12. Entrypoint bootstrap

**Decision**: `bootstrapEntrypoint({ serviceName, module, defaultPort, realtime: 'gateway'|
'publisher'|'none' })` in `apps/core-api/src/bootstrap/`, absorbing the shared sequence in
`main.ts`, `worker.main.ts`, `trigger-ingest.main.ts`, `realtime-gateway.main.ts` and
`edge/cxi-grpc-server.main.ts` (telemetry init, logger, Redis emitter, throttler storage,
health-probe `skipIf`). **Kept in each `main.ts`** (review F3): the literal
`app.enableShutdownHooks()` call followed by `.listen(`, because
`apps/core-api/test/service-entrypoints.structural.spec.ts:57-98` strips comments and asserts
those two literals appear in that order in every `apps/*/src/main.ts` (its glob also covers
`apps/edge` and `apps/sandbox-worker`, which are not touched). The helper returns the created
app; each main then calls `enableShutdownHooks()` and `listen()` itself.

## R13. Widget executor

**Decision** (revised after review F4): `WidgetExecutor` interface in
`libs/dashboard-engine/src/ports/executor.ts` (`publish(manifest: ModuleManifest)`,
`render(request: RenderRequest): Promise<ExecutionResult>`, `health()`, `limits()`),
`InProcessWidgetExecutor` wrapping the `PanelHost` built at
`apps/core-api/src/dashboards/dashboards.engine.ts:296`, and `SandboxWorkerWidgetExecutor`
calling the sandbox worker over HTTP. What the worker has today: exactly one route,
`GET /sandbox/info` (`apps/sandbox-worker/src/sandbox/sandbox.controller.ts`); a
`SandboxService` with `build`/`render` methods nothing routes to; no health check in the AWS
compose (`docker-compose.yml.tftpl:268-280`, and `deploy-aws-dev.yml:163-164` says so); the same
in-process `PanelHost` as core-api (its README `:34-36` records microVM isolation as future
work). So this feature adds `POST /sandbox/publish` and `POST /sandbox/render` to the worker,
authenticated core-api → worker with a shared bearer token `SANDBOX_WORKER_TOKEN` (new; the
existing capability token at `capability-token-proxy.ts` is for the worker → core-api
`widget-data` direction and stays), plus `SANDBOX_WORKER_URL`, `SANDBOX_WORKER_TOKEN` and the
worker's `WIDGET_DATA_ENDPOINT` (today a raw `process.env` read at `sandbox.service.ts:70`) in
`config.schema.ts`. `capabilities().isolation` is `'in-process' | 'worker'`; no microVM claim.
The worker's `StubCodeGenerator` is replaced by receiving the compiled manifest from core-api on
`publish`, so codegen stays where the agent is.

**Rationale**: the worker is built and deployed (`apps/sandbox-worker/project.json`, AWS
compose, `deploy/fly/sandbox-worker.toml`, `deploy-aws-dev.yml:90,172`) but nothing calls it;
the executor port plus the two routes is what makes the credential wall real.

## R14. `AgentPorts` type across the ESM boundary

**Decision**: `libs/diagnosis-agent/src/ports.d.mts` declares `AgentPorts` (`data.query`,
`discover?`, `narrate?`, `finding`, `hypothesis`, `widget`, `proposal`, `room?.updates`,
`orgMemory?.query`) and `AgentContext`; `DiagnosisEngine` in `esm-loader.ts:6-52` (whose real
members are `buildModel`, `runInvestigation`, `answerDirectedMessage`, `BASE_INSTRUCTIONS`,
`HARD_RULES`, `SCENARIO`) types `runInvestigation(ctx: AgentContext, ports: AgentPorts, ...)`
and `answerDirectedMessage` likewise; the four constructions (`diagnosis.service.ts`,
`chat-reaction.service.ts`, `verification.service.ts` via `live-data.ts:228`, `scenario.mjs`)
are typed against it. To make the JSDoc `@type` import in `tools.mjs` actually check anything
(review F20), `libs/diagnosis-agent/tsconfig.lib.json` gains `allowJs`, `checkJs` and
`src/**/*.mjs` in `include`, and `project.json`'s typecheck target (today only
`local-harness/**/*.ts`) runs it.

## R15. Organization memory ports and the Zep adapter

**Decision** (revised after review F7): `MemoryStore` and `MemoryRetriever` in
`libs/org-memory/src/ports.ts` are defined over the **real** surface of
`apps/core-api/src/org-memory/org-memory.repository.ts` (15 public methods), not a subset.
`MemoryStore`: `applyWrite` (`:325`, the extraction write), `listExistingForExtraction` (`:139`),
`listActiveSourceClaimRefs` (`:168`), `listAll` (`:204`), `listVisible` (`:218`), `getById`,
`recordCitation`, `listCitations` (`:558`), `correct` (`:456`), `delete` (`:481`),
`createManual` (`:502`), `downgrade`. `MemoryRetriever`: `findRelevant`,
`findRelevantByEmbedding` (`:256-269`, the pgvector query), `summary`. Entry status is the
existing `MemoryEntryStatus = 'active' | 'conflicted' | 'downgraded' | 'deleted'`
(`libs/org-memory/src/types.ts:34`). Writers are the extraction service (`applyWrite`) and the
admin controller (`org-memory-admin.controller.ts:66-102`: `createManual`, `correct`, `delete`),
both through the port; the `:126` statement is the async embedding `UPDATE` in a private helper
and moves with the retriever. Tokens `MEMORY_STORE` / `MEMORY_RETRIEVER`, resolver keyed on
`ORG_MEMORY_BACKEND`. `OrgMemoryReadService` keeps its API as a thin caller;
`diagnosis.service.ts:522`'s direct `OrgMemoryRepository.recordCitation` call moves to the port.
`capabilities()` returns `{ embeddingDimensions: 1024 | null, temporal: boolean,
extractsItself: boolean }`; `resolve-memory-backend.ts` compares `embeddingDimensions` with
`EmbeddingProvider`'s declared dimension (a new `dimensions` property on that port, 1024 for
Titan v2 and `mxbai-embed-large`) and throws on mismatch (FR-025).

**Zep**: `ZepMemoryStore` / `ZepMemoryRetriever` use `@getzep/zep-cloud@3.28.0`: one Zep graph
per tenant (`graphId = 'landfall-' + tenantId`), `graph.add({ graphId, type: 'json', data })`
per admitted memory entry with `createdAt` set to the claim's time, and `graph.search({ graphId,
query, scope: 'edges', limit })` for retrieval, mapping `valid_at`/`invalid_at` to the port's
validity window. Selector `ORG_MEMORY_BACKEND=zep` requires `ZEP_API_KEY` (fail closed).
Embeddings are Zep's own, so `capabilities().embeddingDimensions` is `null` and the dimension
check is skipped for it; `extractsItself` is `true` but Landfall still performs admission
before `upsertEntries`, so only admitted claims reach Zep (FR-009).

**Correction to the clarification's assumption**: Zep Community Edition is discontinued (its
code moved to a legacy folder; [Zep announcement](https://blog.getzep.com/announcing-zep-community-edition/),
[Vectorize note](https://vectorize.io/articles/zep-alternatives)). There is no self-hosted Zep
to put in the local compose stack. The self-hostable path is the Graphiti FastAPI server
(`zepai/graphiti` image, Neo4j plus an LLM key), whose REST API differs from Zep Cloud's SDK.
This feature therefore ships the Zep Cloud adapter (the clarified choice) with its integration
test gated on `ZEP_API_KEY` being present and skipped otherwise, and the unit path on a recorded
fixture. A Graphiti-server adapter is recorded as a follow-up, not built here. Sources:
[Zep TypeScript add data](https://help.getzep.com/adding-data-to-the-graph),
[Zep graph search](https://help.getzep.com/sdk-reference/graph/search),
[Graphiti server](https://github.com/getzep/graphiti/tree/main/server).

**Alternatives considered**: Mem0 (simpler, weaker temporal model, chosen against in
clarification); Cognee (Postgres-only, overlaps Landfall's extraction).

## R16. Telemetry source factories and the generic MCP source

**Decision**: `SourcePluginFactory` interface in `libs/signals/src/plugins/factory.ts`
(`sourceId`, `credentialSchema` (zod), `buildFrom(config, secrets, deps)`, plus optional
`contextHint`, `memberAccounts`), a `SourcePluginFactoryRegistry` keyed by source id, and
`TenantCredentialResolver` (`apps/core-api/src/signals/tenant-credential-resolver.ts:387-545`)
reduced to a lookup. The nine existing plugins each gain a factory file next to them.

Both per-source chains are replaced (review F22): the 9 arms in
`tenant-credential-resolver.ts:387-533` and the `if (config.x) registry.register(new XPlugin(...))`
ladder in `libs/signals/src/proxy/proxy.ts:103-112`; `sc010-no-bespoke-wiring.spec.ts` must stay
green.

`McpSourcePlugin` (`libs/signals/src/plugins/mcp/`) wraps any MCP server using
`@modelcontextprotocol/sdk@1.29.0`'s `Client` and `StreamableHTTPClientTransport`
(`dist/esm/client/index.d.ts:110`, `client/streamableHttp.d.ts`). The SDK is a dependency of
`apps/core-api` and `apps/edge` only, so it is added to `libs/signals/package.json`, and because
`tsconfig.base.json:5` uses `moduleResolution: node` the client subpaths get ambient
declarations in `libs/signals/src/plugins/mcp/mcp-sdk.d.ts`, the same workaround
`apps/core-api/src/mcp-gateway/mcp-sdk.d.ts` uses (review F13). `credentialSchema` uses zod 3
(`^3.25`, matching `libs/config` and `libs/contracts`), added to `libs/signals/package.json`.
`operations()` is `tools/list` filtered
to tools whose `annotations.readOnlyHint === true`; unannotated tools are treated as
non-read-only per the MCP specification's pessimistic default and excluded with a log line
(spec edge case). `invoke()` is `tools/call` with the raw result passed through as `RawResult`.
The integration adapter `McpServerIntegrationAdapter` (id `mcp-server`, capability
`telemetry`, config fields `url`, `bearerToken` secret, `label`) registers in
`IntegrationsService` like the others. Sources: [MCP tool annotations](https://mcpblog.dev/blog/2026-03-13-mcp-tool-annotations),
[Stacklok on annotations](https://stacklok.com/blog/tool-annotations-are-becoming-the-risk-vocabulary-for-agentic-systems-that-matters-more-than-it-might-seem/).

**Integration Definition of Done for the MCP source** (clarified: full): docs page
`apps/docs/src/pages/integrations/McpServer.tsx` + `nav.ts` entry + index card;
`apps/docs/src/pages/architecture/Integrations.tsx` updated; local mock: a recorded
`tools/list` + `tools/call` capture from `mcp-grafana` (open source, run locally in Docker
against the existing local Grafana) replayed by a small fixture MCP server under
`libs/signals/test/fixtures/mcp/`; incident triggering recorded as not applicable (read-only
source) in the "Triggering Integrations" area with that note. Screenshots are owed by the
operator at the end.

## R17. Trigger provider

**Decision** (revised after review F5/F6): `TriggerProvider` interface in
`libs/triggers/src/provider.ts` (pure: `id`, `auth: { mode: 'hmac-sha256' | 'shared-header' |
'ingest-token'; secretRef; header? }`, `maxBodyBytes`, `detects(body)`, `normalize(body,
receivedAt)`, `resolveEntity(trigger)`, `severity(trigger)`). The provider **implementations**
live in `apps/core-api/src/triggers/providers/*.ts`, because the code they split is in core-api:
the 963-line `apps/core-api/src/triggers/normalize.ts` and the 11-arm
`apps/core-api/src/triggers/resolve.ts:131-293` (`libs/triggers/src/normalize.ts` is 109 lines of
pure helpers and stays). A `TriggerProviderRegistry`, one generic `TriggerWebhookGuard`
dispatching on `auth.mode` (absorbing `pagerduty-signature.guard.ts` (hmac),
`opsgenie-webhook.guard.ts`, `alertmanager-webhook.guard.ts`, `buzz-webhook.guard.ts`
(shared-header), `github-webhook-signature.guard.ts` (hmac) and `ingest-token.guard.ts`
(ingest-token, the `POST /triggers` path for Datadog, CloudWatch and Coralogix)). **Not**
absorbed: `slack-signature.guard.ts`, which guards a Slack interactivity endpoint served by
`core-api` through `EdgeModule` (`slack-bridge.module.ts:4-25`), not a trigger. One generic
body-limit middleware reads `maxBodyBytes`. One `POST /triggers/:provider` route is added beside
the existing per-provider routes (kept one release for URL compatibility, each delegating to the
registry). **Caddy**: `Caddyfile.tftpl:104-197` routes each `/triggers/<provider>*` to
`trigger-ingest:3012` and `/triggers/slack/*` to `core-api:3001`; a `handle /triggers/*` entry
routed to `trigger-ingest` is added **below** the Slack entry so the generic route is reachable
on AWS.

**Source vocabulary**: `libs/contracts/test/trigger-events.spec.ts:40-61` asserts the contracts
enum is closed and that `grafana` is rejected, while `libs/triggers/src/types.ts:5` includes
`grafana` (preview-only, via `POST /o/:slug/triggers/:source/normalize`,
`multi-source.controller.ts:10`). Decision: the contracts enum is the single vocabulary and is
widened to include `grafana` **at the same time** as a Grafana `TriggerProvider` (shared-header
auth, Alertmanager-compatible payload) gives it a real ingest path, so the enum never admits a
source that cannot open an incident. The closed-vocabulary test is rewritten to assert the enum
equals the set of registered provider ids (closing story #320).

**Rationale**: the worst seam in the map; the auth modes are exactly the three shapes the
existing guards implement (the Buzz guard's own comment names "pattern A" versus PagerDuty's HMAC).

## R18. On-call provider and integration capability ports

**Decision** (revised after review F14/F23): `OnCallProvider` lives in
`libs/integrations/src/oncall-provider.ts`, next to the `OnCallQuery` / `ScheduleQuery` /
`EscalationPolicyQuery` types it is typed over (`pagerduty-adapter.ts:29`), because
`pagerduty-adapter.ts:57-60` records that `libs/integrations` must never import `@landfall/oncall`
and a port in `libs/oncall` would create the reverse edge. Methods: `readOnCall`, `readSchedules`,
`readEscalationPolicy`, `defaultEscalationPolicyIds`, `page(draft)`. `PagerDutyOnCallProvider`
wraps `pagerduty-adapter.ts:192/236/295`; `InMemoryOnCallProvider` for tests; token and resolver
in `apps/core-api/src/oncall/`. `EscalationChainSource` (`libs/oncall/src/types.ts:192`) loses
`'pagerduty-policy'` in favour of `'provider-policy'` with the provider id in provenance.
`IntegrationsService`'s provider-named methods (`integrations.service.ts:657-800`) become three
capability ports resolved per tenant from the registry by `Capability`: `OnCallReadPort`,
`ChatPort` (`sendMessage`, `lookupUser`, `ensureChannel`), `RelayPort`.

**Teams and Telegram**: `libs/integrations/src/teams-adapter.ts:10` and `telegram-adapter.ts:8`
declare `capabilities = ['chat']` but have no send method, so a comms adapter alone would send
nothing. This feature adds `sendMessage` to each: Teams through an incoming-webhook URL config
field (Adaptive Card payload), Telegram through the Bot API `sendMessage` with a bot token and
chat id; `lookupUser`/`ensureChannel` are declared unsupported in `capabilities()`.
`TeamsCommsAdapter` and `TelegramCommsAdapter` in `libs/comms` call `ChatPort.sendMessage`;
`CommsService.adaptersFor` (`comms.service.ts:81-95`, which builds `[slack, buzz, ...base]` only
under `isRealEgress`) adds them; `selectAdapter` (`libs/comms/src/adapter.ts:33`) prefers a
`channelKinds()` match over list order.

## R19. Widget type plugins

**Decision**: `WidgetTypePlugin` in `libs/widget-catalog/src/plugin.ts` (`type`, `entry`
(catalog entry), `validate(data)`, `describeForAgent()`, `op` (the `OP_FOR` mapping at
`codegen.mjs:8`), and a renderer registration on the UI side). `WIDGET_CATALOG` (`catalog.ts:30`)
becomes the registry's snapshot; the switch at `libs/warroom-ui/src/widgets/WidgetCard.tsx:109`
becomes a `Record<WidgetType, WidgetRenderer>` lookup in a new
`libs/warroom-ui/src/widgets/registry.ts`; `codegen.mjs`'s `OP_FOR` reads the plugin table.
`libs/widget-catalog/test/drift.spec.ts` is **kept** (review F19): its `:37` check text-reads
the Go CLI submodule's widget enum, which no TypeScript export can replace; only its
`tools.mjs:19` `FALLBACK_WIDGET_TYPES` text-scrape is replaced by an import of the shared table.

## R20. Remediation adapter

**Decision**: `RemediationAdapter` in `libs/remediation/src/adapter.ts` with `describe()`,
`dryRun(proposal)`, `capabilities()` only (today `libs/remediation/src/types.ts:59-63` has an
`AdapterResult` type and no adapter, so this is greenfield); a type-level test using a new
`Expect`/`Equal` helper added to `libs/testing` (none exists in the repo, review F25) plus a
source-scan spec over `libs/remediation` and `apps/core-api/src/remediation` fails if an
`execute`, `apply` or `rollback` member is added. Only `InMemoryRemediationAdapter`
ships (a `describe`/`dryRun` echo); no production adapter is built, in line with Principle V.

## R21. Authorizer

**Decision** (revised after review F8): `Authorizer` in `libs/auth/src/authorizer.ts` is the
existing surface of `OpenFgaService` (class at `libs/auth/src/openfga.service.ts:111`):
`check` (`:152`), `writeTuples` (`:178`), `deleteTuples` (`:201`); the object-id helpers stay
pure functions. `OpenFgaAuthorizer` is the existing class implementing the port with the model
at `:45` unchanged; `InMemoryAuthorizer` implements the model's relations for the tuples the
permission tests use. The 15 importers switch to the token.

## R22. Audit sink

**Decision** (revised after review F8): rename `libs/dashboard-engine/src/ports/ports.ts:83`'s
`AuditSink` to `RenderAuditSink` (implemented at `sandbox.service.ts:39`, consumed at
`host.ts:31`), then introduce `AuditSink` in `libs/observability/src/audit/audit-sink.ts` with
the one method `AuditService` has today, `record(entry)` (`audit.service.ts:45`);
`verifyAuditChain` stays the pure function it is (`audit.verify.ts:24`) and is not a port member.
`PostgresAuditSink` (today's `AuditService` internals), `InMemoryAuditSink`, and a
`FanOutAuditSink` whose `record` writes the primary and forwards to secondaries (spec US5
scenario 4). `AuditService` keeps its class for the 39 importers and delegates.

## R23. Feature flags via OpenFeature

**Decision**: `@openfeature/server-sdk@1.23.0` (+ `@openfeature/core@1.12.0`; versions from
the npm registry on 2026-09-06, to be pinned at install), a `BuiltinFlagProvider` implementing
`Provider` that resolves from plan entitlements (`billing.service.ts:55`) and the same env
booleans `libs/config/src/validate-flag.ts` reads, and a `FlagsService` wrapping
`OpenFeature.getClient()` with tenant id in the evaluation context. `validatedFlag()` itself is
**not** replaced (review F21): it exists for `static register()` gates evaluated while the
module graph is built, before DI exists (`validate-flag.ts:5-12,49`); those call sites stay. A
second provider (`flagd`) is wired by selector for evaluation but not run in CI. Sources:
[OpenFeature Node SDK](https://openfeature.dev/docs/reference/technologies/server/javascript/),
[Provider spec](https://openfeature.dev/specification/sections/providers/).

## R24. Workflow runner

**Decision** (revised after review F8): `WorkflowRunner` in
`apps/core-api/src/workflows/runner.port.ts` is the existing surface of
`WorkflowStepRunnerService` (`workflow-step-runner.service.ts:45`): `runStage(config, stage,
ctx)` (`:108`). The NATS subscription in its `onModuleInit` (`:56`) stays in the module and calls
the port. `StepWorkflowRunner` is the existing class implementing the port;
`InMemoryWorkflowRunner` records calls. No durable engine is adopted in this feature; the port
exists so a Temporal or Inngest evaluation is a resolver arm, and `start/signal/status` are
recorded as what a durable runner would add, not as members today.

## R25. Per-phase pull requests

**Decision**: four PRs to `dev`, each from this branch's history sliced by phase
(`pluggable-core/phase-0` … `phase-3`), stacked in order. `tasks.md` groups tasks by phase
with a checkpoint task per phase that runs `pnpm nx affected -t lint,typecheck,test` and the
relevant conformance suites. The `dev` push after each merge runs the Testcontainers suite.

## R26. Test strategy

- Every port: conformance suite in the lib; the in-memory implementation runs it in the lib's
  Jest project; production implementations run it in core-api's integration project
  (`apps/core-api/jest.integration.config.ts`, `test/integration/**/*.integration-spec.ts`,
  `maxWorkers: 1`; the CXI precedent is
  `test/integration/postgres-context-driver-conformance.integration-spec.ts`). Testcontainers:
  Postgres with pgvector, Redis, NATS, OpenFGA, OpenBao. Run one suite at a time locally with the
  heap flag (memory note in `integration-tests-local-caveats`).
- Guard specs per R2 and R20.
- Default-behaviour proof: the existing unit and integration suites unchanged, plus one
  "selectors default" spec asserting every selector's default resolves to the pre-feature class.
- Zep adapter: unit tests on a recorded fixture; integration test skipped unless `ZEP_API_KEY`
  is set.
- MCP source: fixture MCP server replaying the `mcp-grafana` capture.

## Senior design review (constitution v1.3.0)

Run 2026-09-06 against `spec.md`, `plan.md`, `research.md`, `data-model.md`, `contracts/*` by an
independent reviewer with fresh context, instructed to open every cited file and line in the
worktree. **Reviewer capability note**: the constitution asks for a model more capable than the
author; no such model was available in this session, so the review ran on the same model tier
in a separate context with explicit source-opening instructions. Recorded here rather than
claimed otherwise.

Outcome: 14 MUST-FIX, 11 SHOULD-FIX, 6 NOTES. All 31 are fixed in the artifacts (none deferred).
Summary of what changed, by finding number:

- F1: cron sites are 10, all `sweeps`; counts corrected in R11, spec, plan, map.
- F2: `ScheduledJobsModule` owns `ScheduleModule.forRoot()`; imported by the API and worker
  roots only; jobs discovered via `DiscoveryService` (R11).
- F3: `enableShutdownHooks()`/`listen()` stay in each `main.ts` for the structural spec (R12).
- F4: sandbox worker gets `POST /sandbox/publish` and `/render`, a shared-token auth, config
  entries; "health-checked" and "microVM" claims removed (R13).
- F5/F6: trigger providers live in core-api; Slack guard excluded; ingest-token guard included;
  Caddy `handle /triggers/*` added below Slack; `grafana` admitted to the contracts enum only
  with a real ingest path and the closed-vocabulary test rewritten (R17).
- F7: memory ports defined over the repository's real 15-method surface; four entry statuses;
  admin writes go through the port (R15, data-model).
- F8: `Authorizer`, `AuditSink`, `WorkflowRunner` are the existing surfaces (R21, R22, R24).
- F9/F10: `@anthropic-ai/sdk` peer added; label stays on the CJS side; engine takes a config
  object (R5).
- F11: `changeSubscription` (R6). F12: full `libs/kv` wiring list (R9). F13: MCP SDK dependency
  and ambient declarations in `libs/signals`; zod 3 (R16). F14: `OnCallProvider` lives in
  `libs/integrations` (R18).
- F15: six `LANDFALL_AGENT_PROVIDER` reads handled (R3). F16: single `SecretsModule` (R7).
  F17: Redis citations and root-module throttler sites (R9). F18: observability deps and
  `BackgroundRole` export (R11). F19: drift spec kept (R19). F20: `checkJs` for `.mjs` (R14).
  F21: `validatedFlag` stays (R23). F22: both source chains replaced (R16). F23: Teams and
  Telegram send implementations (R18). F24: conformance filename (R1, R26). F25: real
  dashboard-engine type names; `Expect`/`Equal` helper is new (data-model, R20).
- F26 to F31: counts (18 bus importers, 8 repository injectors), mailer line numbers and `from`,
  greenfield remediation, unverified npm versions noted, cqrs re-export ordering (R10), sandbox
  env entries (R13).
