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
| Conformance suite | `libs/cxi/conformance/conformance-suite.ts` (`runContextDriverConformance(getHarness)`, one `it()` per behaviour, baseline-relative) run by `libs/cxi/test/in-memory-driver.conformance.spec.ts` and core-api's `postgres-context-driver.conformance.spec.ts` |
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
(schema-level `transform`), so no deployed environment breaks; the three raw
`process.env.LANDFALL_AGENT_PROVIDER` reads (`org-memory-embedding.provider.ts:114`,
`diagnosis.service.ts:59`, `libs/diagnosis-agent/src/model.mjs:18`) move to the port.

**Rationale**: `AppConfigModule.forRoot()` validates `process.env` once at boot
(`libs/config/src/app-config.module.ts`), so an unknown value already fails startup with the
zod message naming the variable; conditional companions follow the existing CXI rule.

## R4. Mail transport

**Decision**: `abstract class MailTransport { abstract send(to: string, email: RenderedEmail):
Promise<void> }` in `apps/core-api/src/mail/`, `SmtpMailTransport` wrapping today's
`nodemailer` transport from `apps/core-api/src/onboarding/mailer.service.ts:23`, and
`InMemoryMailTransport` recording sent mail for tests. `MailerService` keeps its class and
public method so its 14 importers do not change; it delegates to the port.

**Rationale**: the spec's cheapest proof; `RenderedEmail` (`libs/email-templates`) is already
the only input shape, which is what makes the port one method.

## R5. Model provider

**Decision**: `ModelProvider` interface in `libs/diagnosis-agent/src/model-provider.d.mts`
(types) with `createModel(): unknown` (a Strands `Model`), `modelLabel(): string`,
`capabilities(): { toolCalling: boolean; streaming: boolean; maxTokens: number }`. Implementations
live beside `model.mjs` as ESM: `ollama` (existing `OpenAIModel` branch, `model.mjs:20-31`),
`bedrock` (existing `BedrockModel` branch, `model.mjs:33-50`), `openai-compatible` (the Ollama
branch with a configurable base URL and key; covers vLLM, LiteLLM, LM Studio, OpenRouter),
`anthropic` (Strands' `AnthropicModel` if present in `@strands-agents/sdk@1.10.0`, else the
OpenAI-compatible branch pointed at Anthropic's OpenAI-compatible endpoint; the plan task
verifies which at implementation time and records it), and `memory` (a scripted model for
tests, replacing nothing that exists today). The NestJS side binds `MODEL_PROVIDER` in
`DiagnosisModule` via `loadDiagnosisEngine()` (`esm-loader.ts:53`), and
`diagnosis.service.ts:44-68`'s duplicated label table is deleted in favour of
`modelLabel()`; the spec `agent-model-label.spec.ts` that asserts the duplication is rewritten
to assert the port is the single source.

**Rationale**: `EmbeddingProvider` (`libs/org-memory/src/embedding.ts:22`,
`org-memory.module.ts:43`) is the exact template; the ESM boundary is already crossed through
`DiagnosisEngine`, so the type ships as a `.d.mts` next to the `.mjs`.

**Alternatives considered**: an LLM gateway (LiteLLM, Bifrost) as the only abstraction
(rejected for this feature: it is an operational choice a deployment can make behind
`openai-compatible` with no code; the port still needs to exist for Bedrock and for the label).

## R6. Billing provider

**Decision**: `abstract class BillingProvider` with `ensureCustomer`, `syncSubscription`,
`createPortalSession`, `constructWebhookEvent` (the four public methods of
`apps/core-api/src/billing/stripe.service.ts:36`), `StripeBillingProvider` wrapping the
existing class, `InMemoryBillingProvider` for tests. No behaviour, route or plan changes.

**Rationale**: four importers; the standing freeze on billing work is honoured by adding no
capability. The constitution's "Billing/payments work is FROZEN" clause forbids new billing
features; a port that changes nothing is a refactor of existing shipped code, recorded here so
the Constitution Check can cite it.

## R7. Secrets backend: dedupe the factory, implement `vault` against OpenBao

