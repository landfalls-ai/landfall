# Landfall

<img src="./docs/assets/voyage-storm-to-shore.gif" alt="A ship sailing through a storm to shore" width="100%" />

**Landfall** (situation room): Incidents fragment across Slack, Teams, Zoom, DMs and every responder's own coding agent. Landfall is the one war room where the whole crew works from the same live context. This repo is the monorepo for the platform; see [`PRODUCT_PLAN.md`](./PRODUCT_PLAN.md) for the product vision and [`specs/001-base-infrastructure/`](./specs/001-base-infrastructure/) for the current spec, plan, and tasks.

> Naming: the platform is **Landfall**; a single per-incident workspace inside it is a **war room**.
>
> That sentence above is the **canonical one-liner**, and it is deliberately the
> same words used on the marketing site (`apps/marketing/src/config.ts`,
> `ONE_LINER`), in its `<title>`/`<meta>`/JSON-LD, and on the docs index. Six
> different one-line descriptions of Landfall were in production simultaneously
> until 2026-08-17, which meant a reader who touched two surfaces met two
> different products. New copy should start from this sentence rather than
> inventing a seventh. Note "incident **response**", not "management".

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
- **Suggest, never execute** — Landfall does not approve or run a state-changing action, and offers no way to. An agent records a *suggestion* (what to change, its blast radius, how to undo it, the evidence it rests on); a human applies it outside Landfall and records that they did. Suggestions are surfaced as **two propose-only tracks** — fast-stabilization + root-cause mitigation — in one live widget (027). Constitution v2.0.0, shipped in `specs/20260903-223324-suggest-only-remediation-quiet-widgets/`; feature 007's executor was removed and its routes answer 410 Gone. The one approval anywhere in the product is the comms gate below.
- **Coordinate humans** — stakeholder/status-update drafts + approval-gated Slack/Teams mirror (009); **on-call paging** reads PagerDuty and pages via Slack through the approval gate, mirrors a Slack channel, and shows on-call presence (028); real egress is credential- + admin-gated and default-OFF.
- **Trust the record** — a **context-vetting** layer quarantines corroborated wrong context out of both the agent context window and the room feed, hide-not-delete (029); an **admission gate** stages *claims* (findings/hypotheses/causal claims/directives — never ordinary chat) until they earn entry into shared context by an explainable, replayable decision that no agent quorum can satisfy alone (034, `ADMISSION_GATE_ENABLED`, **default-ON** since PR #2156; per-organization Enforce / Report-only / Off under Settings → Governance); every finding or hypothesis an external agent shares is staged through that gate and reaches other agents' context only once admitted, and the postmortem headline and org memory take admitted claims only (`specs/20260904-095747-main-context-integrity/`); the **scribe** projects a postmortem draft (root cause + timeline + per-participant + remediation + wrong-context summary + a segregated "considered, not admitted" appendix) (008); **voice** collaboration transcribes into the timeline + postmortem (020).
- **Triage & operate** — multi-source triggers normalize Datadog/Coralogix/Grafana alerts + similar-incident retrieval (011); an **org dashboard** shows MTTR/MTTA + an incidents explorer + an integrations wizard for 10 real providers with live health checks (018/019); a minimal war-room chrome shows a human-readable incident id (`{org} {number}`, never a raw UUID) + a left-edge collapsible side menu (closed by default, coexists with the right-docked chat) + profile settings, and a cleaner canvas (no redundant title, clear empty state) (031).
- **Buzz** — a Landfall investigator lives in any [Buzz](https://buzz.xyz) channel (the public persona pack, or Landfall Edge fronting the agent so it gets room context, capture and the local guardrail); incident lifecycle and admitted claims post into one Buzz channel through the comms gate, and a Buzz workflow can open a war room (`specs/20260905-104436-buzz-acp-integration/`).
- **A manager's phone** — a hosted MCP **connector** (see below) lets Claude mobile / Claude desktop / ChatGPT mobile read live incidents and get an honestly-hedged manager brief (042, superseding 030).

## Stack

pnpm + Nx monorepo · NestJS 11 (TypeScript, Node 22) · React + Vite · PostgreSQL 16 (RLS, pgvector) · Redis/Valkey · NATS JetStream · Keycloak · OpenFGA · Stripe · OpenTelemetry. See [`specs/001-base-infrastructure/research.md`](./specs/001-base-infrastructure/research.md) for the technology decisions.

## Prerequisites

- Node.js 22 LTS with `corepack enable` (provides pnpm)
- Docker + Docker Compose

## Bootstrap & run locally

```bash
pnpm install
cp .env.example .env
pnpm dev:up                    # start local deps (postgres, valkey, nats, openfga, localstack, mailhog, stripe-mock, …)
pnpm nx run persistence:db:generate   # generate the Prisma client
pnpm nx serve core-api         # run a service (or: pnpm serve for all)
```

> After pulling recent work, re-run `pnpm install` — features 025/028/030 add `@aws-sdk/client-s3`, `@slack/web-api`, `@pagerduty/pdjs`, and `@modelcontextprotocol/sdk`. Local dev/tests use `db push` (which picks up the schema through migration `0010_incident_number`, the per-org incident number); apply **migrations** in production.

Verify a service is healthy:

```bash
curl localhost:3001/health/ready
curl localhost:3001/            # -> {"service":"core-api","status":"ok","env":"development"}
```

Local dependency endpoints: OpenFGA `:8081`, MailHog UI `:8025`, stripe-mock `:12111`.

Locally an organization signs in through Landbright, the land family's identity provider, and core-api's traces,
metrics and logs go to Clickland, its observability store; Keycloak is off (`KEYCLOAK_URL=disabled`, its compose
service behind the `keycloak` profile), as on `dev` in AWS. Both, and the Clickland connection for rooms, are in
[docs/integrations/land-family-local.md](docs/integrations/land-family-local.md).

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
pnpm nx run web:test:e2e        # headless-browser smoke (Playwright) — LOCAL ONLY, not run in CI (2026-08-05)
pnpm nx contracts:gen-client    # regenerate the typed API client from contracts/openapi.yaml
```

`web:test:e2e` points at its own local `vite preview` build by default. To run it against a real deployed
environment instead, override the base URL: `E2E_BASE_URL=https://app.landfalls.ai pnpm nx run web:test:e2e`.

CI (`.github/workflows/ci.yml`) has two jobs: **verify** (install → generate Prisma client → lint →
typecheck → test → build) gates every PR and every push to either `dev` or `main` — the only automatic
gate either branch has. **`integration`** (the Testcontainers suites) is `workflow_dispatch`-only as of
2026-08-07 — it does not auto-run on a PR or push to `dev` or `main` any more; trigger it by hand
(`gh workflow run ci.yml -f full=true`, or the Actions tab) before a release, or run it locally via the
command above. **`e2e` does not run in CI** — it's local/manual only, per the command above; the repo is
on GitHub's 2,000-minute/month free-tier Actions budget and a headless-browser run doesn't buy enough
signal over `verify` to justify its cost there.

Telemetry goes to Clickland locally (see above): run core-api with `OTEL_LOGS_EXPORTER=otlp` to send its logs
too. The older local stack (OTel Collector + Tempo + Prometheus + Grafana on `:3300`) is still there, and AWS uses
its config files; it listens on `:4318` as Clickland's collector does, so run it only when Clickland is not running:

```bash
docker compose -f deploy/docker/docker-compose.yml --profile observability up -d
```

## Layout

```
apps/       core-api (REST + Socket.IO realtime), sandbox-worker, web (React), marketing, landing
libs/       platform: config, observability, persistence, auth, events, entitlements, contracts, testing
            incident: diagnosis-agent, dashboard-engine, signals, simulation, triggers, remediation,
                      dual-track, scribe, comms, oncall, vetting, voice, edge-consolidation,
                      artifacts, mcp-gateway, integrations, org-metrics
            (the `landfall` CLI, formerly libs/edge-bridge, is now its own public repo —
             github.com/landfalls-ai/landfall-cli, `brew install landfalls-ai/landfall/landfall`)
tools/      workspace-plugin (Nx service generator)
deploy/     docker (compose + Dockerfiles + Keycloak/OpenFGA bootstrap), helm + argocd (K8s),
            fly (Fly.io app configs) + DEPLOY.md (Vercel web + Fly services)
specs/      Spec-Driven Development artifacts (spec, plan, research, data-model, contracts, tasks)
```

## Production notes

- **Database role**: production sets `DATABASE_URL` to the least-privilege **`landfall_app`** role (created in migration `0006`) — `NOSUPERUSER`/`NOBYPASSRLS`, so Postgres **row-level security is actually enforced** (local dev/tests use the superuser + `db push` for convenience). Apply **migrations** (not `db push`) in production; pre-tenant `/o/:slug` → tenant resolution uses the `landfall_resolve_tenant_by_slug` SECURITY DEFINER function. See `libs/persistence/README.md`.
- **Deploy**: two supported paths. (1) **Vercel + Fly.io** — the web SPA on Vercel and each NestJS service + managed data (Postgres/Redis/NATS/OpenFGA/Keycloak) on Fly.io, driven by `.github/workflows/deploy.yml`, the `deploy/fly/*.toml` app configs, and the `deploy/*.sh` operator scripts; step-by-step in **`deploy/DEPLOY.md`**. (2) **Kubernetes** — containerized services via the Helm chart in `deploy/helm/landfall` (per-service Deployment/Service/HPA, `/health/live`+`/health/ready` probes, `replicas: 2`), delivered by Argo CD (`deploy/argocd/`), with secrets provisioned by the External Secrets Operator (`deploy/external-secrets/`). Load-test script in `deploy/load/`.
- **Externally-gated items** not exercised locally: finalizing Keycloak Organizations + the OpenFGA model against a live cluster, and a full enterprise SSO login (needs a real external IdP).

## The manager connector — Claude mobile, Claude desktop, ChatGPT mobile (feature 042)

Away from your desk? Point your assistant at Landfall and ask **"what's going on with Acme 42?"**
No laptop, no local process, no command-line tool. It is a **read-only lens**, not a control room:
you can read, and you can record that you have seen an incident — you cannot approve a fix, run
anything, change a severity, page anyone, or message a stakeholder.

1. **Operator:** enable it — `MCP_GATEWAY_ENABLED=true` plus an `MCP_TOKEN_SECRET` that differs from
   `AUTH_SESSION_SECRET` (core-api refuses to boot otherwise). Default off, because it is a public
   internet-facing surface. See `deploy/aws/README.md` for the full runbook.
2. **Find the URL:** Landfall → **Settings → Connected assistants** shows
   `https://<host>/o/<your-slug>/mcp` with a copy button. From a war room, **Connect an assistant**
   gives you a URL scoped to that one incident.
3. **Add it** as a custom connector in your assistant app and follow the sign-in — **the same
   sign-in you already use for the web app**. No enterprise identity provider is required, and no
   second password is created.
4. **Approve** on Landfall's own consent screen. Read the app name carefully: it is shown as
   *unverified*, because an application picks its own name.
5. **Ask:** *"What incidents are ongoing?"* · *"What's going on with Acme 42?"* ·
   *"What do you need from me?"* · *"Give me something I can send to the exec team."*

Incidents are named the way you see them everywhere else in Landfall — `Acme 42` — and never by a
raw identifier. Every element of a brief is labelled with how well established it is, working
theories are kept in their own section and never restated as fact, and content the room has judged
wrong is excluded entirely. The brief is a deterministic projection: **no language model runs inside
the connector**, so it cannot invent a number.

Revoke any connection from **Settings → Connected assistants**; it stops working on its next request.

Capabilities: `list_incidents`, `get_incident_status`, `get_investigation_summary`,
`read_shared_context`, `get_manager_brief`, `list_open_decisions`, plus `acknowledge_incident` only
if you ticked that box at sign-in. See `specs/042-manager-incident-companion/quickstart.md` and
`EDGE_AGENT_INTEGRATION.md` §5.2.1. *(Feature 042 supersedes feature 030, which was merged but never
enabled anywhere.)*

## Development process

This project uses Spec-Driven Development (Spec Kit) — features flow through spec → clarify → plan → tasks → implement. See [`CLAUDE.md`](./CLAUDE.md) and the project constitution at [`.specify/memory/constitution.md`](./.specify/memory/constitution.md).
