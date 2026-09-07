# Landfall plugin surface map

Mapped against `origin/dev` at `a67dcc7b` on 2026-09-06. The question this answers: which parts of
the core can be put behind an interface and swapped for another implementation, open-source
component, or third-party service, the way Kubernetes swaps a runtime (CRI), a network (CNI) or a
storage driver (CSI) without touching the scheduler.

## 1. Verdict

The repo already contains the Kubernetes idiom, done properly, in six places. Every one of those six
has an interface in a pure lib, a DI token, config-driven selection, and more than one
implementation. The rest of the core is concrete: it works, but nothing can be swapped without a
code change.

| Grade | Meaning | Count |
|---|---|---|
| A | interface, registry or token, more than one implementation | 10 |
| B | interface, one implementation | 12 |
| C | concrete class, injected by token, swappable with a small change | 9 |
| D | tightly coupled, provider name or `new` in the call sites | 22 |

**Shipped state.** The grades above and in section 3 describe the code as it was audited; they are
not aspirational. The pluggable-core feature (`specs/20260906-202137-pluggable-core/`) lands as four
PRs to `dev`, and each PR updates the section 3 grades for exactly the ports it ships, so a grade in
this document is a claim about merged code. Phases: Phase 0, plugin contract and the mail, model
provider, billing and secrets ports (shipped on this branch, PR pending); Phase 1, plumbing ports: key-value store,
lock, pub/sub, event bus, scheduled jobs, widget executor, agent ports (shipped on this branch, PR pending); Phase 2,
memory, sources, triggers and on-call (shipped on this branch, PR pending); Phase 3, long-lived contracts (shipped on this branch, PR pending): widget type
plugins, remediation adapter, authorizer, audit sink, feature flags, workflow runner (not yet
shipped).

The six templates to copy, in order of maturity:

1. `ContextDriver` (`libs/cxi/src/driver.ts:47`) — interface, `CONTEXT_DRIVER` symbol token,
   `useFactory` keyed on the `CONTEXT_DRIVER` env var, `capabilities()` negotiation, typed error
   taxonomy, and a driver-agnostic conformance suite. Postgres, gRPC and in-memory drivers.
2. `SourcePlugin` + `PluginRegistry` (`libs/signals/src/plugins/plugin.ts:22`,
   `registry/registry.ts:65`) — nine telemetry providers; read-only by construction; failures become
   `partial` results instead of throws; per-tenant override via
   `{ provide: PluginRegistry, useExisting: TenantPluginRegistry }`.
3. `SecretsBackend` (`apps/core-api/src/integrations/secrets-backend.port.ts:9`) — abstract class
   as its own token, `INTEGRATION_SECRETS_BACKEND=aws|memory|vault` factory.
4. `EmbeddingProvider` (`libs/org-memory/src/embedding.ts:22`) — Bedrock Titan or Ollama, selected
   by `LANDFALL_AGENT_PROVIDER`.
5. `CommsAdapter` (`libs/comms/src/adapter.ts:27`) — per-org runtime adapter list, simulation
   adapter always present and last.
6. `ReadinessCheck` (`libs/observability/src/health/readiness.ts:47`) — each entrypoint declares
   its own dependency set.

The "second brain" (org memory) is the case that motivated this map, and it is split: the embedding
side is grade A, but the store and the retriever are grade D. One repository class owns the raw
pgvector SQL, is injected by class in ten files, and the diagnosis service writes citations through it
directly. It cannot be replaced by Mem0, Zep or Cognee today without a code change. Section 5 covers
what that change is.

## 2. What "pluggable like Kubernetes" means for this codebase

Kubernetes plugin surfaces share five properties. `ContextDriver` already has all five, so the
standard below is a description of existing code, not a new invention.

| Property | Kubernetes | Landfall rule |
|---|---|---|
| Stable interface, owned by the core | CRI / CSI / CNI gRPC services | Interface lives in a pure `libs/*` package with no NestJS import. Abstract class when it can be a class (`ObjectStore`), `Symbol` token when it is a TS interface (`CONTEXT_DRIVER`). |
| Registration, not editing | kubelet flags, CSIDriver objects | Selection by env or per-tenant config through one `useFactory`; per-tenant override through a `useExisting` subclass. A new implementation is a new file plus one registration line, never a new `if` arm. |
| Capability negotiation | `GetPluginCapabilities`, feature gates | `name` + `capabilities()` on every plugin. Callers branch on capabilities, never on the plugin's name. |
| Conformance | CSI sanity tests, CNI spec tests | A driver-agnostic conformance suite every implementation must pass (`libs/cxi/conformance/`). |
| Safety in the shape | read-only volume modes, admission webhooks | Invariants are structural: `SourcePlugin` has no write method, `IssueTracker` omits `close`, remediation stays propose-only. A plugin cannot violate what the interface does not expose. |

The binding form of these five properties, with the checklist every new port must satisfy, is the
[plugin contract](./plugin-contract.md).

One more rule that Kubernetes learned late: **prefer an existing protocol as the contract** when one
exists. That is what makes "replace it without a code change" possible. S3 for bytes, OIDC and SCIM
for identity, OTLP for telemetry, the OpenAI chat shape for models, MCP for tool access, ACP for
coding harnesses, OpenFeature for flags, SMTP for mail, the Redis wire protocol for caches. Where
Landfall already sits on one of these, a swap is a URL change today (section 4).

## 3. Component inventory

