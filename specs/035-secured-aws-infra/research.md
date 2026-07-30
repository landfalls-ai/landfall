# Research: Secured AWS Infrastructure (Terraform)

## Context: what actually needs to run

Reading `deploy/DEPLOY.md`, `deploy/fly/*.toml`, and `deploy/docker/docker-compose.yml` (the existing Vercel+Fly.io and local-dev paths) shows the real footprint is larger than "the app":

| Component | Kind | Notes |
|---|---|---|
| `core-api` (3001), `gateway` (3000), `billing` (3002), `sandbox-worker` (3005) | NestJS service, containerized (`deploy/docker/*.Dockerfile` already exist) | Always-on: hold Socket.IO connections + a live NATS JetStream consumer + outbox relay. Must not scale to zero. |
| `web` (product SPA), `marketing` (landing page SPA) | Static Vite/React build | `web` has a Dockerfile (nginx); `marketing` does not yet — needs one, or a static-host path (this spec uses the latter, see Decision 4). |
| PostgreSQL 16 + pgvector | Adopted data store (constitution: event store + RLS tenant isolation) | Source of truth — durability matters. |
| Redis/Valkey | Adopted data store | Pub/sub fan-out, cache, rate limiting — not source of truth, safe to lose on restart. |
| NATS (JetStream) | Adopted async bus (constitution Principle I) | Needs persistent storage for the stream. |
| OpenFGA | Adopted authz engine (constitution Principle I) | Local dev uses an in-memory datastore; production needs a durable (Postgres-backed) datastore. |
| Keycloak | Adopted IdP (constitution Principle I) | **Prod only** (Decision 0). Local dev runs it in `start-dev`/H2 mode; that's explicitly unsafe for anything beyond a laptop, so prod runs `start` mode, Postgres-backed. |

Dev-only mocks in `docker-compose.yml` (MailHog, stripe-mock, LocalStack, mock-datadog) are **not** part of this infrastructure — dev and prod both use real SMTP, real Stripe, real AWS APIs (this environment *is* real AWS), and real/absent telemetry providers, exactly like the existing Fly.io path already does.

**Keycloak is excluded from dev, included in prod** (see Decision 0) — dev's core sign-in flow doesn't need it, but prod is meant to look and behave closer to the eventual real production shape.

## Decision 0: Keycloak — excluded from dev, included in prod

**Decision**: **Dev** does **not** deploy Keycloak — the app's existing native magic-link sign-in (email link → session JWT, `apps/core-api/src/onboarding/magic-link.service.ts`) is the only auth path exercised there. **Prod** *does* deploy Keycloak, so enterprise SSO, SCIM provisioning, and the `landfall` CLI/MCP's native OAuth flow are genuinely available in the one environment real users reach. The app_instance module takes a `deploy_keycloak` boolean (`false` for dev, `true` for prod) rather than being two different modules.

**Rationale**: Verified directly in code, not assumed:
- `MagicLinkService` is entirely self-contained — it issues its own native session JWT (HS256, `landfall-core` issuer) and upserts users straight into Postgres (`keycloakSub: 'native:<uuid>'` explicitly marks them as non-Keycloak). Its own comment states: *"Enterprise SSO stays on Keycloak and is unaffected by this flow."* This is what makes dev-without-Keycloak *possible* — sign-in and org-creation (User Stories 1–2) work identically either way.
- Keycloak in this codebase backs three things: enterprise SSO brokering (`apps/core-api/src/sso/`), SCIM directory provisioning (`apps/core-api/src/scim/`), and the `landfall` CLI/MCP's native OAuth 2.1+PKCE flow (feature 024/030). None of those are exercised by dev's reviewer-facing purpose (User Story 1) — but prod is the environment real users and, eventually, real customers reach, so leaving those genuinely broken there (not just unused) is a worse trade than the extra memory/cost.
- Dev stays lean specifically *because* it drops Keycloak (the single largest fixed-memory consumer — a JVM process is easily 500-600MB even tuned down) — see Decision 1's sizing note, which is now asymmetric per environment.

**Trade-off, accepted deliberately for dev only**: enterprise SSO, SCIM provisioning, and the CLI/MCP edge-bridge's OAuth flow are **not functional in dev**. Anyone trying to configure per-org SSO or use `landfall` CLI login against the dev deployment will find those code paths present in the UI/API but non-functional there (no Keycloak to broker against). Prod does not have this trade-off. Recorded in spec.md's Assumptions.