**Decision**: extract `secretsBackendFactory` (`integrations.module.ts:24-34`) to
`resolve-secrets-backend.ts`, import it from both `IntegrationsModule` and `TenantIdpModule`
(`tenant-idp.module.ts:50-54,131`). Implement `VaultSecretsBackend` against the KV v2 HTTP API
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
implementations in `apps/core-api/src/kv/` built on one shared `ioredis@5.11.1` client with the
existing lazy-connect and fail-open behaviour; in-memory implementations in the lib. The lock
implementation moves `TRY_ACQUIRE_SCRIPT` from `apps/core-api/src/diagnosis/shared-rate-window.ts`
and the `INCREMENT_SCRIPT` from `rate-limit/redis-throttler-storage.ts:11-13` (whose own
comment already names the duplication). The 15 `new Redis(` sites listed in the map are migrated
to inject the ports; `RedisIoAdapter` and the four `Emitter` constructions keep a raw client
because Socket.IO's adapter requires one, obtained from the same shared provider.

**Rationale**: highest-leverage dedupe in the repo; Valkey, Dragonfly and ElastiCache remain
wire-compatible so the Redis implementation is the only production one.

**Alternatives considered**: `@nestjs/cache-manager` (rejected: covers `KeyValueStore` only,
no lock or pub/sub, and adds a second client); Postgres advisory locks for `DistributedLock`
(kept as a documented second implementation for deployments without Redis, not built here).

## R10. Event bus port

**Decision**: `EventBus` interface in `libs/events/src/event-bus.ts` with `publish`,
`subscribe`, `subscribeDurable`, `assertReachable` (the four methods of `NatsEventBus`,
`libs/events/src/nats-event-bus.ts:58`), token `EVENT_BUS`, `NatsEventBus implements EventBus`,
`InMemoryEventBus` with durable-consumer semantics emulated per subscriber name. The 14
importers switch to the token. `OutboxService` and the relay stay as they are (they publish
through the port). Stream name and subjects stay as constants in the lib.

**Rationale**: the bus is the one CNCF component the constitution names; the port makes tests
run without NATS and keeps NATS the only production implementation.

## R11. Scheduled jobs and single-owner enforcement

**Decision**: `ScheduledJob` interface in `libs/observability/src/schedule/` (`name`,
`cron`, `ownedBy: BackgroundRole`, `run(): Promise<void>`) and a `ScheduledJobRegistry`
(`@Injectable`) that, on module init, registers each job with `@nestjs/schedule@5.0.1`'s
`SchedulerRegistry` only when `AppConfigService.runsBackgroundRole(job.ownedBy)`
(`app-config.service.ts:641-655`) is true, and wraps every run in `DistributedLock.tryAcquire
('job:'+name, ttl)` so two owners never run one job concurrently (spec US2 scenario 3). Jobs a
process does not own are logged once at startup as `deferred`; a job no process owns cannot be
detected by one process, so the registry exposes `GET /health/jobs` listing local ownership and
the operator runbook documents the check across processes. The 11 `@Cron` sites become
`ScheduledJob` classes; each existing guard preamble is deleted.

**Rationale**: `runsBackgroundRole` is the existing three-valued rule (unset means legacy);
the lock reuses R9; `SchedulerRegistry.addCronJob` is the framework's own building block
(Principle VI).

## R12. Entrypoint bootstrap

**Decision**: `bootstrapEntrypoint({ serviceName, module, defaultPort, realtime: 'gateway'|
'publisher'|'none' })` in `apps/core-api/src/bootstrap/`, absorbing the shared sequence in
`main.ts`, `worker.main.ts`, `trigger-ingest.main.ts`, `realtime-gateway.main.ts` and
`edge/cxi-grpc-server.main.ts` (telemetry init, logger, Redis emitter, throttler storage,
shutdown hooks, health-probe `skipIf`). Each main becomes a declaration.

## R13. Widget executor

**Decision**: `WidgetExecutor` interface in `libs/dashboard-engine/src/ports/executor.ts`
(`publish(module)`, `render(moduleId, descriptor, window)`, `health()`, `limits()`),
`InProcessWidgetExecutor` wrapping the `PanelHost` built at
`apps/core-api/src/dashboards/dashboards.engine.ts:296`, and `SandboxWorkerWidgetExecutor`
calling `apps/sandbox-worker`'s controller over HTTP with the per-render capability token it
already expects (`apps/sandbox-worker/src/sandbox/capability-token-proxy.ts`). The in-process
default keeps `InProcessIsolation`; the sandbox path uses the worker's own `PanelHost`. The
sandbox-worker's `StubCodeGenerator` is replaced by receiving the compiled module from core-api
(publish), so codegen stays where the agent is.

**Rationale**: the microVM app exists and is health-checked in every environment but nothing
calls it; the executor port is the missing selector, modelled on `DIAGNOSIS_EXECUTION`.