Columns: what it is today, grade, the seam an interface would expose, what could stand behind it,
and the value of abstracting it. Effort is a T-shirt size for the abstraction work, not for adopting
any particular replacement.

### 3.1 Knowledge and shared context

| Component | Today | Grade | Seam | Candidates behind it | Value | Effort |
|---|---|---|---|---|---|---|
| **Org memory store + retriever** (`libs/org-memory/src/ports.ts`) | **Shipped (Phase 2)**: `MemoryStore` and `MemoryRetriever` over the repository's full surface, `MEMORY_STORE` / `MEMORY_RETRIEVER` tokens, `ORG_MEMORY_BACKEND` selector; `PostgresMemoryStore`/`Retriever` (today's SQL verbatim), `InMemory*`, `ZepMemoryStore`/`Retriever` (Zep Cloud: one graph per tenant, JSON episodes, edge search with validity windows; citations fall back to Postgres); admission guard on `applyWrite`; boot-time embedding-dimension check; conformance suite run on all three | **A** | exists | Mem0, Cognee, a Graphiti-server adapter as follow-ups; Qdrant, Weaviate, Milvus behind the retriever | The second brain is now a configuration choice | — |
| Embedding provider | Bedrock Titan v2 or Ollama `mxbai-embed-large` | **A** | exists | Any OpenAI-compatible embeddings endpoint (vLLM, LiteLLM, OpenAI, Voyage, Cohere) | Dimension must become a declared capability instead of a schema constant | XS |
| Context driver (CXI) | Postgres, gRPC, in-memory | **A** | exists | A hosted CXI service behind the gRPC driver | Already the template | — |
| Room state / context frame | Concrete `RoomStateService` in a file named `.port.ts`; 14 importers | **C** | `readFrame / readDelta / search / setPresence / listPresence` | A remote frame projector (for a hosted Edge) | Storage is already abstracted, so this is mechanical | S |
| Admission gate (vetting) | Pure quorum functions, data-driven gate mode; tokens exist for cycle-breaking only | **C** | `effectiveGate / decide / classify / explain` as a strategy inside `libs/vetting` | A policy engine (OPA, Cerbos) for orgs that want custom admission rules | The lib deliberately keeps one quorum implementation; abstract as a strategy, not a separate plugin | S |
| Redaction | `Redactor` interface with many rule implementations, but a compile-time `ALL_REDACTORS` array | **A-** | `register / redactText / redactDeep / checkNoResidualSecrets` | Microsoft Presidio, Nightfall, AWS Comprehend PII, TruffleHog rules | Per-tenant detector sets; runtime registration | XS |
| MCP gateway reader + tool catalog | `IncidentReader` interface exists, injected by concrete class; tools are const arrays | **B** | bind `MCP_INCIDENT_READER`; `ToolProvider` (`tools / dispatch / scopesFor`) | Third-party tool packs | Lets partners ship tool packs without editing four arrays | S |
| Artifacts policy | Pure policy functions, constants not injectable | **B** | `ArtifactPolicy` (`checkUpload / classifyRender`) + scan hook | ClamAV, VirusTotal, cloud malware scanning | Antivirus and per-tenant size or type policy | S |
| Object store | `ObjectStore` abstract class, one S3 impl, `useClass` | **B** | exists; add `OBJECT_STORE` env selection | MinIO, Ceph RGW, Cloudflare R2, SeaweedFS, GCS interop, Azure via gateway (all S3 API) | Already swappable by endpoint | XS |
| Scribe (postmortem) | Deterministic fold; redactor imported by name | **D** | `RecordProjector` (`getDraft / render / export / saveDraft`) with redactor injected | An LLM narrator, if ever wanted | Low; correct as deterministic code | S |

### 3.2 AI and agent