**Alternatives considered**: Keycloak in both environments — rejected for dev, where it would cost real memory/instance-size budget for functionality (SSO/SCIM/CLI OAuth) nothing in User Story 1 exercises, for a reviewer-facing environment that doesn't need to look production-shaped. Keycloak in neither environment — rejected for prod, since it's the environment meant to be closest to real production and those features should genuinely work there, not just be documented as absent.

## Decision 1: Compute shape — single EC2 instance per environment, not ECS/Fargate

**Decision**: Each environment (`dev`, `prod`) runs on **one EC2 instance**, orchestrating all containers (the 4 NestJS services, NATS, OpenFGA, Redis/Valkey, plus Keycloak **in prod only** — Decision 0) via docker-compose — the same mental model as `deploy/docker/docker-compose.yml`, minus the dev-only mocks.

**Rationale**: Verified current AWS pricing (2026):
- **ECS Fargate has no free tier at all** ($0.04048/vCPU-hr + $0.004445/GB-hr from the first task) and needs an ALB in front of it — the worst-fit shape for a $200 ceiling.
- **Application Load Balancer is never free** (~$16.43/mo base + LCU ≈ **$22/mo per ALB**) — running one per environment alone would burn ~$44/mo before a single container starts.
- A single small EC2 instance (t3/t4g.small — see sizing note) covers the whole container set for roughly $15–20/mo, and FR-012 explicitly permits single-instance-no-HA, so there's no requirement pulling toward Fargate/ECS's per-task billing or an ALB's traffic distribution in the first place.
- This also matches the existing Fly.io path's own model (one Fly Machine per service, always-on) and the local dev docker-compose topology, minimizing new operational patterns for the team to learn.

**Alternatives considered**:
- *ECS Fargate + ALB*: rejected — no free tier, requires an ALB, most expensive shape for this workload.
- *AWS Lightsail (instance or Containers)*: viable flat-rate alternative ($3.50–5/mo instance, $7–10/mo per Container node); not chosen because its Terraform provider resources are less battle-tested than core EC2/VPC, and one instance already comfortably fits the whole stack — Lightsail's main advantage (bundled flat billing) doesn't offset that. Worth revisiting only if raw EC2/VPC Terraform proves fiddlier than expected.
- *One EC2 instance per service*: rejected — would multiply EC2 hours ~8x per environment, both exceeding any free-tier hours and adding meaningful on-demand cost for no benefit given FR-012's no-scale requirement.

**Instance sizing note** — now asymmetric per environment, because of Decision 0:

*Dev* (no Keycloak) — container set is `core-api` + `gateway` + `billing` + `sandbox-worker` + `nats` + `openfga` + `redis` + `caddy`:

| Item | Est. RAM |
|---|---|
| OS + Docker daemon | ~300MB |
| 4× NestJS services (core-api, gateway, billing, sandbox-worker) | ~700MB |
| NATS + OpenFGA + Redis + Caddy | ~220MB |
| **Total baseline** | **~1.2GB** |

That comfortably fits **t4g.small** (2GB RAM) with ~800MB of real headroom for GC pressure and concurrent load.

*Prod* (Keycloak included) — adds a JVM process back to the same set:

| Item | Est. RAM |
|---|---|
| Dev's baseline (above) | ~1.2GB |
| Keycloak (JVM, `start` mode, Postgres-backed — not tuned to the bone) | ~500-600MB |
| **Total baseline** | **~1.8GB** |

That's the same tight-fit problem this research originally flagged for a Keycloak-inclusive single instance — **prod gets t4g.medium (4GB)** instead of t4g.small, giving genuine headroom (~2.2GB free) rather than a hopeful fit. Dev stays on t4g.small (Graviton/ARM throughout — ~10-20% cheaper than x86 t3 equivalents, nothing in this stack is architecture-sensitive). A pure "free tier" t3/t4g.**micro** (1GB RAM) is not recommended for either environment. Right-size down or up after observing real memory usage post-deploy.

## Decision 2: No NAT Gateway — app instance sits in a public subnet

**Decision**: The EC2 instance (running all app/adopted-infra containers) sits directly in a **public subnet**. RDS Postgres sits in a **private** subnet, reachable only from the EC2 instance's security group, with **no NAT Gateway** anywhere in the design.

