# Deploying Landfall

Landfall is a pnpm+Nx monorepo: a **React/Vite SPA** (`apps/web`) plus two
long-running **NestJS services** (`core-api`, `sandbox-worker`). `core-api` holds
the Socket.IO connections and the live NATS JetStream consumer + outbox relay. So
it is **not** a single serverless deploy — the SPA goes on a static/edge host and
the services run as always-on containers.

> `gateway` and `billing` used to be listed here as separate services. Both were
> empty scaffolds and were removed: billing's implementation has always lived in
> core-api's `BillingModule`, and the Socket.IO `/realtime` namespace has always
> been served by core-api, not by the edge app.

Two supported paths:

- **A — Vercel (web) + Fly.io (services) + managed data** — cheapest/fastest to stand up. This doc.
- **B — Kubernetes** — reuse `deploy/helm/landfall` + `deploy/argocd/` (feature 010). See "Kubernetes" at the end.

---

## Path A — Vercel + Fly.io

### 0. Prerequisites (managed backing services)
Provision these and collect connection strings/secrets:

| Dependency | Managed option | Env var(s) |
|---|---|---|
| PostgreSQL 16 + **pgvector** | Neon / Supabase / RDS | `DATABASE_URL` |
| Redis / Valkey | Upstash / ElastiCache | `REDIS_URL` |
| NATS JetStream | Synadia Cloud / self-host | `NATS_URL` |
| Keycloak (OIDC) | self-host container / managed | `KEYCLOAK_URL` `KEYCLOAK_REALM` `KEYCLOAK_CLIENT_ID` `KEYCLOAK_CLIENT_SECRET` |
| OpenFGA (authz) | self-host container / Okta FGA | `OPENFGA_API_URL` |
| SMTP (magic-link email) | any SMTP / SES | `SMTP_HOST` `SMTP_PORT` |
| Stripe (billing) | Stripe | `STRIPE_SECRET_KEY` `STRIPE_WEBHOOK_SECRET` |

See `.env.example` for the full list. **Generate a strong `AUTH_SESSION_SECRET`** (`openssl rand -hex 32`).
Set `PUBLIC_BASE_URL` = the public core-api URL and `WEB_BASE_URL` = the Vercel URL (used for magic-link + CORS/origins).

#### All-on-Fly shortcut
`bash deploy/fly-provision-data.sh` provisions **all five** on Fly and wires the connection secrets onto the service apps automatically (run it after `deploy/fly-apps-create.sh`):
- **Postgres+pgvector** → `fly postgres create` (`landfall-db`), attached to core-api (`DATABASE_URL`) and to `landfall-openfga`/`landfall-keycloak` under their own var names.
- **Redis** → `fly redis create` (Upstash), URL set as `REDIS_URL` on the service apps.
- **NATS / OpenFGA / Keycloak** → deployed as Fly apps (`deploy/fly/{nats,openfga,keycloak}.toml`; Keycloak from `deploy/docker/keycloak.Dockerfile`, realm baked in). Private apps reached over 6PN (`*.internal`); Keycloak is public at `landfall-keycloak.fly.dev`.

It creates **billable** resources (prompts first), and writes generated passwords to gitignored `deploy/.secrets/`. Connection strings never touch the terminal or the repo. Two manual follow-ups it prints: enable `vector`/`citext` in Postgres, and run `prisma migrate deploy`. `KEYCLOAK_CLIENT_SECRET` must match the `landfall-core` client in the realm JSON.

### 1. Database schema
Point `DATABASE_URL` at the managed Postgres (as the least-privilege `landfall_app` role in prod — see `libs/persistence/README.md`) and apply migrations:
```bash
cd libs/persistence
pnpm exec prisma migrate deploy      # applies migrations/ incl. 0009 (display_name, guest_join_enabled)
```
Enable pgvector once: `CREATE EXTENSION IF NOT EXISTS vector;` (and `citext`).

### 2. Keycloak realm
Import `deploy/docker/keycloak/landfall-realm.json` into your Keycloak (Admin → Realm → Import), or recreate the `landfall` realm with the `landfall-core` (confidential) and `landfall-cli` (public, PKCE S256, loopback redirect) clients. Set the redirect/web origins to your Vercel + core-api URLs.

