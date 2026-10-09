# Implementation Plan: Pluggable Core

**Branch**: `20260906-202137-pluggable-core` | **Date**: 2026-09-06 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/20260906-202137-pluggable-core/spec.md`; inventory
from `docs/architecture/pluggability-map.md`; decisions in [research.md](research.md).

## Summary

Make every swappable component of the core follow the one plugin contract the codebase already
uses for the CXI context driver: a port in a pure lib with `name` and `capabilities()`, a DI
token, a resolver function selected by one validated config value that fails closed, a
`useFactory` provider entry, a conformance suite, an in-memory implementation, and a guard spec
that fails when a consumer bypasses the token. Apply it in four phases, each its own PR to
`dev`, each leaving every default equal to today's behaviour: Phase 0 (mail, model provider,
billing port, dead CQRS removal, secrets factory dedupe plus an OpenBao-backed `vault` arm);
Phase 1 (Redis triad, event bus, scheduled-job registry with structural single-owner, entrypoint
bootstrap, widget executor with the sandbox worker's missing routes, typed agent ports); Phase 2 (organization memory ports with
Postgres, in-memory and Zep implementations; telemetry source factories plus a generic MCP
source with full integration Definition of Done; trigger providers with the two source enums
unified; on-call provider; integration capability ports so Teams and Telegram can send);
Phase 3 (widget type plugins, propose-only remediation adapter, authorizer, audit sink,
OpenFeature flags, workflow runner).

## Technical Context

**Language/Version**: TypeScript 5.6 on Node (NestJS 11.1.28); the diagnosis agent lib is ESM
(`.mjs`) reached from CommonJS through `esm-loader.ts`.
**Primary Dependencies**: NestJS 11, Prisma 6.19, zod 3 (libs) and zod 4 (agent, MCP SDK),
ioredis 5.11.1, nats 2.29.3, `@openfga/sdk` 0.8.1, stripe 17.7.0, nodemailer 6.10.1,
`@nestjs/schedule` 5.0.1, `@strands-agents/sdk` 1.10.0, `@modelcontextprotocol/sdk` 1.29.0
(added to `libs/signals`), socket.io 4.8.3. New: `@getzep/zep-cloud` 3.28.0,
`@openfeature/server-sdk` 1.23.0 + `@openfeature/core` 1.12.0, `@anthropic-ai/sdk` ^0.109.1
(Strands' optional peer for `AnthropicModel`); registry versions checked 2026-09-06, pinned at
install. Removed: `@nestjs/cqrs` 11.0.3.
**Storage**: Postgres (pgvector, citext, RLS) unchanged; Redis; NATS JetStream; S3-compatible
object store; OpenBao/Vault KV v2 (new, optional); Zep Cloud (new, optional).
**Testing**: Jest per project (`pnpm test`), Testcontainers integration suites in core-api
(`pnpm nx run-many -t test:integration`; run one at a time locally with the heap flag), the
existing source-scan guard specs, and one conformance suite per port.
**Target Platform**: Linux containers; the same `core-api` image runs as four processes
(`BACKGROUND_ROLES`, `REALTIME_MODE`); AWS EC2 Compose is the live deployment.
**Project Type**: Nx + pnpm monorepo of NestJS apps and pure libs.
**Performance Goals**: no regression on the existing paths; port indirection adds one virtual
call. The scheduled-job lock adds one Redis round trip per job run.
**Constraints**: every selector defaults to today's behaviour; no product guardrail weakened;
all existing tests green; per-phase PRs each leave the product working; the private repo's
Actions budget (integration suite runs only on the `dev` push).
**Scale/Scope**: 22 ports, ~35 new files per phase on average, touching ~200 existing files
across four phases; one new lib (`libs/kv`) plus port files in existing libs, one new
integration (`mcp-server`) with its docs page, two new routes on the sandbox worker.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | Adopted: OpenBao (Vault-compatible KV v2, MPL, Linux Foundation) for the `vault` secrets arm (R7); OpenFeature SDK for flags (R23); Zep Cloud SDK for memory (R15); MCP SDK already in use for the generic source (R16); `@nestjs/schedule`'s `SchedulerRegistry` for jobs (R11). Built: the ports themselves and in-memory implementations, which are Landfall's own seams. Rejected alternatives recorded per decision in `research.md` (node-vault, `@nestjs/cache-manager`, an LLM gateway as the only abstraction, Infisical, Mem0/Cognee). No new plumbing is built where an adopted component exists. |
| II. Security & tenant isolation | PASS | New routes: `POST /triggers/:provider` (guarded by the same `TriggerWebhookGuard` modes the per-provider guards use today, plus a Caddy `handle /triggers/*` entry below the Slack route, R17), `GET /health/jobs` (read-only, no tenant data, R11), and `POST /sandbox/publish` / `POST /sandbox/render` on the sandbox worker behind a service-to-service bearer token `SANDBOX_WORKER_TOKEN` (R13). No new tables. Secrets: the `vault` backend goes through `SecretsBackend` (R7); the MCP source's bearer token is a `secret` config field stored through the same store as every integration credential (R16). Cross-tenant: memory conformance suite asserts tenant isolation on every backend (R15, spec US3 scenario 6); Zep uses one graph per tenant; `withTenant` and RLS unchanged (map §3.3 Persistence). `InMemory*` implementations throw in production (R1). |
| III. Stateless & N-up safe | PASS | `ScheduledJobRegistry` (owned by `ScheduledJobsModule`, mounted in the API and worker roots only) gates every job on `runsBackgroundRole` and wraps each run in `DistributedLock` (R11), replacing 10 copied guards on the sweep jobs with a structural rule. The event bus port keeps NATS durable consumers; the in-memory bus is test-only. The Redis triad keeps all shared state in Redis (R9). The single-instance production deviation is not cited anywhere in this plan. |
| IV. Event-sourced truth & provenance | PASS | No timeline event shapes change. Memory extraction still reads admitted claims from the timeline and writes only through `MemoryStore` (R15). Removing `@nestjs/cqrs` removes an unused package, not the pattern: projections remain hand-written reactors over the bus (R8). `AuditSink` keeps the hash chain (`audit.hash.ts`, `audit.verify.ts` unchanged) and adds fan-out (R22). On-call provenance carries the provider id instead of a hardcoded name (R18). |
| V. Suggest only, one approval | PASS | `RemediationAdapter` has `describe`, `dryRun`, `capabilities` only, with a type-level and source-scan test forbidding `execute`/`apply`/`rollback` (R20). Teams/Telegram sends go through `CommsService.send` and `canSend`'s approval check, not a parallel sender (R18). The MCP source excludes any tool not annotated read-only (R16). |
| VI. Monorepo & NestJS | PASS | All code lands in `apps/` and `libs/` (new lib `libs/kv`; port files in existing libs). Ports use Nest providers (`useFactory`, `useExisting`), `SchedulerRegistry`, and typed config. The one wording to note: the principle names "CQRS for the event-sourced core"; the package `@nestjs/cqrs` has zero users (R8) and is removed; the pattern (timeline as truth, projections as reactors) is unchanged. Recorded here so the removal is not read as a deviation. |
| VII. Spec-driven, test-backed | PASS | `contracts/` carries one contract per port family; every port has a conformance suite run against every implementation (R26); guard specs per R2/R20; the "selectors default" spec proves today's behaviour; deterministic fixtures for the Zep adapter and the MCP source. |

**Integration Definition of Done** — the generic MCP source (`mcp-server`) is the one new
externally facing integration (clarified 2026-09-06: full DoD in this feature).

| Requirement | Status | Evidence |
|---|---|---|
| 1. Docs-site setup guide + annotated screenshots | PLANNED | `apps/docs/src/pages/integrations/McpServer.tsx`, route `/integrations/mcp-server`, `nav.ts` entry, `DocsIndex` card (R16). Screenshots owed by the operator at the end, as with prior features. |
| 2. Dynamic agent access via the signal catalog | PLANNED | `McpSourcePlugin` registers through `SourcePluginFactoryRegistry` like the nine existing sources, replacing both per-source chains (`tenant-credential-resolver.ts` and `proxy.ts`); no agent-side special-casing; `sc010-no-bespoke-wiring.spec.ts` stays green (R16). |
| 3. Can open an incident from its own signal | N/A, recorded | MCP servers are read-only tool sources with no outbound signal; documented in the "Triggering Integrations" area as not applicable, with the reason (R16). |
| 4. Shared "Integrations Architecture" page updated | PLANNED | `apps/docs/src/pages/architecture/Integrations.tsx` gains the factory registry and the MCP source (R16). |
| 5. Locally runnable with no real credentials | PLANNED | Fixture MCP server replaying a read-only `tools/list` + `tools/call` capture from a locally run `mcp-grafana` (R16). |

**Post-design re-check (after Phase 1)**: unchanged. Three things moved during design and are
recorded rather than hidden: (a) the clarification assumed a self-hosted Zep in the local
compose stack; Zep Community Edition is discontinued, so the adapter targets Zep Cloud and its
integration test is skipped without `ZEP_API_KEY` (R15); (b) `AuditSink` already exists as a
name in `libs/dashboard-engine`, so that one is renamed `RenderAuditSink` first (R22); (c) the
senior design review (below) corrected 31 claims, notably that the sandbox worker has no
publish/render routes today (R13), that the memory port must cover the repository's full
surface (R15), and that the authorizer, audit and workflow ports must be the existing surfaces
(R21, R22, R24).

**Mandatory senior design review** (constitution v1.3.0): run 2026-09-06 by an independent
reviewer with fresh context, opening every cited file; 14 MUST-FIX, 11 SHOULD-FIX, 6 NOTES, all
31 fixed, none deferred. Details and the reviewer-capability note are in `research.md` under
"Senior design review".

## Project Structure

### Documentation (this feature)

```text
specs/20260906-202137-pluggable-core/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── plugin-contract.md        # the five pieces, naming rule, guard spec, conformance rules
│   ├── config-selectors.md       # every selector, values, defaults, companions
│   ├── phase-0-ports.md          # MailTransport, ModelProvider, BillingProvider, SecretsBackend(vault)
│   ├── phase-1-ports.md          # KeyValueStore, DistributedLock, PubSub, EventBus, ScheduledJob, WidgetExecutor, AgentPorts
│   ├── phase-2-ports.md          # MemoryStore, MemoryRetriever, SourcePluginFactory, McpSourcePlugin, TriggerProvider, OnCallProvider, capability ports
│   └── phase-3-ports.md          # WidgetTypePlugin, RemediationAdapter, Authorizer, AuditSink, flags, WorkflowRunner
├── checklists/requirements.md
└── tasks.md                      # /speckit-tasks output
```

### Source Code (repository root)

```text
libs/
├── kv/                                   # NEW pure lib: KeyValueStore, DistributedLock, PubSub ports + in-memory impls + conformance
├── events/src/{event-bus.ts, in-memory-event-bus.ts, resolve-event-bus.ts, conformance/}
├── org-memory/src/{ports.ts, in-memory/, conformance/}   # ports cover the repository's full 15-method surface
├── org-memory/src/embedding.ts           # + dimensions capability
├── diagnosis-agent/src/{model-provider.d.mts, ports.d.mts, providers/*.mjs}
├── signals/src/plugins/{factory.ts, mcp/}, src/registry/factory-registry.ts
├── triggers/src/provider.ts                # pure interface only; implementations in core-api
├── integrations/src/{oncall-provider.ts, teams-adapter.ts (+send), telegram-adapter.ts (+send), mcp-server-adapter.ts}
├── comms/src/{teams-comms-adapter.ts, telegram-comms-adapter.ts}
├── widget-catalog/src/plugin.ts
├── warroom-ui/src/widgets/registry.ts
├── remediation/src/adapter.ts
├── auth/src/{authorizer.ts, openfga-authorizer.ts, in-memory-authorizer.ts, resolve-authorizer.ts}
├── observability/src/audit/{audit-sink.ts, postgres-audit-sink.ts, in-memory-audit-sink.ts, fan-out-audit-sink.ts}
├── observability/src/schedule/{scheduled-job.ts, registry.ts, decorator.ts}  # + deps on @landfall/config, @nestjs/schedule
├── dashboard-engine/src/ports/executor.ts # + rename AuditSink -> RenderAuditSink
├── config/src/config.schema.ts            # selectors + SANDBOX_WORKER_URL/TOKEN, WIDGET_DATA_ENDPOINT
├── config/src/index.ts                    # exports BackgroundRole
└── testing/src/type-assert.ts             # Expect/Equal helper (new)

apps/core-api/src/
├── ports-injected-by-token.spec.ts        # guard spec (R2)
├── selectors-default.spec.ts              # every default resolves to the pre-feature class
├── bootstrap/bootstrap-entrypoint.ts      # R12; each main keeps enableShutdownHooks() + listen()
├── mail/{mail-transport.port.ts, smtp-mail-transport.ts, in-memory-mail-transport.ts, resolve-mail-transport.ts}
├── billing/{billing-provider.port.ts, stripe-billing-provider.ts, resolve-billing-provider.ts}
├── secrets/{secrets.module.ts, resolve-secrets-backend.ts, vault-secrets-backend.ts}  # one SecretsBackend instance
├── diagnosis/{model-provider.token.ts, resolve-model-provider.ts}
├── kv/{redis-client.provider.ts, redis-kv.ts, redis-lock.ts, redis-pubsub.ts, resolve-kv.ts}
├── org-memory/{memory.tokens.ts, postgres-memory-store.ts, postgres-memory-retriever.ts, zep/, resolve-memory-backend.ts}
├── signals/tenant-credential-resolver.ts  # reduced to a registry lookup
├── triggers/{trigger-webhook.guard.ts, trigger-body-limit.ts, triggers-provider.controller.ts, providers/*.ts, registry.ts}
├── oncall/{oncall-provider.token.ts, pagerduty-oncall-provider.ts, resolve-oncall-provider.ts}
├── dashboards/{in-process-widget-executor.ts, sandbox-worker-widget-executor.ts, resolve-widget-executor.ts}
├── jobs/{scheduled-jobs.module.ts}        # owns ScheduleModule.forRoot(); mounted in AppModule + WorkerAppModule only
├── flags/{flags.module.ts, builtin-flag-provider.ts, resolve-flag-provider.ts}
├── workflows/{runner.port.ts, step-workflow-runner.ts, resolve-workflow-runner.ts}
└── health/jobs.controller.ts

apps/sandbox-worker/src/sandbox/           # + POST /sandbox/publish, POST /sandbox/render, bearer guard (R13)
deploy/aws/modules/app_instance/templates/Caddyfile.tftpl  # handle /triggers/* below /triggers/slack/* (R17)
apps/docs/src/pages/integrations/McpServer.tsx, nav.ts, pages/architecture/Integrations.tsx
docs/architecture/pluggability-map.md      # grades updated per phase (FR-012)
```

**Structure Decision**: ports live in the pure lib that owns the concern (or `libs/kv` where no
lib exists), NestJS wiring (tokens, resolvers, production implementations that need Nest
services) lives in `apps/core-api`, following the CXI split (`libs/cxi` port,
`apps/core-api/src/edge` drivers). In-memory implementations live with the port so libs' own
Jest projects run the conformance suite without core-api.

## Phase plan (each phase is one PR to `dev`)

| Phase | PR title | Ports | Checkpoint |
|---|---|---|---|
| 0 | feat(pluggable-core): plugin contract and Phase 0 ports | MailTransport, ModelProvider, BillingProvider, SecretsBackend dedupe + vault, CQRS removal, guard spec, selectors-default spec, contract doc | all suites green; `MAIL_TRANSPORT=memory` and `MODEL_PROVIDER=memory` boot; OpenBao integration test passes |
| 1 | feat(pluggable-core): plumbing ports | KeyValueStore, DistributedLock, PubSub, EventBus, ScheduledJob registry, bootstrap helper, WidgetExecutor + sandbox routes, AgentPorts | 0 `new Redis(` outside `apps/core-api/src/kv` and the Socket.IO keepers; 0 `@Cron` and 0 `ScheduleModule.forRoot()` outside `ScheduledJobsModule`; two-worker single-owner test; sandbox render parity test; structural entrypoint spec green |
| 2 | feat(pluggable-core): memory, sources, triggers, on-call | MemoryStore/Retriever (postgres, memory, zep), SourcePluginFactory + McpSourcePlugin + docs, TriggerProvider + enum unification, OnCallProvider, capability ports + Teams/Telegram comms | memory conformance on three backends; MCP fixture replay; every pre-existing trigger fixture still opens an incident; Teams/Telegram gate test |
| 3 | feat(pluggable-core): long-lived contracts | WidgetTypePlugin, RemediationAdapter, Authorizer, AuditSink, OpenFeature flags, WorkflowRunner | widget plugin round-trip; remediation shape test; permission tests on in-memory authorizer; audit fan-out test; flag per-tenant test |

Each PR updates `docs/architecture/pluggability-map.md` grades for the ports it ships (FR-012).

## Complexity Tracking

No Constitution Check row is below PASS. Two items are recorded for visibility, not as
violations:

| Item | Why | Simpler alternative rejected because |
|---|---|---|
| A fourth PR-sized phase rather than one PR | Clarified 2026-09-06; ~200 touched files in one PR is unreviewable and collides with parallel agents on `dev` | One PR was offered and declined |
| A new lib (`libs/kv`) instead of placing the Redis ports in `libs/observability` | The KV/lock/pub-sub concern is not observability and would drag ioredis types into a lib that must stay pure | Placing the ports in core-api would make lib-level tests (events, org-memory) depend on core-api |

**Analysis findings** (`/speckit-analyze`, 2026-09-06): 0 critical, 2 medium (negative selector
tests, stale `upsertEntries` wording), 7 low; all applied in the artifacts before implementation.
Follow-ups recorded for after this feature: a Graphiti-server memory adapter (self-hosted
alternative to Zep Cloud), `flagd` in CI, a second on-call provider before Opsgenie's 2027-04-05
shutdown, and a Postgres advisory-lock `DistributedLock` for deployments without Redis.

**Follow-ups found during implementation** (T125, 2026-09-07): a dedicated
`grafanaWebhookSecretHash` column (Grafana triggers use the org ingest token as their shared
secret until then); Zep episode paging beyond the 5000-episode `lastn` ceiling; the sandbox
worker's isolation technology (it runs the same in-process `PanelHost` behind a network boundary;
microVM isolation remains future work); `@openfeature/flagd-provider` is not installed, so the
`flagd` selector is recognized but fails closed until it is; the remediation adapter has no
selector in the schema (only an explicit `REMEDIATION_ADAPTER=memory` for tests); the MCP docs
page screenshots and the Caddy `handle /triggers/*` Terraform apply are owed by the operator.