**Rationale**: A NAT Gateway costs **~$32.85/mo** ($0.045/hr) plus per-GB data processing — a fixed cost regardless of traffic, and by far the single most common way small AWS deployments accidentally burn their budget. It's only needed when something in a *private* subnet must reach the *internet* outbound. Here:
- The app instance **needs** public inbound (it's serving public traffic) — a public subnet is the correct place for it, not a workaround; FR-008 requires isolating resources that *don't* need public exposure, and this one does.
- RDS needs **no outbound internet access at all** — only inbound from the app instance's security group — so it can sit in a private subnet with zero NAT dependency.
- This satisfies FR-008 (data store isolated from direct public reach) without paying for a NAT Gateway.

**Alternatives considered**: App instance in a private subnet behind an ALB — rejected per Decision 1 (ALB cost); app instance in a private subnet behind a NAT Gateway for its own outbound package-manager/API-call traffic — rejected, unnecessary since the instance already has a public IP/interface for inbound and can use that same interface for outbound.

## Decision 3: TLS via Caddy on the instance, not ACM+ALB

**Decision**: A **Caddy** (or nginx + certbot) reverse proxy runs as a container on the same EC2 instance, terminating TLS with **free Let's Encrypt certificates** and routing by hostname to the appropriate service container (`api.landfalls.ai` → core-api, etc.).

**Rationale**: ACM certificates are free, but only attach to an ALB or CloudFront — since Decision 1/2 already rule out an ALB for the app tier, ACM has nothing to attach to there. Caddy gets free, auto-renewing TLS with no AWS-side certificate cost, satisfying FR-010 (TLS on all public endpoints) at zero additional spend. ACM is still used for the CloudFront distributions in front of the static SPAs (Decision 4), where it's the natural fit.

**Alternatives considered**: Self-managed nginx + certbot cron — viable, more moving parts than Caddy's built-in automatic HTTPS; Caddy preferred for simplicity given this is explicitly not meant to be a long-lived platform (assumption: this Terraform codebase is scoped to today's app, not a reusable future platform).

## Decision 4: Static SPAs on S3 + CloudFront

**Decision**: `web` and `marketing` build to static assets deployed to **S3**, served through **CloudFront** (with ACM certs and Route 53 alias records), not through the EC2 instance's Caddy proxy.

**Rationale**: CloudFront's free tier (1TB/mo transfer, 10M requests) is effectively free indefinitely at this project's traffic level, and S3 storage for two small SPA builds is a few cents at most. This is also strictly cheaper and simpler than proxying static files through the app instance, and it matches the existing Vercel-for-`web` pattern conceptually (a CDN/edge host in front of a static build), just on AWS instead. `marketing` has no Dockerfile today (only `web` does) — this path avoids needing one, since neither SPA needs a server process at all.

**Alternatives considered**: Serve both SPAs from the EC2 instance via Caddy's static file serving — rejected, it would work but adds load/coupling to the single app instance for no cost benefit, and loses CloudFront's edge caching.

## Decision 5: Durability split for adopted infra — RDS in prod, containerized Postgres in dev

**Decision**: **Production** Postgres runs on **RDS** (db.t4g.micro, single-AZ, automated backups). **Dev** Postgres runs as a **container on the dev EC2 instance** (matching local dev exactly), with disposable storage. **OpenFGA** is pointed at a real Postgres-backed datastore (not the local-dev `memory` engine) in **both** environments. **Keycloak** (prod only — Decision 0) is likewise pointed at a real Postgres-backed datastore (`start` mode, `KC_DB=postgres`), never the local-dev `start-dev`/H2 mode. Both OpenFGA and Keycloak use their environment's own Postgres (RDS in prod, the containerized instance in dev) via separate database names, not a second database engine.

**Rationale**: Prod holds real user/org data created by real end users (User Story 2) — automated backups and managed durability matter there. Dev is explicitly for review/testing (User Story 1) and is allowed to be disposable per the resolved budget assumption (bounded evaluation window, not indefinite). Running dev's Postgres as a container instead of a second RDS instance saves ~$12/mo with no loss that matters for dev's purpose. OpenFGA and Keycloak must not stay in their local-dev-only ephemeral modes — the docker-compose file's own comment flags both in-memory OpenFGA and `start-dev`/H2 Keycloak as explicitly unsafe for anything beyond a laptop.