## R14. `AgentPorts` type across the ESM boundary

**Decision**: `libs/diagnosis-agent/src/ports.d.mts` declares `AgentPorts` (`data.query`,
`discover?`, `narrate?`, `finding`, `hypothesis`, `widget`, `proposal`, `room?.updates`,
`orgMemory?.query`) and `AgentContext`; `DiagnosisEngine` in `esm-loader.ts:7` types
`runInvestigation(ctx: AgentContext, ports: AgentPorts, ...)`; the four constructions
(`diagnosis.service.ts`, `chat-reaction.service.ts`, `verification.service.ts` via
`live-data.ts:228`, `scenario.mjs`) are typed against it. `tools.mjs` gains a JSDoc `@type`
import so the lib's own tests type-check against the same declaration.

## R15. Organization memory ports and the Zep adapter

**Decision**: `MemoryStore` and `MemoryRetriever` in `libs/org-memory/src/ports.ts`
(shapes in `data-model.md`), tokens `MEMORY_STORE` / `MEMORY_RETRIEVER`, resolver keyed on
`ORG_MEMORY_BACKEND`. `PostgresMemoryStore` / `PostgresMemoryRetriever` receive the raw SQL from
`apps/core-api/src/org-memory/org-memory.repository.ts` (write at `:126`, search at
`:245-269`); `OrgMemoryReadService` keeps its API as a thin caller; `diagnosis.service.ts`'s
direct `OrgMemoryRepository` citation write moves to `MemoryStore.recordCitation`.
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

`McpSourcePlugin` (`libs/signals/src/plugins/mcp/`) wraps any MCP server using
`@modelcontextprotocol/sdk@1.29.0`'s `Client` with the Streamable HTTP transport (already a
dependency of `apps/core-api`, used by `mcp-gateway`): `operations()` is `tools/list` filtered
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