| Component | Today | Grade | Seam | Candidates behind it | Value | Effort |
|---|---|---|---|---|---|---|
| **Model provider** (`libs/diagnosis-agent/src/model.mjs`) | **Shipped (Phase 0)**: `MODEL_PROVIDER` token resolved by `resolve-model-provider.ts` (the single label table, on the CJS side so the run is visible on the timeline even if the engine fails to load); `buildModel(config)` reads no env; ollama, bedrock, anthropic, openai-compatible, memory | **A** | `ModelProvider` (`createModel / modelLabel / capabilities / maxTokens`) with a `MODEL_PROVIDER` token, copying `EmbeddingProvider` | Anthropic direct, OpenAI, Vertex; gateways LiteLLM, Bifrost, Portkey, OpenRouter; any OpenAI-compatible server (vLLM, LM Studio) | Cost and quality control per tenant; kills a duplicated table guarded by a spec | S |
| Agent loop (Strands) | `DiagnosisEngine` interface in `esm-loader.ts:7`, one impl, `ctx: unknown, ports: unknown`, loaded through a `new Function` import | **B** | `runInvestigation / answerSingleTurn / describeDefaults / capabilities` | Anthropic Agent SDK, Vercel AI SDK, LangGraph, Mastra, OpenAI Agents SDK | Lets the loop be replaced or hosted without touching NestJS | M |
| **Agent ports** (the `ports` object) | **Shipped (Phase 1)**: `AgentPorts` / `AgentContext` declared in `libs/diagnosis-agent/src/ports.d.mts`, `checkJs` over the agent lib, the four constructions typed; surfaced and fixed a latent bug (the registry context hint never reached the opening prompt on live runs) | **A** | exists | — | Model and loop swaps are now type-safe | — |
| Prompts and persona | `composeSystemPrompt(orgInstructions)` plus a disjoint file-based persona pack for third-party harnesses | **C** | `PersonaProvider` (`basePrompt / hardRules / compose / openingPrompt`) | Persona packs as versioned files (the Buzz pack shape) | One persona contract for both the in-house agent and external harnesses | S |
| **Telemetry source plugins** | **Shipped (Phase 2)**: `SourcePluginFactory` + `SourcePluginFactoryRegistry`; one `factory.ts` beside each of the nine plugins carrying its zod credential schema and `buildFrom`; `tenant-credential-resolver.ts` and `proxy.ts` are lookups; plus the generic `McpSourcePlugin` (any MCP server, read-only tools only via `readOnlyHint`, real `mcp-grafana` capture as the local fixture) | **A** | exists | Datadog, Grafana, AWS, Honeycomb, Sentry, OpenObserve MCP servers connect with zero Landfall code | New sources: one factory file plus one registration line | — |
| Widget catalog + renderer + codegen | **Shipped (Phase 3)**: `WidgetTypePlugin` registry (`libs/widget-catalog/src/plugin.ts`, one plugin file per type), `WIDGET_CATALOG` is the registry snapshot, `WIDGET_RENDERERS` replaces the `WidgetCard` switches, `codegen.mjs`/`tools.mjs` read a generated CommonJS snapshot of the plugin table checked by the drift spec (the Go-CLI enum check stays) | **A** | exists | Third-party widget packs | A new widget type is one plugin file plus one renderer entry, both compile-time exhaustive | — |
| Widget execution | **Shipped (Phase 1)**: `WidgetExecutor` port (`WIDGET_EXECUTOR`), `InProcessWidgetExecutor` (default, byte-identical), `SandboxWorkerWidgetExecutor` over the worker's new `POST /sandbox/publish` and `/render` routes behind a bearer token, `InMemoryWidgetExecutor`; parity integration test | **A** | exists | sandbox-worker (worker process), E2B, Daytona, Modal, Firecracker, gVisor as future isolation backends | The credential wall is now real when `WIDGET_EXECUTOR=sandbox-worker` | — |
| Remediation adapter | **Shipped (Phase 3)**: `RemediationAdapter` (`name`, `capabilities`, `describe`, `dryRun`; no execute-shaped member, enforced by a type-level assertion and a source scan that already caught a retired handler named `execute`), `InMemoryRemediationAdapter`, a `NullRemediationAdapter` default; nothing in the product calls `dryRun` yet | **A** | exists | Terraform plan, Argo CD diff, AWS SSM dry-run, Kubernetes dry-run as future `dryRun` backends | Propose-only is now a compile-time property of the port | — |
| Voice STT / media | Interfaces exist; mock implementations only, `new`'d in field initializers and asserted by a spec | **B** | exists; add `VOICE_STT` / `VOICE_MEDIA` tokens | Deepgram, AssemblyAI, Whisper (faster-whisper), LiveKit, Daily, Twilio | Unblocks a real voice room | S |
| Simulation scenarios | `SCENARIOS` keyed factory map, injected `TriggerGateway` | **A-** | exists | — | Scenarios are already data | — |
| Diagnosis execution placement | `DIAGNOSIS_EXECUTION=inline|queue` inside one class | **C** | strategy interface | Temporal, Inngest as a third placement | Good precedent for `WidgetExecutor` | XS |

### 3.3 Infrastructure plumbing

