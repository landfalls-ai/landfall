# Landfall

**Landfall** (situation room) — an agentic, conversation-first incident-response platform. This repo is the monorepo for the platform; see [`PRODUCT_PLAN.md`](./PRODUCT_PLAN.md) for the product vision and [`specs/001-base-infrastructure/`](./specs/001-base-infrastructure/) for the current spec, plan, and tasks.

> Naming: the platform is **Landfall**; a single per-incident workspace inside it is a **war room**.

## What the base platform does

The foundation (feature `001-base-infrastructure`) is complete and integration-tested end-to-end:

- **Self-service onboarding** — native email+password register/login → create an organization → dedicated, isolated tenant at `/o/<slug>`.
- **Team & access** — invitations with seat limits; **RBAC + fine-grained authorization** (OpenFGA); enterprise **OIDC SSO** config and **SCIM 2.0** provisioning (with prompt deprovision).
- **Subscription billing** — Stripe-backed plans/entitlements (seats + feature flags), webhook lifecycle, no card data stored.
- **Incident event backbone** — append-only, optimistic-concurrency event store with projections and replay; **multi-instance realtime** over WebSocket.
- **Security & ops** — tenant isolation enforced at the DB via Postgres RLS (non-superuser role); immutable, hash-chained **audit log**; **OpenTelemetry** tracing with cross-service context propagation; helmet + rate limiting.

## Incident-response capabilities

On top of the base platform, the war room ships the agentic incident flow (each feature has a full `specs/NNN-*/` artifact set + shipped code):

- **Investigate & visualize** — a Diagnosis agent (Strands on Claude/Qwen, propose-only) investigates via read-only credential-proxied signals and builds a live dashboard canvas from executed widget code (002/003/004/005/013), with agnostic metric/log-group discovery.
- **Collaborate at the edge** — the `landfall` CLI + stdio-MCP **Edge Bridge** lets each member's local coding agent join the same incident timeline (006/012/021); members can **share artifacts** (`upload_artifact` → sandboxed-iframe viewer, 025), and a **chat-reactive agent** answers questions/@-mentions in-room (026).
- **Remediate under approval** — a single approval-gated executor (propose → dry-run → explicit human approval → execute at-most-once; dry-run `SimulationWriteAdapter` only) usable from the room or an edge agent (007), surfaced as **two propose-only tracks** — fast-stabilization + root-cause mitigation — in one live widget (027).
- **Coordinate humans** — stakeholder/status-update drafts + approval-gated Slack/Teams mirror (009); **on-call paging** reads PagerDuty and pages via Slack through the approval gate, mirrors a Slack channel, and shows on-call presence (028); real egress is credential- + admin-gated and default-OFF.
- **Trust the record** — a **context-vetting** layer quarantines corroborated wrong context out of both the agent context window and the room feed, hide-not-delete (029); an **admission gate** stages *claims* (findings/hypotheses/causal claims/directives — never ordinary chat) until they earn entry into shared context by an explainable, replayable decision that no agent quorum can satisfy alone (034, `ADMISSION_GATE_ENABLED`, default-OFF); the **scribe** projects a postmortem draft (root cause + timeline + per-participant + remediation + wrong-context summary + a segregated "considered, not admitted" appendix) (008); **voice** collaboration transcribes into the timeline + postmortem (020).
- **Triage & operate** — multi-source triggers normalize Datadog/Coralogix/Grafana alerts + similar-incident retrieval (011); an **org dashboard** shows MTTR/MTTA + an incidents explorer + an integrations wizard for 10 real providers with live health checks (018/019); a minimal war-room chrome shows a human-readable incident id (`{org} {number}`, never a raw UUID) + a left-edge collapsible side menu (closed by default, coexists with the right-docked chat) + profile settings, and a cleaner canvas (no redundant title, clear empty state) (031).
- **Mobile access (read-only)** — a hosted remote MCP gateway (see below) lets Claude iOS / ChatGPT iOS ask about live incidents (030).

## Stack

pnpm + Nx monorepo · NestJS 11 (TypeScript, Node 22) · React + Vite · PostgreSQL 16 (RLS, pgvector) · Redis/Valkey · NATS JetStream · Keycloak · OpenFGA · Stripe · OpenTelemetry. See [`specs/001-base-infrastructure/research.md`](./specs/001-base-infrastructure/research.md) for the technology decisions.

## Prerequisites

- Node.js 22 LTS with `corepack enable` (provides pnpm)
- Docker + Docker Compose

## Bootstrap & run locally

```bash
pnpm install
cp .env.example .env
pnpm dev:up                    # start local deps (postgres, valkey, nats, keycloak, openfga, mailhog, stripe-mock)
pnpm nx run persistence:db:generate   # generate the Prisma client
pnpm nx serve core-api         # run a service (or: pnpm serve for all)
```

> After pulling recent work, re-run `pnpm install` — features 025/028/030 add `@aws-sdk/client-s3`, `@slack/web-api`, `@pagerduty/pdjs`, and `@modelcontextprotocol/sdk`. Local dev/tests use `db push` (which picks up the schema through migration `0010_incident_number`, the per-org incident number); apply **migrations** in production.

Verify a service is healthy:

```bash
curl localhost:3001/health/ready
curl localhost:3001/            # -> {"service":"core-api","status":"ok","env":"development"}
```

Local dependency endpoints: Keycloak `:8080`, OpenFGA `:8081`, MailHog UI `:8025`, stripe-mock `:12111`.

## Add a new service

New services inherit the shared foundations (typed config, health, structured logging + OpenTelemetry, auth + tenant context, audit) with no boilerplate copying:

```bash
pnpm nx g @landfall/workspace-plugin:service my-service
pnpm nx serve my-service
```

## Test & verify

```bash
pnpm lint                       # nx run-many -t lint
pnpm typecheck                  # nx run-many -t typecheck (all projects)
pnpm test                       # unit tests
pnpm build                      # build all
pnpm nx run-many -t test:integration   # integration tests (Testcontainers: real Postgres/Redis/NATS/OpenFGA/MailHog)
pnpm nx contracts:gen-client    # regenerate the typed API client from contracts/openapi.yaml
```

CI (`.github/workflows/ci.yml`) has two jobs: **verify** (install → generate Prisma client → lint → typecheck → test → build) and **integration** (the Testcontainers suites). Both gate merges to `main`.

To run the local observability stack (OTel Collector + Tempo + Prometheus + Grafana on `:3300`):

```bash
docker compose -f deploy/docker/docker-compose.yml --profile observability up -d
```

## Layout

```
apps/       gateway (edge/BFF + tenant routing), core-api, billing, sandbox-worker, web (React)
libs/       platform: config, observability, persistence, auth, events, entitlements, contracts, testing
            incident: diagnosis-agent, dashboard-engine, signals, simulation, triggers, remediation,
                      dual-track, scribe, comms, oncall, vetting, voice, edge-consolidation, edge-bridge,
                      artifacts, mcp-gateway, integrations, org-metrics
tools/      workspace-plugin (Nx service generator)
deploy/     docker (compose + Dockerfiles + Keycloak/OpenFGA bootstrap), helm + argocd (K8s),
            fly (Fly.io app configs) + DEPLOY.md (Vercel web + Fly services)
specs/      Spec-Driven Development artifacts (spec, plan, research, data-model, contracts, tasks)
```

## Production notes

- **Database role**: production sets `DATABASE_URL` to the least-privilege **`landfall_app`** role (created in migration `0006`) — `NOSUPERUSER`/`NOBYPASSRLS`, so Postgres **row-level security is actually enforced** (local dev/tests use the superuser + `db push` for convenience). Apply **migrations** (not `db push`) in production; pre-tenant `/o/:slug` → tenant resolution uses the `landfall_resolve_tenant_by_slug` SECURITY DEFINER function. See `libs/persistence/README.md`.
- **Deploy**: two supported paths. (1) **Vercel + Fly.io** — the web SPA on Vercel and each NestJS service + managed data (Postgres/Redis/NATS/OpenFGA/Keycloak) on Fly.io, driven by `.github/workflows/deploy.yml`, the `deploy/fly/*.toml` app configs, and the `deploy/*.sh` operator scripts; step-by-step in **`deploy/DEPLOY.md`**. (2) **Kubernetes** — containerized services via the Helm chart in `deploy/helm/landfall` (per-service Deployment/Service/HPA, `/health/live`+`/health/ready` probes, `replicas: 2`), delivered by Argo CD (`deploy/argocd/`), with secrets provisioned by the External Secrets Operator (`deploy/external-secrets/`). Load-test script in `deploy/load/`.
- **Externally-gated items** not exercised locally: finalizing Keycloak Organizations + the OpenFGA model against a live cluster, and a full enterprise SSO login (needs a real external IdP).

## Mobile MCP access (read-only, feature 030)

On-call from your phone? Point a **mobile MCP client** (Claude iOS / ChatGPT iOS) at Landfall to **ask about live incidents** — no laptop, no local process. It is a **read-only lens**: you can list ongoing incidents and read status/summary/shared-context, but you cannot post, propose, approve, or execute anything.

1. Enable the gateway on the server: set `MCP_GATEWAY_ENABLED=true` (default off — it is a new internet-facing surface).
2. In your mobile MCP client, add a connector/server pointing at your org's endpoint: `https://<host>/o/<your-slug>/mcp`.
3. Authenticate: the client discovers OAuth automatically (MCP authorization discovery → your existing Keycloak identity). Clients that support **Dynamic Client Registration** auto-register; otherwise the pre-registered `landfall-mobile` public PKCE client is used. Sign in with your organization identity.
4. Ask: e.g. *"What incidents are ongoing?"*, *"What's the status of the checkout outage?"*, *"What has the investigation found so far?"*.

Each session is scoped to **your tenant and only the incidents you're authorized to see** — two different orgs each reach only their own scope, never each other's. The four available tools are `list_incidents`, `get_incident_status`, `get_investigation_summary`, and `read_shared_context`. See `EDGE_AGENT_INTEGRATION.md` §5.2.1 and `specs/030-mobile-mcp-access/`.

## Development process

This project uses Spec-Driven Development (Spec Kit) — features flow through spec → clarify → plan → tasks → implement. See [`CLAUDE.md`](./CLAUDE.md) and the project constitution at [`.specify/memory/constitution.md`](./.specify/memory/constitution.md).