**Decision**: `TriggerProvider` interface in `libs/triggers/src/provider.ts` (`id`,
`auth: { mode: 'hmac-sha256' | 'shared-header' | 'ingest-token'; secretRef; header?
}`, `maxBodyBytes`, `detects(body)`, `normalize(body, receivedAt)`, `resolveEntity(trigger)`,
`severity(trigger)`), a `TriggerProviderRegistry`, one generic `TriggerWebhookGuard` that
dispatches on the provider's auth mode (absorbing `pagerduty-signature.guard.ts`,
`opsgenie-webhook.guard.ts`, `alertmanager-webhook.guard.ts`, `github-webhook-signature.guard.ts`,
`buzz-webhook.guard.ts`, `slack-signature.guard.ts`), one generic body-limit middleware reading
`maxBodyBytes`, and one `POST /triggers/:provider` route beside the existing per-provider routes
(kept for one release for URL compatibility, each delegating to the registry). The 963-line
`normalize.ts` and the 11-arm `resolve.ts:131-293` chain split into per-provider files.
The two vocabularies (`libs/triggers/src/types.ts:5` and
`libs/contracts/src/trigger-events.ts:64`) unify on the contracts enum, which becomes the list
of registered provider ids asserted by a test (closes story #320's reconciliation).

**Rationale**: the worst seam in the map; the auth modes are exactly the three shapes the
existing guards implement (the Buzz guard's own comment names "pattern A" versus PagerDuty's HMAC).

## R18. On-call provider and integration capability ports

**Decision**: `OnCallProvider` in `libs/oncall/src/provider.ts` (`readOnCall`, `readSchedules`,
`readEscalationPolicy`, `defaultEscalationPolicyIds`, `page(draft)`), `PagerDutyOnCallProvider`
wrapping `libs/integrations/src/pagerduty-adapter.ts:192/236/295`, `InMemoryOnCallProvider`;
`EscalationChainSource` (`libs/oncall/src/types.ts:192`) loses `'pagerduty-policy'` in favour
of `'provider-policy'` with the provider id carried in provenance. `IntegrationsService`'s
provider-named methods (`integrations.service.ts:657-800`) become three capability ports
resolved per tenant from the registry by `Capability`: `OnCallReadPort`, `ChatPort`
(`sendMessage`, `lookupUser`, `ensureChannel`), `RelayPort`. `TeamsCommsAdapter` and
`TelegramCommsAdapter` are added to `libs/comms` behind `ChatPort` so `CommsService.adaptersFor`
(`comms.service.ts:81`) can hand them to the gate; `selectAdapter` gains `channelKinds()`.

## R19. Widget type plugins

**Decision**: `WidgetTypePlugin` in `libs/widget-catalog/src/plugin.ts` (`type`, `entry`
(catalog entry), `validate(data)`, `describeForAgent()`, `op` (the `OP_FOR` codegen mapping),
and a renderer registration on the UI side). `WIDGET_CATALOG` (`catalog.ts:30`) becomes the
registry's snapshot; `WidgetCard.tsx:109`'s switch becomes a `Record<WidgetType,
WidgetRenderer>` lookup in `libs/warroom-ui/src/widgets/registry.ts`; `codegen.mjs`'s `OP_FOR`
reads the plugin table. The text-scraping drift spec `libs/widget-catalog/test/drift.spec.ts`
is replaced by a test that the plugin table and `tools.mjs`'s fallback agree via the shared
export.

## R20. Remediation adapter

**Decision**: `RemediationAdapter` in `libs/remediation/src/adapter.ts` with `describe()`,
`dryRun(proposal)`, `capabilities()` only; a type-level test (`Expect<Equal<keyof
RemediationAdapter, 'name' | 'describe' | 'dryRun' | 'capabilities'>>`) plus a source-scan
spec fails if an `execute`, `apply` or `rollback` member is added. Only `InMemoryRemediationAdapter`
ships (a `describe`/`dryRun` echo); no production adapter is built, in line with Principle V.

## R21. Authorizer

**Decision**: `Authorizer` in `libs/auth/src/authorizer.ts` (`check`, `write`, `read`,
`listObjects`), `OpenFgaAuthorizer` wrapping `libs/auth/src/openfga.service.ts:111` with the
model at `:41` unchanged, `InMemoryAuthorizer` implementing the same relation semantics for the
tuples the tests use. The 15 importers switch to the token.

## R22. Audit sink

**Decision**: rename `libs/dashboard-engine/src/ports/ports.ts:83`'s `AuditSink` to
`RenderAuditSink` (its two implementations updated), then introduce `AuditSink` in
`libs/observability/src/audit/audit-sink.ts` (`record`, `append`, `verifyChain`),
`PostgresAuditSink` (today's `AuditService` internals), `InMemoryAuditSink`, and a
`FanOutAuditSink` so a second sink can receive entries (spec US5 scenario 4). `AuditService`
keeps its class for the 39 importers and delegates.

## R23. Feature flags via OpenFeature

**Decision**: `@openfeature/server-sdk@1.23.0` (+ `@openfeature/core@1.12.0`), a
`BuiltinFlagProvider` implementing `Provider` that resolves from plan entitlements
(`billing.service.ts:55`) and env booleans (`libs/config/src/validate-flag.ts`), and a
`FlagsService` wrapping `OpenFeature.getClient()` with tenant id in the evaluation context. A
second provider (`flagd`) is wired by selector for evaluation but not run in CI. Sources:
[OpenFeature Node SDK](https://openfeature.dev/docs/reference/technologies/server/javascript/),
[Provider spec](https://openfeature.dev/specification/sections/providers/).

## R24. Workflow runner

**Decision**: `WorkflowRunner` in `apps/core-api/src/workflows/runner.port.ts` (`start`,
`signal`, `status`), `StepWorkflowRunner` wrapping `workflow-step-runner.service.ts:45`,
`InMemoryWorkflowRunner`. No durable engine is adopted in this feature; the port exists so a
Temporal or Inngest evaluation is a resolver arm.

## R25. Per-phase pull requests

**Decision**: four PRs to `dev`, each from this branch's history sliced by phase
(`pluggable-core/phase-0` … `phase-3`), stacked in order. `tasks.md` groups tasks by phase
with a checkpoint task per phase that runs `pnpm nx affected -t lint,typecheck,test` and the
relevant conformance suites. The `dev` push after each merge runs the Testcontainers suite.

## R26. Test strategy

- Every port: conformance suite in the lib; the in-memory implementation runs it in the lib's
  Jest project; production implementations run it in core-api's integration project
  (Testcontainers: Postgres with pgvector, Redis, NATS, OpenFGA, OpenBao). Run one suite at a
  time locally with the heap flag (memory note in `integration-tests-local-caveats`).
- Guard specs per R2 and R20.
- Default-behaviour proof: the existing unit and integration suites unchanged, plus one
  "selectors default" spec asserting every selector's default resolves to the pre-feature class.
- Zep adapter: unit tests on a recorded fixture; integration test skipped unless `ZEP_API_KEY`
  is set.
- MCP source: fixture MCP server replaying the `mcp-grafana` capture.
