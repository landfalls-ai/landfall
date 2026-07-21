# Situ

**Situ** (situation room) — an agentic, conversation-first incident-response platform. This repo is the monorepo for the platform; see [`PRODUCT_PLAN.md`](./PRODUCT_PLAN.md) for the product vision and [`specs/001-base-infrastructure/`](./specs/001-base-infrastructure/) for the current spec, plan, and tasks.

> Naming: the platform is **Situ**; a single per-incident workspace inside it is a **war room**.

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

Verify a service is healthy:

```bash
curl localhost:3001/health/ready
curl localhost:3001/            # -> {"service":"core-api","status":"ok","env":"development"}
```

Local dependency endpoints: Keycloak `:8080`, OpenFGA `:8081`, MailHog UI `:8025`, stripe-mock `:12111`.

## Add a new service

New services inherit the shared foundations (typed config, health, structured logging + OpenTelemetry, auth + tenant context, audit) with no boilerplate copying:

```bash
pnpm nx g @situ/workspace-plugin:service my-service
pnpm nx serve my-service
```

## Test & verify

```bash
pnpm lint          # nx run-many -t lint
pnpm typecheck     # nx run-many -t typecheck (all projects)
pnpm test          # unit tests
pnpm build         # build all
```

CI (`.github/workflows/ci.yml`) runs install → generate Prisma client → lint → typecheck → test → build, and gates merges to `main`.

## Layout

```
apps/       gateway (edge/BFF + tenant routing), core-api, billing, web (React)
libs/       config, observability, persistence, auth, events, entitlements, contracts, testing
tools/      workspace-plugin (Nx service generator)
deploy/     docker (compose + Dockerfiles + Keycloak/OpenFGA bootstrap)
specs/      Spec-Driven Development artifacts (spec, plan, research, data-model, contracts, tasks)
```

## Development process

This project uses Spec-Driven Development (Spec Kit) — features flow through spec → clarify → plan → tasks → implement. See [`CLAUDE.md`](./CLAUDE.md) and the project constitution at [`.specify/memory/constitution.md`](./.specify/memory/constitution.md).