**Alternatives considered**: RDS for both environments — safer but ~$12/mo more for no real benefit given dev's disposable nature; containerized Postgres for both — rejected for prod given real user data is at stake.

## Decision 6: Secrets via SSM Parameter Store, not Secrets Manager

**Decision**: Application secrets (`AUTH_SESSION_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `SMTP_*`, `DATABASE_URL`, etc. — per `deploy/env.deploy.example`) are stored as **SSM Parameter Store SecureString** parameters (default AWS-managed KMS key), not AWS Secrets Manager. **`KEYCLOAK_CLIENT_SECRET`/`KEYCLOAK_REALM`/`KEYCLOAK_CLIENT_ID` are prod-only** (Decision 0) — dev's secret set omits them entirely, since dev doesn't deploy Keycloak.

**Rationale**: Secrets Manager costs **$0.40/secret/month** plus API-call charges — for ~10 secrets × 2 environments, that's real recurring cost for a capability SSM Parameter Store provides for free (Standard tier, SecureString with the default `aws/ssm` KMS key has no additional charge). Satisfies FR-009 (managed secret store, nothing in source/state) at zero cost. Secrets Manager's extra features (automatic rotation, cross-account sharing) aren't needed here.

**Alternatives considered**: Secrets Manager — rejected on cost alone for this budget; HashiCorp Vault (self-hosted) — rejected per constitution Principle I (adopt, don't build/operate infra plumbing when a managed option exists) and would itself need a container + persistent storage, adding cost and complexity for no benefit over the free SSM option.

## Decision 7: DNS — `landfalls.ai` via a single Route 53 hosted zone

**Decision**: One Route 53 public hosted zone for `landfalls.ai` (**$0.50/mo flat**, per the user's confirmed domain), with subdomains distinguishing environment and surface:

| Subdomain | Serves |
|---|---|
| `landfalls.ai` (+ `www`) | Production landing page (`marketing`, S3+CloudFront) |
| `app.landfalls.ai` | Production product app (`web`, S3+CloudFront) — the app's own direct URL, per FR-004 |
| `api.landfalls.ai` | Production backend (EC2 instance via Caddy → core-api/gateway/billing/sandbox-worker) |
| `dev.landfalls.ai` | Dev product app (`web`, S3+CloudFront) — dev has no landing-page requirement (FR-003), so it points straight at the app |
| `api-dev.landfalls.ai` | Dev backend |

**Rationale**: A single hosted zone covers every subdomain needed for both environments at one flat $0.50/mo, satisfying FR-014. This structure keeps prod's landing→app relationship (FR-004) identical in shape to the existing `apps/marketing` → `apps/web` link (a real, directly-reachable app URL that the landing page happens to link to), while giving dev its own independent, stable URL (FR-003) without needing a landing page in front of it.

**Alternatives considered**: A single shared domain per environment without a dedicated `app.` subdomain (routing by path instead) — rejected, path-based routing between a static SPA and dynamic API behind CloudFront is more complex than DNS-based subdomain routing for no cost benefit.

## Decision 8: Cost guardrail — AWS Budgets, with a proactive circuit breaker

**Decision**: An **AWS Budgets** cost budget (free — no charge for the first several budgets) tracks combined spend across both environments, with alert thresholds at 50%, 80%, and 100% of $200, notifying the operator by email (SNS topic). **In addition**, a **Budget Action** (also free) is attached at 100%: it automatically stops both environments' EC2 instances (and, if reachable in time, signals RDS to stop) rather than only sending an email someone might not see in time.

**Rationale**: Directly satisfies FR-006/FR-007/SC-003. A notification alone is detection, not prevention — if a spend spike happens overnight or over a weekend, an email sitting unread doesn't stop the bill from growing. AWS Budgets' Budget Actions feature can execute an SSM Automation runbook (stop EC2 instances) automatically when a threshold is crossed, at no extra cost beyond the budget itself. This turns the $200 ceiling into an actual hard stop, not just an alert.

**Alternatives considered**: Notification-only (the original plan) — insufficient on its own for someone who explicitly wants to *prevent* overspend, not just hear about it after the fact.

## Decision 9: No SSH — admin access via AWS Systems Manager Session Manager

**Decision**: The app instance's security group has **no inbound port 22 at all**. Administrative shell access goes through **AWS Systems Manager Session Manager** instead (an outbound-only connection from the instance's SSM agent to AWS — no inbound port needed on either instance).

**Rationale**: The earlier plan (security group allowing 22 from an "operator-supplied CIDR") is a reasonable mitigation, but it's still an open inbound port and a set of SSH keys to manage/rotate/leak. Session Manager removes the port entirely — nothing to scan, brute-force, or leave open by accident — and every session is logged (optionally to CloudWatch Logs/S3) for free, which is a better audit trail than SSH access ever gives by default. Cost: $0 (Session Manager itself is free; it needs the SSM agent, already bundled in Amazon Linux 2023, and an IAM permission on the instance role).

**Alternatives considered**: SSH from a fixed operator IP — rejected now that a free, more secure, better-audited alternative exists with no functional downside for a single-operator setup.

## Decision 10: Encryption at rest — EBS and RDS

**Decision**: The app instance's root EBS volume and the prod RDS instance both have **encryption at rest enabled** (AWS-managed KMS key, the default — no separate KMS key management needed).

**Rationale**: Directly satisfies FR-010's "encrypt data at rest" requirement, which earlier decisions referenced but didn't make an explicit resource-level setting. Cost: **$0** — EBS/RDS encryption with the default AWS-managed key adds no additional charge over unencrypted storage of the same size/type.

## Decision 11: Baseline audit trail — CloudTrail

**Decision**: One **CloudTrail** trail (management events only) logs every AWS API call made against the account — who changed what infrastructure, when.

**Rationale**: Complements the *application's* own event-sourced audit trail (constitution Principle IV) with an *infrastructure*-level one — e.g., if someone modifies a security group or reads a secret via the AWS console/CLI outside of Terraform, that's visible. Cost: management-event CloudTrail is **free** for one trail per region (data-event logging, which this doesn't need, is what costs extra).

## Decision 12: Bot / traffic-abuse cost protection

**Decision (baseline, applied regardless)**:
- **AWS Shield Standard** — automatic and free for every AWS resource; no action needed, just documented here so it's not mistaken for a gap. Covers common network/transport-layer (L3/L4) flood patterns.
- **Caddy rate limiting** (the `caddy-ratelimit` plugin, built into the Caddy image via a custom `xcaddy` build) throttles repeat offenders per-IP at the instance itself — free, blocks the "one abusive bot/script hammering the API" pattern before it burns CPU or bandwidth.
- **CloudFront cache policies** on the static sites (`web`, `marketing`) with sensible TTLs, so repeated/bot crawling is served from the edge cache rather than re-hitting S3 origin on every request — reduces both cost and origin load.

**Open decision — needs your call**: none of the above stops a sustained, distributed (many-IP) application-layer flood against the *dynamic API* path (`api.landfalls.ai`, straight to the EC2 instance) — that needs **AWS WAF**, and WAF only attaches to CloudFront, an ALB, or API Gateway, not directly to a raw EC2 instance. Getting WAF in front of the API specifically would mean adding a **CloudFront distribution in front of the EC2 instance** (in addition to the two already planned for the static sites), with the instance's security group tightened to accept traffic only from CloudFront. See the two tiers below.

| | Tier A — baseline (above) only | Tier B — add WAF + CloudFront-for-API |
|---|---|---|
| Protects | Static sites (`web`, `marketing`) fully; API protected only at L3/L4 (Shield) + single-IP rate limiting (Caddy) | Static sites + API, including distributed/multi-IP L7 bot floods, via WAF rate-based rules + managed rule groups |
| Extra cost | $0 | ~$7–8/mo per environment protected (WAF WebACL + rules + per-request charges — cheap relative to ALB/NAT, but not free) |
| Architecture change | None | New CloudFront distribution fronting the EC2 instance per protected environment; SG tightened to CloudFront-origin traffic only |

Tier A is what's reflected in the rest of this document by default. Tell me if you want Tier B (and whether for prod only, or both environments) and I'll update the network/static_site decisions and re-run the cost estimate.

## Decision 13: Bedrock IAM readiness for the diagnosis (investigator) agent

**Decision**: The app instance's IAM role additionally grants `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream`, scoped to the specific Anthropic Claude model ARN(s) the diagnosis agent uses (e.g. `arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-*`) — not `bedrock:*`. No new networking is required: the app instance already has direct internet egress from its public subnet (Decision 2), which is sufficient to reach Bedrock's regional endpoint over TLS; no NAT Gateway or VPC interface endpoint is needed for this.

**Rationale**: `specs/004-diagnosis-agent/research.md` (Decision D2) states production's model provider is "Claude Opus-class via Strands `BedrockModel`" — Ollama/Qwen is explicitly scoped to "dev + real local live sessions," i.e. a developer's own workstation, not a deployed environment. Since both AWS environments here are deployed servers, Bedrock is the correct provider for both, not Ollama (which also wouldn't fit this instance sizing — a 30B-parameter local model needs far more RAM than a t4g.small/medium has, which is moot since Bedrock runs the model remotely, not on this instance at all). `us-east-1` (already this plan's default region) has broad Bedrock/Claude model availability. Region and networking are the only infra-side concerns; the actual provider selection is application code (see the flagged gap below).

**Cost note**: Bedrock is billed per-token, not a fixed line item — it isn't in the ~$30/mo estimate below. Usage-based cost is still covered by the combined $200 AWS Budget (Decision 8), and the Budget Action's EC2-stop indirectly caps it too, since nothing calls Bedrock except code running on that same instance — stop the instance, Bedrock calls stop.

**Manual, one-time prerequisite** (Terraform cannot fully automate this): AWS requires explicit per-account "model access" approval for Anthropic models on Bedrock (accepting Anthropic's EULA) before `InvokeModel` calls succeed. Document this in `deploy/aws/README.md` alongside the nameserver-delegation step (both are one-time, console-side, outside Terraform's reach).

**Known gap, flagged and out of scope for this feature**: `libs/diagnosis-agent/src/model.mjs`'s `buildModel()` only implements the Ollama branch today — any other `LANDFALL_AGENT_PROVIDER` value throws, and the unset default silently points at `http://localhost:11434/v1` (nothing in this docker-compose stack serves that). **The diagnosis agent will not functionally work in either deployed environment until that application-side Bedrock branch is written** — this infra prepares the IAM/network path for when it is, but does not (and, being a Terraform-only feature, should not) implement it. Recorded here — and in spec.md's Assumptions — so it isn't silently lost; it's real application work, likely its own small spec.

## Open item flagged, not resolved here

`landfall.app` is referenced in a few places in the existing application code (outbound email sender address in `magic-link.service.ts`, an SCIM documentation URI) while this infrastructure uses the operator's actual domain, `landfalls.ai`. Per the spec's Assumptions, reconciling those references is out of scope for this feature — noted here so `/speckit-tasks` doesn't silently drop it, but it isn't a blocking dependency for standing up the infrastructure itself (the app doesn't functionally depend on that string matching its real domain).

## Estimated cost

Per environment (worst case — new-account credit-draw pricing model, not the classic 12-month free-tier pool, since AWS's Free Tier terms for new accounts changed to a $200-credit model in mid-2025 and this plan should hold regardless of which model the operator's account is on):

| Item | Monthly (prod — RDS, Keycloak, t4g.medium) | Monthly (dev — containerized DB, no Keycloak, t4g.small) |
|---|---|---|
| EC2 (t4g.medium prod / t4g.small dev) | ~$12 | ~$6 |
| RDS db.t4g.micro (single-AZ) + 20GB | ~$12 | $0 (containerized) |
| EBS storage (instance + RDS) | ~$2 | ~$2 |
| Route 53 hosted zone | shared $0.50 total | — |
| S3 + CloudFront | ~$0–1 | ~$0–1 |
| SSM Parameter Store | $0 | $0 |
| AWS Budgets | $0 | $0 |
| Bedrock (diagnosis agent, pay-per-token) | usage-based, not fixed | usage-based, not fixed |
| **Environment total (fixed costs)** | **~$27/mo** | **~$9/mo** |

**Combined ≈ $36/mo fixed**, plus variable Bedrock usage — still giving roughly a **5+ month runway** on the $200 credit even at full on-demand pricing with no free-tier hours applied at all, comfortably inside a "bounded evaluation window" (resolved FR-006). These per-instance-size figures are estimates pending confirmation in the AWS Pricing Calculator / Cost Explorer once deployed (tasks.md T053) — treat them as directional, not exact. If the account still qualifies for classic free-tier hours, actual spend is lower still.
