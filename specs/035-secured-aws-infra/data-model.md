# Data Model: Secured AWS Infrastructure (Terraform)

This feature provisions infrastructure, not application data — "entities" here are the Terraform
resource/state model each environment is built from, plus the one real data entity (Managed
Secret) that has concrete fields worth documenting.

## Environment

The top-level unit — one per `dev` and `prod`. Each is a **separate Terraform root module
invocation with its own state** (`deploy/aws/envs/{dev,prod}/`), so no plan/apply against one can
touch the other (FR-013).

| Field | dev | prod |
|---|---|---|
| Compute | 1× EC2 **t4g.small**, public subnet | 1× EC2 **t4g.medium**, public subnet (Keycloak's JVM needs the headroom — research.md Decision 1) |
| Keycloak | **No** (research.md Decision 0) | **Yes** — enterprise SSO/SCIM/CLI-OAuth genuinely work here |
| Database | Containerized Postgres (on the instance) | RDS db.t4g.micro, private subnet, automated backups |
| Static sites | `web` only (no landing page — FR-003) | `web` **and** `marketing` |
| Public app URL | `dev.landfalls.ai` | `app.landfalls.ai` |
| Public API URL | `api-dev.landfalls.ai` | `api.landfalls.ai` |
| Landing page | none (FR-003 — dev has no landing-page requirement) | `landfalls.ai` (FR-004) |
| Reachability | Open to the public internet, no VPN/allowlist (FR-003) | Reached via landing page as entry point; app also directly reachable (FR-004, resolved) |

## Network Boundary (per environment)

- **VPC** — one per environment, no peering between dev and prod.
- **Public subnet** — holds the EC2 instance (app + adopted-infra containers). Has direct inbound
  from the internet on 80/443 only (Caddy); all other container ports are reachable only via
  Caddy's proxy or from `localhost`/the Docker bridge network, not exposed on the host's public
  interface.
- **Private subnet** — holds RDS (prod only; dev has no RDS), **encrypted at rest** (research.md
  Decision 10). Inbound allowed only from the app instance's security group on the Postgres port;
  no route to the internet (no NAT Gateway — research.md Decision 2).
- **Security groups** — app instance SG (80/443 inbound from `0.0.0.0/0`, all outbound; **no port
  22** — admin access is via SSM Session Manager, research.md Decision 9); database SG (Postgres
  port inbound from the app instance SG only, no outbound rule needed).

## App Instance (per environment)

One EC2 instance running the full container set via docker-compose, matching
`deploy/docker/docker-compose.yml`'s topology minus dev-only mocks. The module takes a
`deploy_keycloak` boolean — `false` for dev, `true` for prod:

| Container | Port (internal) | Source | Environments |
|---|---|---|---|
| `core-api` | 3001 | `deploy/docker/core-api.Dockerfile` | both |
| `gateway` | 3000 | `deploy/docker/gateway.Dockerfile` | both |
| `billing` | 3002 | `deploy/docker/billing.Dockerfile` | both |
| `sandbox-worker` | 3005 | `deploy/docker/sandbox-worker.Dockerfile` | both |
| `nats` | 4222 / 8222 | `nats:2.10-alpine`, `-js` JetStream enabled, persistent volume | both |
| `openfga` | 8080 (own network namespace) | `openfga/openfga:latest`, Postgres-backed datastore (not `memory`) | both |
| `redis` (Valkey) | 6379 | `valkey/valkey:8-alpine`, persistent volume (best-effort — not source of truth) | both |
| `keycloak` | 8080 (own network namespace) | `deploy/docker/keycloak.Dockerfile`, `start` mode (not `start-dev`), Postgres-backed | **prod only** |
| `caddy` | 80 / 443 (host-exposed) | Reverse proxy + automatic Let's Encrypt TLS + `caddy-ratelimit` (research.md Decision 12); routes by hostname to the containers above | both |

In dev, this environment relies solely on the app's native magic-link auth, which is independent
of Keycloak (research.md Decision 0) — enterprise SSO, SCIM, and the CLI/MCP edge-bridge's OAuth
flow are not functional there. In prod, all of those are functional.

The root **EBS volume is encrypted at rest** (research.md Decision 10). An IAM instance role
grants only: read access to this environment's SSM parameters, CloudWatch Logs/metrics write, the
SSM Session Manager permissions needed for shell access, and `bedrock:InvokeModel*` scoped to the
specific Claude model ARN(s) for the diagnosis agent (research.md Decision 13) — nothing else
(FR-011). No SSH key pair is provisioned for this instance.

## Static Site (dev: `web` only · prod: `web` and `marketing`)

- **S3 bucket** — private, origin-access-controlled (not publicly readable directly).
- **CloudFront distribution** — public entry point, ACM certificate, alias to the environment's
  DNS record.
- Build artifacts are the existing Vite build output (`pnpm nx build web` / `pnpm nx build
  marketing`) — no change to the build process itself.
- Dev has no landing-page requirement (FR-003), so only `web` is deployed there; prod deploys both
  (FR-004).

## Managed Secret

One SSM Parameter Store `SecureString` parameter per value, namespaced per environment (e.g.
`/landfall/dev/AUTH_SESSION_SECRET`, `/landfall/prod/AUTH_SESSION_SECRET`). Sourced from the
existing `deploy/env.deploy.example` list — same values the Fly.io path already needs:

| Name | Notes |
|---|---|
| `AUTH_SESSION_SECRET` | `openssl rand -hex 32` — signs native magic-link session JWTs |
| `SMTP_HOST` / `SMTP_PORT` / SMTP credentials | Magic-link email |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` | Billing |
| `KEYCLOAK_CLIENT_SECRET` / `KEYCLOAK_REALM` / `KEYCLOAK_CLIENT_ID` | **Prod only** (research.md Decision 0) — must match the `landfall-core` client in the imported realm JSON |
| `DATABASE_URL` | Points at RDS (prod) or the containerized Postgres (dev) — generated by Terraform output, not hand-entered |
| `REDIS_URL`, `NATS_URL`, `OPENFGA_API_URL` | Internal (Docker network) addresses — generated, not hand-entered |
| `KEYCLOAK_URL` | Internal (Docker network) address — **prod only**, generated, not hand-entered |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | Sandbox-worker's own scoped credentials, **not** the instance role (least privilege — the worker's AWS access needs differ from the host's) |

Terraform writes the generated values (secrets, connection strings) into SSM; it does not read
secret *values* back out into state where avoidable (write-only where the provider supports it).

## Budget Guardrail (shared across both environments)

- One **AWS Budgets** cost budget, $200, tracking both environments' combined spend (no
  per-environment split — FR-006/FR-007 are stated as a combined ceiling).
- Three **SNS** email notifications at 50%, 80%, 100% of the $200 ceiling (SC-003).
- A **Budget Action** at 100% that automatically stops both environments' EC2 instances via an SSM
  Automation runbook (research.md Decision 8) — a hard stop, not just a notification.

## Audit Trail (shared across both environments)

One **CloudTrail** trail (management events, one free trail per account) logging every AWS API
call against the account, independent of and complementary to the application's own event-sourced
audit log (research.md Decision 11).

## Relationships

```text
Environment (dev | prod)
├── Network Boundary (VPC, public subnet, private subnet, security groups)
├── App Instance (1×, public subnet — t4g.small [dev] | t4g.medium [prod])
│   ├── deploy_keycloak = false [dev] | true [prod]
│   └── Managed Secrets (read at boot via SSM, injected into each container's env)
├── Database (RDS [prod] | containerized [dev], private subnet or on-instance)
├── Static Site × 1 [dev: web] | × 2 [prod: web, marketing] (S3 + CloudFront, independent of the app instance)
└── DNS records (in the one shared Route 53 zone, scoped to this environment's subdomains)

Budget Guardrail (alerts + auto-stop action) — spans both Environments, not owned by either
Audit Trail (CloudTrail) — spans both Environments, not owned by either
DNS Zone (landfalls.ai) — spans both Environments, not owned by either
```
