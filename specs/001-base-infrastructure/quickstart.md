# Quickstart — Landfall Base Platform

**Feature**: `001-base-infrastructure` · **Audience**: platform engineers

This is the target developer experience the foundation must deliver (validates SC-001, SC-002). Exact commands are finalized during implementation (`/speckit-tasks` → `/speckit-implement`); this documents the intended flow and contracts.

## Prerequisites

- Node.js 22 LTS + `corepack enable` (pnpm)
- Docker + Docker Compose

## 1. Bootstrap & run locally (target: < 15 min, SC-001)

```bash
git clone <repo> && cd war-room
pnpm install
cp .env.example .env                       # no real secrets; local defaults
pnpm dev:up                                 # docker compose: postgres, valkey, nats,
                                            #   keycloak, openfga, mailhog, stripe-mock
pnpm nx run-many -t serve                   # start gateway, core-api, billing, web
```

Local dependency endpoints:

| Service | URL |
|---|---|
| Web (SPA) | http://localhost:5173 |
| API gateway | http://localhost:3000/api |
| Keycloak | http://localhost:8080 |
| OpenFGA | http://localhost:8081 |
| MailHog (magic-link emails) | http://localhost:8025 |
| stripe-mock | http://localhost:12111 |

Verify health (FR-004):

```bash
curl localhost:3000/api/health/ready       # 200 when deps are reachable
```

## 2. Onboard a new customer (validates US2/US3, SC-004/SC-006)

1. Open the web app → "Get started" → enter an email.
2. Grab the **magic link** from MailHog (http://localhost:8025) and follow it → email verified, session established.
3. Create an organization (name + slug) → a dedicated tenant is provisioned, you become **owner**, and it starts on the **free starter tier with an active trial**.
4. Your workspace is at `http://localhost:5173/o/<slug>`.
5. Invite a teammate by email → find their invite in MailHog → accept → they join **only** your org with the assigned role.

Via API (equivalent):

```bash
# request + verify magic link → {accessToken}
curl -XPOST localhost:3000/api/onboarding/magic-link -d '{"email":"you@example.com"}' -H 'content-type: application/json'
curl -XPOST localhost:3000/api/onboarding/verify     -d '{"token":"<from-mailhog>"}'   -H 'content-type: application/json'
# create org
curl -XPOST localhost:3000/api/onboarding/organizations -H "authorization: Bearer $TOKEN" \
  -d '{"name":"Acme","slug":"acme"}' -H 'content-type: application/json'
```

## 3. Exercise the incident backbone (validates US7)

```bash
# create incident, append events with optimistic concurrency, read state / replay
curl -XPOST localhost:3000/api/o/acme/incidents -H "authorization: Bearer $TOKEN"
curl -XPOST localhost:3000/api/o/acme/incidents/$ID/events -H "authorization: Bearer $TOKEN" \
  -d '{"type":"note.added","expectedSeq":0,"payload":{"text":"hello"}}' -H 'content-type: application/json'
curl "localhost:3000/api/o/acme/incidents/$ID/state?throughSeq=1" -H "authorization: Bearer $TOKEN"
```

Open the same incident in two browser tabs to see realtime propagation (US8).

## 4. Add a new service (validates FR-002 / SC-002, target < 30 min)

```bash
pnpm nx g @landfall/workspace-plugin:service my-service   # scaffolds a NestJS app under apps/my-service
pnpm nx serve my-service
```

The generated service inherits, without boilerplate copying: `config` (typed env), `terminus` health (`/health/live`,`/health/ready`), structured logging + OpenTelemetry, the `auth` lib (JWT/OIDC verify, `TenantContext`, `RolesGuard`/`PoliciesGuard`), and the `persistence` lib (Prisma + RLS tenant-GUC helper).

## 5. Tests

```bash
pnpm nx run-many -t test                    # unit (Jest)
pnpm nx run-many -t test:integration        # Testcontainers: postgres/redis/nats/keycloak/openfga
pnpm nx e2e web                             # Playwright
```

## 6. What "done" looks like (traceability)

| Try this | Proves |
|---|---|
| Bootstrap + health green | US1, SC-001, FR-003/004 |
| Onboard org via magic link, own tenant + URL | US2, SC-004, FR-007..FR-011 |
| Invite teammate, accept | US3, SC-006, FR-012/013 |
| Open workspace of another org → blocked | SC-005, FR-026 (tenant isolation) |
| Upgrade plan; exceed seat/feature limit → blocked | US5, SC-007, FR-015..FR-020 |
| Append events, read + replay state | US7, FR-014..FR-018/031 |
| Two tabs / two instances see live updates | US8, SC-012, FR-033/034 |
| Every action shows in audit; metrics/traces exported | US9, SC-009/015, FR-030..FR-038 |
| Run 2 replicas, kill one, keep serving | US10, SC-013, FR-039/040 |