| Component | Today | Grade | Seam | Candidates behind it | Value | Effort |
|---|---|---|---|---|---|---|
| Persistence | `PrismaService extends PrismaClient`; 137 importers | **D** | Abstract tenancy (`withTenant`, `DbClient`), not the ORM | Any Postgres with pgvector + citext: RDS, Aurora, Neon, Supabase, Crunchy, CloudNativePG | Swapping the ORM is not worth it; the tenancy seam already exists | — |
| **Redis client** | **Shipped (Phase 1)**: `libs/kv` (`KeyValueStore`, `DistributedLock`, `PubSub` + in-memory impls + conformance), one shared ioredis client (`REDIS_CLIENT`), `KV_STORE` selector; the 15 hand-built clients are gone (raw client kept only where the semantics need it: rate window, throttler script, Socket.IO adapter/emitter, atomic GETDEL sites) | **A** | exists | Valkey, DragonflyDB, KeyDB, ElastiCache (wire-compatible) | Highest-leverage dedupe done | — |
| Event bus | **Shipped (Phase 1)**: `EventBus` port (`EVENT_BUS`), `NatsEventBus` implements it, `InMemoryEventBus` with durable-resume semantics, conformance suite run in-memory and against JetStream; all 14 importers switched; NATS is never constructed under `EVENT_BUS=memory` | **A** | exists | NATS-compatible servers today; with the port: Kafka, Redpanda, RabbitMQ, Pulsar, Redis Streams | Tests run without NATS | — |
| Event store | **Shipped (Phase 0)**: `@nestjs/cqrs` and `ProjectionBase` removed; the outbox is a relay and projections are hand-written reactors | — | Delete the dead scaffolding; if a store is ever wanted, `EventStore` (`append / readStream / subscribeAll`) | Kurrent (EventStoreDB), Marten-style Postgres store | Removes weight; honest about what the timeline is | XS |
| Realtime | Socket.IO + Redis adapter; `REALTIME_MODE=local|remote`; `Emitter` construction copied in 4 entrypoints | **C** | `RealtimeTransport` (`bind / publishIncidentEvent / publishDelivery / publishPresence`) | Centrifugo, Soketi (Pusher protocol), Ably, Pusher, Supabase Realtime | Mode is switchable; transport is not | M |
| Token verification | Pure `verifyLandfallToken`, `jose` + JWKS | **B** | exists | — | Fine as-is | — |
| Tenant SSO (OIDC) | Protocol-level, one client factory, `openid-client` loaded in one place | **B** | exists | Any OIDC IdP today: Keycloak, Zitadel, Authentik, Ory, Okta, Auth0, Entra, WorkOS | Already protocol-shaped; nothing to add | — |
| Personnel IdP | Keycloak REST admin calls | **D** | `PersonnelDirectory` (`listUsers / roles`) | Zitadel, Authentik, Ory Kratos | Low priority; Landfall staff only | S |
| Authorization | **Shipped (Phase 3)**: `Authorizer` port (`check`, `writeTuples`, `deleteTuples`, the existing surface), `OpenFgaService` implements it with the model unchanged, `InMemoryAuthorizer` evaluates the same model JSON in-process (unions, intersections, differences, tuple-to-userset; no conditions or wildcards), `AUTHORIZER` selector, conformance suite run in-memory and against a real OpenFGA; the seven injectors switched | **A** | exists | SpiceDB, Permify, Auth0 FGA (OpenFGA API), Cerbos, Oso | Permission tests run without OpenFGA; a customer engine is one implementation | — |
| SCIM | Hand-rolled | **D** | `ProvisioningSource` | WorkOS, Keycloak or Zitadel SCIM, `scim-patch` | Low; standard is the contract already | S |
| Billing | **Shipped (Phase 0)**: `BillingProvider` abstract-class port, `StripeService` implements it, `InMemoryBillingProvider`, `BILLING_PROVIDER` selector; no behaviour change (billing work is frozen) | **A** | `BillingProvider` (`ensureCustomer / syncSubscription / portalSession / parseWebhook`) | Lago, Orb, Kill Bill, Paddle, Polar | Smallest external surface; standing rule says no billing work, so port only | S |
| Audit | **Shipped (Phase 3)**: `AuditSink` port (`record`, the existing surface; `verifyAuditChain` stays pure), `PostgresAuditSink` (today's chain verbatim), `InMemoryAuditSink`, `FanOutAuditSink` for secondary sinks, `AUDIT_SINK` / `AUDIT_SINK_FANOUT` selectors; `AuditService` delegates so its 39 importers are untouched; dashboard-engine's `AuditSink` renamed `RenderAuditSink`; conformance run in-memory and on Postgres | **A** | exists | immudb, a Rekor-style transparency log, SIEM export (Splunk, Elastic) as secondary sinks | Compliance export is a fan-out entry, not a change to 39 files | — |
| Secrets | **Shipped (Phase 0)**: one `SecretsModule` provides `SecretsBackend`; `vault` arm implemented as `VaultSecretsBackend` (OpenBao/Vault KV v2) with an OpenBao Testcontainer; AWS + memory + vault | **A** | exists | OpenBao, Vault, Infisical, Doppler, SSM | Implement the `vault` arm as OpenBao; dedupe the factory | S |
| Integration config store | `ConfigStore` interface, `CONFIG_STORE` token, Prisma impl | **B** | exists | — | — | — |
| Mail transport | **Shipped (Phase 0)**: `MailTransport` abstract-class port, `SmtpMailTransport` + `InMemoryMailTransport`, `MAIL_TRANSPORT` selector, conformance suite; `MailerService` delegates and its 14 importers are unchanged; still outside the comms gate | **A** | `MailTransport.send(to, renderedEmail)` — one method | SES, Postmark, Resend, SendGrid, Mailgun (SMTP relay today); Novu, Knock, Courier as notification infrastructure | Cheapest proof of the pattern; do it first | XS |
| Observability | OTel NodeSDK, exporters env-gated (`OTEL_*_EXPORTER`) | **C** | exists | Any OTLP backend: SigNoz, Grafana LGTM, Honeycomb, Datadog, Jaeger | Already protocol-shaped | — |
| Structured logging | `STRUCTURED_LOGGER` token | **B** | exists | Pino, OTel logs | — | — |
| Product analytics | `AnalyticsTransport` interface, PostHog or null-object | **B** | exists | Mixpanel, Amplitude, Segment, RudderStack, Umami | — | XS |
| Feature flags | **Shipped (Phase 3)**: OpenFeature server SDK with a `BuiltinFlagProvider` (plan entitlements, then the same env booleans `validatedFlag` reads), `FlagsService.isEnabled(key, { tenantId, plan })`, `FEATURE_FLAGS_PROVIDER` selector; `flagd` recognized but fails closed until its provider package is installed; `validatedFlag()` stays for module-graph gates | **A** | exists | flagd, Unleash, Flagsmith, GrowthBook, LaunchDarkly | Per-tenant rollouts become a provider swap | — |
| Rate limiting | `RedisThrottlerStorage implements ThrottlerStorage`, `new`'d in 3 root modules | **C** | exists (third-party interface); make it a shared provider | `@nestjs/throttler-storage-redis`, Envoy or Caddy limits | Dedupe | XS |
| Scheduler | **Shipped (Phase 1)**: `ScheduledJob` + `ScheduledJobRegistry` (`@ScheduledJobProvider()` discovered via `DiscoveryService`), one `ScheduledJobsModule` owning `ScheduleModule.forRoot()` and mounted in the API and worker roots only, every run under `DistributedLock`, `GET /health/jobs`; the 10 sweep guards deleted | **A** | exists | Temporal, Inngest, Hatchet, Restate, pg-boss, BullMQ | Single-owner enforcement is structural | — |
| Workflow engine | **Shipped (Phase 3)**: `WorkflowRunner` port (`runStage`, today's surface), `WorkflowStepRunnerService` implements it and is pure, the NATS subscription moved to a `WorkflowStepSubscriber` that calls the port, `InMemoryWorkflowRunner`, `WORKFLOW_RUNNER` selector | **A** | exists | Temporal, Inngest, Restate as a resolver arm | A durable engine evaluation no longer touches workflow definitions | — |
| Entrypoint bootstrap | **Shipped (Phase 1)**: `bootstrapEntrypoint()` shared by the five mains (telemetry, logger, Redis emitter/adapter over the shared client, throttler, probe skip); each main keeps its literal `enableShutdownHooks()` + `listen()` | **A** | exists | — | Deduplicated | — |

### 3.4 External integrations

| Component | Today | Grade | Seam | Candidates behind it | Value | Effort |
|---|---|---|---|---|---|---|
| Integration adapter registry | `IntegrationAdapter` + `IntegrationRegistry`, 18 providers (the `mcp-server` adapter added in Phase 2); three file edits per new provider | **A** | exists | — | Honest registry; the mock adapter is a real entry | — |
| Integration capability methods | **Shipped (Phase 2)**: `OnCallReadPort`, `ChatPort`, `RelayPort` resolved per tenant from the registry by `Capability` (`onCallReadPort(slug)`, `chatPort(slug, providerId)`, `relayPort(slug)`); provider-named methods reduced to deprecated delegates where an integration spec still names them | **A** | exists | — | Opsgenie on-call and Teams/Telegram sends are no longer blocked by the service's shape | — |
| Telemetry credential resolver | **Shipped (Phase 2)**: a registry lookup over `SourcePluginFactory` (see 3.2) | **A** | exists | — | The 9-arm chain is gone | — |
| **Trigger pipeline** | **Shipped (Phase 2)**: `TriggerProvider` (pure, `libs/triggers`) with ten implementations in core-api (cloudwatch, datadog, coralogix, sentry, pagerduty, opsgenie, github, alertmanager, buzz, grafana), a `TriggerProviderRegistry`, one `TriggerWebhookGuard` dispatching on `hmac-sha256` / `shared-header` / `ingest-token` (the six old guards are thin subclasses), per-provider body caps, a generic `POST /triggers/<id>` route beside the legacy routes, Caddy `handle /triggers/*` below the Slack entry; the two source vocabularies are one contracts list (`grafana` admitted with a real ingest path; story #320 closed) | **A** | exists | Standard Webhooks, CloudEvents, Svix / Hookdeck as an ingestion gateway | A new trigger source is one provider file plus one registration | — |
| Comms adapters | **Shipped (Phase 2)**: `channelKinds()` on `CommsAdapter`, `selectAdapter` prefers a kind match over list order; `TeamsCommsAdapter` and `TelegramCommsAdapter` over `ChatPort`, with real `sendMessage` on the Teams (incoming webhook, Adaptive Card) and Telegram (Bot API) integration adapters; both counted as real egress | **A** | exists | Novu, Knock, Courier, Apprise as multi-channel backends behind `ChatPort` | Configured Teams and Telegram channels now deliver approved messages | — |
| On-call and paging | **Shipped (Phase 2)**: `OnCallProvider` in `libs/integrations` (import direction preserved), `PagerDutyOnCallProvider`, `InMemoryOnCallProvider`, `ONCALL_PROVIDER` selector with per-tenant override (a tenant's misconfigured provider fails clearly, never the process default); `'pagerduty-policy'` replaced by `'provider-policy'` + `providerId` in provenance | **A** | exists | incident.io, Rootly, FireHydrant, Grafana OnCall / IRM, Squadcast. Opsgenie shuts down 5 April 2027 | A second provider is now one adapter file | — |
| Buzz bridge | `RelayClient` interface, one impl; lands on three existing seams with no new switch | **B** | exists | Other Nostr-relay hosts | The reference example of how a provider should land | — |
| Edge harness registry + ACP adapters | `HARNESSES` table (8 harnesses), `ADAPTER_PINS` with pin-test-promote guard specs | **A** | exists | Any ACP-speaking agent | Already protocol-shaped (ACP) | — |
| Web integrations UI | Rendered from the API's descriptor list; one hardcoded icon table | **A** | exists | — | — | — |

## 4. Replaceable today with no code change

These sit on a protocol already, so the swap is configuration or a URL.

| Component | Swap by | Options |
|---|---|---|
| Chat model | `OLLAMA_BASE_URL` (OpenAI-compatible) | vLLM, LM Studio, LiteLLM, Bifrost, OpenRouter, any OpenAI-compatible endpoint; `LANDFALL_AGENT_PROVIDER=bedrock` for Bedrock models |
| Embeddings | `OLLAMA_BASE_URL` + `OLLAMA_EMBEDDING_MODEL` | Any server exposing Ollama's `/embeddings`; Bedrock via `BEDROCK_EMBEDDING_MODEL_ID` |
| Object storage | `AWS_ENDPOINT_URL` | MinIO, Ceph RGW, R2, SeaweedFS, LocalStack |
| Redis | `REDIS_URL` | Valkey, DragonflyDB, KeyDB, ElastiCache, Upstash |
| Postgres | `DATABASE_URL` | RDS, Aurora, Neon, Supabase, Crunchy, CloudNativePG (must ship pgvector and citext) |
| NATS | `NATS_URL` | Any NATS 2.x server, Synadia Cloud |
| Tenant SSO | Per-tenant discovery URL | Any OIDC IdP |
| Tracing and metrics | `OTEL_EXPORTER_OTLP_ENDPOINT` | SigNoz, Grafana Tempo/Mimir, Honeycomb, Datadog, Jaeger |
| Mail | SMTP settings | SES, Postmark, Resend, SendGrid, Mailgun SMTP relays |
| Secrets | `INTEGRATION_SECRETS_BACKEND` | AWS Secrets Manager, in-memory, or `vault` (OpenBao/Vault KV v2 via `VAULT_ADDR`, `VAULT_TOKEN`) |
| Context log | `CONTEXT_DRIVER` + `CXI_ENDPOINT` | Postgres or a remote CXI gRPC service |
| Product analytics | `POSTHOG_KEY` | PostHog, or off |

Not replaceable today without code: the second brain store, the model provider beyond
OpenAI-compatible or Bedrock, the authorizer, the event bus family, the audit log, on-call, the
trigger sources, widget execution, and any voice provider.

## 5. The second brain, specifically

What exists in `libs/org-memory` and `apps/core-api/src/org-memory`:

- Extraction is deterministic and event-reactive (no LLM): admitted claims from closed incidents
  become memory entries, subjects come from a claim's origin.
- Storage is three Postgres tables with a `vector(1024)` column.
- Retrieval is hybrid: lexical plus cosine over pgvector, fused by reciprocal rank, degrading to
  lexical-only when the embedder fails.
- The single documented read seam is `OrgMemoryReadService.findRelevant / getSummary /
  getCitations`; the write path is `OrgMemoryRepository`, which diagnosis also calls directly.

To make it a plugin:

1. Define `MemoryStore` and `MemoryRetriever` in `libs/org-memory` (pure), with `capabilities()`
   declaring embedding dimension, temporal support, and whether the backend does its own
   extraction.
2. Bind `MEMORY_STORE` / `MEMORY_RETRIEVER` symbol tokens with a `useFactory` keyed on
   `ORG_MEMORY_BACKEND=postgres|mem0|zep|cognee`.
3. Move the pgvector SQL into `PostgresMemoryStore`; route the diagnosis citation write through the
   port; write a conformance suite (append, find, downgrade, citation, tenant isolation).
4. Keep extraction and admission in Landfall. A third-party memory layer replaces storage and
   recall, never the admission gate: only admitted claims may enter memory, and that rule is a
   Landfall invariant.

How the candidates fit:

| Candidate | Shape | Fit for incident memory |
|---|---|---|
| Zep / Graphiti | Temporal knowledge graph; every fact time-stamped with validity | Best conceptual match: incident facts have validity windows (the same idea `libs/edge-consolidation` already models) and "what was true at the time" is the postmortem question |
| Mem0 | Vector store with entity hints; largest community; simplest drop-in | Good default for "give me relevant prior incidents"; weaker on temporal reasoning |
| Cognee | Ingest-cognify-search pipeline, graph plus vector, runs on a single self-hosted Postgres | Fits the buy-over-build and self-host rules; a configurable extraction pipeline overlaps with Landfall's own extraction, so use storage and search only |
| Letta | Full agent framework that owns the agent | Wrong shape: Landfall owns the agent loop |
| Vector engine only (Qdrant, Weaviate, Milvus, pgvectorscale) | Replace the pgvector query, keep Landfall's tables | Right when the pain is scale or hybrid search, not memory semantics |

## 6. Why abstract at all: the value by kind

- **Replaceability and no lock-in.** Every grade-D row is a component that can only change with a
  pull request. Design partners with an existing bus, IdP, authorizer or vault will ask to bring
  their own; a port makes that a configuration conversation.
- **Deployment freedom.** The same interface serves SaaS, an all-on-Fly deployment, and an on-prem
  install for the anonymized large Israeli company on the design-partner list. Data residency
  becomes a driver choice.
- **Safety enforced by shape.** The propose-only rule, the comms approval gate, the read-only
  telemetry proxy and the admission gate are strongest when the interface has no method that could
  break them. A `RemediationAdapter` without `execute` cannot be misused by a plugin author.
- **Ecosystem leverage.** With an `McpSourcePlugin`, every vendor that ships an MCP server (nine do
  as of 2026, Datadog and Grafana among them) has written a Landfall telemetry integration. The
  ACP registry already gives the same effect for coding harnesses.
- **Testability.** In-memory implementations and a conformance suite replace the mocks that
  currently assert "no real adapter is constructed" (voice) or scrape source text for drift (widget
  catalog).
- **Less duplicated code.** Fifteen Redis constructions, ten copies of the cron ownership guard,
  five entrypoint bootstraps, two secrets factories, and a duplicated model-label table all exist
  because there is no seam to put the shared behaviour behind.
- **Cost control.** A `ModelProvider` and an LLM gateway make per-tenant model choice, fallback
  and spend caps a routing rule instead of a deploy.

## 7. Recommended sequence

Ordered by value per unit of effort, and so that each phase lands one template the next phase copies.

**Phase 0, proofs (XS each).** `MailTransport`; `ModelProvider` copying `EmbeddingProvider`;
`BillingProvider` port around Stripe; delete `@nestjs/cqrs` and `ProjectionBase`; dedupe the secrets
factory and implement the `vault` arm against OpenBao.

**Phase 1, plumbing (M each).** The Redis triad; `AgentPorts` as a real type across the ESM boundary;
`EventBus` port; `ScheduledJob` registry with structural single-owner enforcement; entrypoint
bootstrap helper; `WidgetExecutor` selecting in-process versus sandbox-worker.

**Phase 2, the seams customers hit (M to L).** `MemoryStore` + `MemoryRetriever` with a second
backend to prove the port; `SourcePluginFactory` and the generic `McpSourcePlugin`; `TriggerProvider`
with the two source enums reconciled (story #320); `OnCallProvider` with a second provider before the
Opsgenie shutdown; capability sub-ports on `IntegrationsService` so Teams and Telegram can send.

**Phase 3, longer-lived contracts (M to L).** `WidgetTypePlugin` registry; `RemediationAdapter`
designed propose-only; `Authorizer` port over OpenFGA; `AuditSink` with a SIEM export;
OpenFeature for flags; a workflow engine evaluation (Temporal, Inngest, Restate) against the
config-driven runner.

Each of these is a spec under `specs/` following the SDD workflow, with the senior design review
checking the reuse claims above against the live source.

## 8. The full proposal: NestJS DI plus resolver factories

One plugin contract applied uniformly, using the mechanics the repo already uses for
`ContextDriver`, `SecretsBackend` and `EmbeddingProvider`.

**Contract shape (five pieces per port).**

1. Port in a pure `libs/*` package with no NestJS import: a TS interface or abstract class, plus
   `readonly name` and `capabilities()`.
2. Token beside it: `Symbol('MEMORY_STORE')` for an interface, or the abstract class itself when the
   port can be a class.
3. A resolver function in its own file, `resolve-<port>.ts`, taking `AppConfigService` and any
   injected default. It switches on one config value, throws on unknown or half-configured values,
   and may return a Promise so drivers that need a handshake connect at boot and a failed
   connection fails bootstrap (the pattern in `apps/core-api/src/edge/resolve-context-driver.ts`).
4. A provider entry in the owning module:
   `{ provide: TOKEN, useFactory: resolveX, inject: [AppConfigService, DefaultImpl] }`.
5. A conformance suite in `libs/<port>/conformance/` that every implementation runs, including the
   in-memory one used by tests.

Consumers inject the token typed as the port and never name a concrete class. Callers branch on
`capabilities()`, never on `name`.

**Config is the registry.** Each port gets one zod-validated enum in
`libs/config/src/config.schema.ts` and one typed getter on `AppConfigService`. Every default is
today's behaviour.

| Variable | Values |
|---|---|
| `ORG_MEMORY_BACKEND` | `postgres` (default), `mem0`, `zep`, `cognee` |
| `MODEL_PROVIDER` | `ollama` (default), `bedrock`, `anthropic`, `openai-compatible`; replaces the three raw reads of `LANDFALL_AGENT_PROVIDER` |
| `MAIL_TRANSPORT` | `smtp` (default), `ses`, `postmark`, `resend` |
| `EVENT_BUS` | `nats` (default), `memory` |
| `KV_STORE` | `redis` (default), `memory` |
| `OBJECT_STORE` | `s3` (default), `memory` |
| `WIDGET_EXECUTOR` | `inprocess` (default), `sandbox-worker` |
| `ONCALL_PROVIDER` | `pagerduty`, `incidentio`, `grafana-oncall` |
| `AUTHORIZER` | `openfga` (default), `spicedb` |
| `INTEGRATION_SECRETS_BACKEND` | existing; implement the `vault` arm as OpenBao |

**Two selection levels.** Process level at boot through `useFactory` (one implementation per
container: memory, model, mail, bus, KV, object store, executor, authorizer). Tenant level at
request time through a subclass bound with `useExisting` that reads the org's configured provider
per call, as `TenantPluginRegistry` does over `PluginRegistry` (telemetry sources, comms, on-call,
and later a per-org memory backend).

**Safety lives in the port shape.** Ports omit what plugins must never do: `SourcePlugin` has no
write, `RemediationAdapter` has `describe` and `dryRun` but no `execute`, `MemoryStore` accepts
admitted claims only because extraction and the admission gate stay in Landfall.

**Prefer a protocol as the contract** where one exists: the OpenAI chat shape for models, S3 for
bytes, OTLP for telemetry, OIDC and SCIM for identity, the Redis wire protocol for KV, MCP for tool
access (the generic `McpSourcePlugin`), ACP for harnesses, OpenFeature for flags, Standard Webhooks
and CloudEvents for triggers.

**The second brain as the worked example.**

- `libs/org-memory/src/ports.ts`: `MemoryStore` (`upsertEntries`, `getById`, `listActive`,
  `recordCitation`, `downgrade`) and `MemoryRetriever` (`findRelevant`, `summary`, `indexEntry`),
  each with `capabilities()` declaring embedding dimension, temporal support, and whether the
  backend extracts on its own.
- `PostgresMemoryStore` and `PostgresMemoryRetriever` receive the raw pgvector SQL moved out of
  `OrgMemoryRepository`.
- `resolve-memory-store.ts` switches on `ORG_MEMORY_BACKEND`; the module binds `MEMORY_STORE` and
  `MEMORY_RETRIEVER`.
- The diagnosis service's direct citation write moves behind the port; `OrgMemoryReadService` keeps
  its API and becomes a thin caller of the retriever.
- Conformance: append, find, downgrade, citation, tenant isolation, degrade-to-lexical when
  embeddings fail. Postgres and in-memory pass first; the second real backend proves the port.
- The `vector(1024)` column becomes a boot-time capability check: a dimension mismatch between the
  embedding provider and the store fails bootstrap with a clear error.

**Guardrails on the work.** A spec test that fails when a consumer injects a concrete
implementation by class where a token exists, mirroring `diagnosis-launcher-only.spec.ts` and the
existing single-binding assertions. Conformance runs in CI for every implementation. No plugin may
weaken suggest-only remediation, the comms gate, the credential proxy, or tenant isolation.

## Sources

Codebase mapping was done against `origin/dev` `a67dcc7b`; every interface claim cites a file and
line above. External candidates were checked on 2026-09-06 against:

- Agent memory: [Codepointer comparison](https://codepointer.substack.com/p/agent-memory-systems-and-knowledge), [Hindsight self-hosted memory 2026](https://hindsight.vectorize.io/blog/2026/08/11/open-source-agent-memory-systems), [Graphlit survey](https://www.graphlit.com/blog/survey-of-ai-agent-memory-frameworks)
- Vector stores: [DEV comparison 2026](https://dev.to/arya_koste_5845807df94776/choosing-a-vector-database-in-2026-pgvector-vs-pinecone-vs-qdrant-vs-weaviate-vs-milvus-422k), [Firecrawl guide](https://www.firecrawl.dev/blog/best-vector-databases)
- LLM gateways: [PkgPulse Portkey vs LiteLLM vs OpenRouter](https://www.pkgpulse.com/guides/portkey-vs-litellm-vs-openrouter-llm-gateway-2026), [LiteLLM vs Portkey vs Bifrost](https://builderai.tools/blog/llm-gateway-comparison-litellm-portkey-bifrost)
- Observability MCP servers: [Datadog MCP launch](https://investors.datadoghq.com/news-releases/news-release-details/datadog-launches-mcp-server-provide-ai-agents-secure-real-time), [OpenObserve MCP guide](https://openobserve.ai/blog/mcp-servers-observability-guide/), [MCP.Directory Datadog vs Grafana vs Sentry](https://mcp.directory/blog/datadog-vs-grafana-vs-sentry-mcp-2026)
- Feature flags: [OpenFeature ports your code, not your flag data](https://stribog.com/blog/openfeature-flagsmith-unleash-self-hosted-feature-flags-runtime-control), [GO Feature Flag roundup](https://gofeatureflag.org/blog/best-opensource-feature-flag-tools)
- On-call: [Opsgenie shutdown guide](https://hyperping.com/blog/opsgenie-shutdown-alternatives-2026), [All Quiet migration targets](https://allquiet.app/blog/top-opsgenie-alternatives-and-migration-targets)
- Notifications: [Novu vs Knock vs Courier](https://www.pkgpulse.com/guides/novu-vs-knock-vs-courier-notification-infrastructure-2026)
- Workflow engines: [ZenML Temporal alternatives](https://www.zenml.io/blog/temporal-alternatives), [Comuvia durable execution](https://comuvia.ai/articles/durable-execution-for-ai-agents-temporal-vs-inngest-vs-restate-vs-prefect)
- Authorization: [PkgPulse OpenFGA vs Permify vs SpiceDB](https://www.pkgpulse.com/guides/openfga-vs-permify-vs-spicedb-zanzibar-authorization-2026), [Start with Identity comparison](https://startwithidentity.com/compare/openfga-vs-authzed-vs-cerbos/)
- Realtime: [Centrifugo](https://github.com/centrifugal/centrifugo), [Ably Centrifugo vs Socket.IO](https://ably.com/compare/centrifugo-vs-socketio)
- Sandboxes: [LogRocket sandbox platforms](https://blog.logrocket.com/comparing-ai-agent-sandbox-platforms-e2b-modal-daytona-and-more/), [Superagent benchmark](https://www.superagent.sh/blog/ai-code-sandbox-benchmark-2026)
- Identity: [Skycloak open source auth 2026](https://skycloak.io/blog/open-source-authentication-comparison-2026/), [Stribog Keycloak vs Authentik vs Zitadel](https://stribog.com/blog/keycloak-authentik-zitadel-self-hosted-identity-okta-exit)
- Secrets: [OpenLogic OpenBao vs Vault](https://www.openlogic.com/blog/hashicorp-vault-alternatives-openbao-vs-vault), [Keyway Infisical vs OpenBao](https://keyway.sh/articles/infisical-vs-openbao)
- Audit: [immudb 1.11 announcement](https://www.businesswire.com/news/home/20260505298955/en/Open-Source-Tamper-Proof-Database-Adds-Immutable-Audit-Logging-and-Expands-PostgreSQL-Compatibility), [Sigstore Rekor](https://docs.sigstore.dev/logging/overview/)