### 3. Services → Fly.io
Configs are in `deploy/fly/*.toml` (one per service, reusing `deploy/docker/*.Dockerfile`). For each service, **from the repo root**:
```bash
fly apps create landfall-core-api                       # once
fly deploy --config deploy/fly/core-api.toml \
           --dockerfile deploy/docker/core-api.Dockerfile .   # build context = repo root
```
Repeat for `sandbox-worker` (3005).

**Shortcut:** `bash deploy/fly-apps-create.sh` creates both apps (idempotent) and imports secrets from `deploy/.env.deploy` (copy `deploy/env.deploy.example`, fill in real values — it's gitignored). Then just `fly deploy` each, or let GitHub Actions do it.

Or do it by hand — set secrets per app (NOT in the toml), e.g. core-api:
```bash
fly secrets set --app landfall-core-api \
  DATABASE_URL=... REDIS_URL=... NATS_URL=... AUTH_SESSION_SECRET=... \
  KEYCLOAK_URL=... KEYCLOAK_REALM=landfall KEYCLOAK_CLIENT_ID=landfall-core KEYCLOAK_CLIENT_SECRET=... \
  OPENFGA_API_URL=... SMTP_HOST=... SMTP_PORT=587 \
  PUBLIC_BASE_URL=https://landfall-core-api.fly.dev WEB_BASE_URL=https://<your-vercel-domain> \
  CHAT_REACTION_ENABLED=true DIAGNOSIS_DATA_SOURCE=live
```
core-api also needs the Stripe secrets (it serves the billing surface). `min_machines_running = 1` + `auto_stop_machines = false` keep the Socket.IO server and the NATS consumer/outbox-relay always-on. `sandbox-worker` has no public surface — you can make it a Fly **private** service (drop `[http_service]`, run as a machine) if you don't want it internet-exposed.

#### Migrate shortcut
`bash deploy/db-migrate.sh` enables `vector`/`citext` (superuser, via `fly postgres connect`) and runs `prisma migrate deploy` against the Fly Postgres through a `fly proxy` tunnel — using the core-api DB URL saved by the provisioner in `deploy/.secrets/database-url`. No credential is printed.

### 4. Web → Vercel
**Shortcut:** `bash deploy/vercel-setup.sh` does `vercel login` + `vercel link` (root = repo root), pushes `VERCEL_ORG_ID`/`VERCEL_PROJECT_ID` into GitHub secrets, and sets `VITE_API_BASE`/`VITE_WS_BASE` (production). Then add `VERCEL_TOKEN` via `deploy/setup-github-secrets.sh`.

Or by hand: import the repo in Vercel with **root = repo root** (Nx needs the whole workspace). `vercel.json` already sets the build command (`pnpm nx build web`), output (`apps/web/dist`), and the SPA rewrite. Add **Environment Variables** (Production):
```
VITE_API_BASE = https://landfall-core-api.fly.dev     # REST surface
VITE_WS_BASE  = https://landfall-core-api.fly.dev     # Socket.IO base (realtime)
```
Deploy. The SPA is static + CDN; all API/WS calls go to Fly.

### 5. Post-deploy checks
```bash
curl https://landfall-core-api.fly.dev/health/ready       # {"status":"ok"...}
```
- Sign in on the Vercel URL (magic-link email arrives via your SMTP), create an org, open an incident.
- Confirm realtime (a second tab sees updates), and `@agent …` in chat gets a reply (feature 026).
- `landfall login` (edge CLI) → OAuth against Keycloak; join a room with no share link.

### CORS / origins
core-api is *intended* to restrict origins to `WEB_BASE_URL`; make sure it matches the exact Vercel domain (incl. any custom domain). Note that `main.ts` currently calls `enableCors({ origin: true, credentials: true })`, which reflects any origin — tracked in issue #171.

---

## Path B — Kubernetes (as designed, feature 010)
The repo ships a Helm chart and Argo CD app-of-apps:
```bash
helm template landfall deploy/helm/landfall            # render/validate offline
# then: push images (GitHub Actions release.yml), point Argo CD at deploy/argocd/app-of-apps.yaml
```
Argo adopts Keycloak/PostgreSQL/Redis/NATS/OpenFGA/OTel from Artifact Hub (pinned). Secrets via the External Secrets Operator (`deploy/external-secrets/`). Use any managed k8s; **DigitalOcean/Linode/Civo** have no control-plane fee (cheaper than EKS) and run the same manifests. See `deploy/README.md`.

---

## Per-tenant integration secrets (feature 041)

There are **two independent paths into the same secret manager**, and only the first
one is ESO's:

| | Platform secrets | Per-tenant integration secrets |
|---|---|---|
| What | `DATABASE_URL`, session secret, Stripe keys… | the Slack bot token / PagerDuty key a customer admin enters in the integrations wizard |
| Who writes | operator, at deploy time | **core-api, at runtime**, when a tenant admin saves the wizard |
| How | External Secrets Operator syncs → k8s Secret (`deploy/external-secrets/`) | the app's own `SecretsBackend` adapter, direct AWS Secrets Manager API |
| Prefix | `landfall/database`, `landfall/app` | `landfall/tenants/{tenantId}/integrations/{id}` |

ESO is **not** in the second path — those values are created and rotated by end users
while the app is running, so a deploy-time sync cannot carry them. What the app needs
instead is its **own least-privilege grant**, disjoint from ESO's:

```
# core-api's task/pod role — NOT ESO's role
secretsmanager:CreateSecret, PutSecretValue, GetSecretValue, DeleteSecret
Resource: arn:aws:secretsmanager:<region>:<acct>:secret:landfall/tenants/*
```

Do not widen either grant to `landfall/*` — keeping the prefixes disjoint is what makes
"the deploy pipeline cannot read tenant credentials, and the app cannot read platform
credentials" enforceable in IAM rather than by convention.

Config (`.env` / container env):

- `INTEGRATION_SECRETS_BACKEND` — `aws` (default; honours `AWS_ENDPOINT_URL`, so it
  targets **LocalStack** in dev/CI with no real cloud credentials) or `memory`
  (**test-only**; the adapter refuses to construct when `NODE_ENV=production`).
- `INTEGRATION_SECRETS_PREFIX` — default `landfall/tenants`; must match the IAM grant.

Non-secret integration config + health history live in Postgres
(`integration_configs`, migration `0017`), tenant-isolated by the same RLS policy as
every other tenant table. **No secret value is ever written to a column.**

> **Path C (`deploy/aws/`) is not granted this yet.** The adapter uses the static
> `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` passed through `module.secrets`, which are
> sandbox-worker's read-only telemetry credentials — no `secretsmanager` permission. Saving
> an integration on live dev will fail closed until that principal is granted
> `landfall/tenants/*` (or the client is moved onto the instance role). See
> `specs/041-durable-config-store/quickstart.md` → "AWS Path C".

---

## CI auto-deploy (GitHub Actions)
`.github/workflows/deploy.yml` deploys on push to `main` (or manual `workflow_dispatch`): the web app → Vercel and the four services → Fly.io (matrix, remote build). Add these **repo secrets** first (Settings → Secrets and variables → Actions):
- `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` — web → Vercel
- `FLY_API_TOKEN` — services → Fly.io (`fly tokens create org …`)

Each job **skips gracefully** when its secret is absent, so merging this workflow before you've configured deployment won't red-X your pushes. The first real deploy still needs the one-time setup above (managed data services, `prisma migrate deploy`, Keycloak realm, `fly apps create`, the Vercel project).

## Notes
- **Actual deploy commands (`fly deploy`, `vercel`) require your accounts + are interactive** — run them yourself (e.g. `! fly deploy …` in this session) or let the GitHub Actions workflow above run them once secrets are set. This repo only contains the config.
- The `landfall` MCP/CLI ([`landfalls-ai/landfall-cli`](https://github.com/landfalls-ai/landfall-cli), public repo — `brew install landfalls-ai/landfall/landfall`) is a client tool users install locally; it is not a deployed service.
- LocalStack / mock-datadog / MailHog / stripe-mock in `docker-compose.yml` are **dev-only** — replace with real providers (or managed equivalents) in production.
