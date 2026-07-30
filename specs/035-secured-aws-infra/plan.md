# Implementation Plan: Secured AWS Infrastructure (Terraform)

**Branch**: `035-secured-aws-infra` | **Date**: 2026-07-29 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/035-secured-aws-infra/spec.md`

## Summary

Stand up a Terraform-only AWS environment with two isolated deployments — `dev` (externally reachable, no landing-page requirement) and `prod` (reached via the public landing page, which links to the product app's own public URL) — hosting the existing application (4 NestJS services, 2 static SPAs, and the constitution's already-adopted NATS/OpenFGA components) under a hard $200 one-time budget. Keycloak is **excluded from dev, included in prod** (research.md Decision 0): the app's native magic-link sign-in is self-contained and independent of it, so dev gets no enterprise SSO/SCIM/CLI-OAuth in exchange for a meaningfully lighter, cheaper instance — but prod, the environment real users reach, deploys Keycloak so those features genuinely work there. The technical approach (`research.md`) avoids the two classic AWS budget-killers — NAT Gateways and Application Load Balancers — by running each environment's containers on a single EC2 instance in a public subnet (Caddy on-box for free TLS), keeping only the database private, serving the two SPAs from S3+CloudFront, and using free SSM Parameter Store instead of paid Secrets Manager. A security pass (post-design) added: no SSH anywhere (AWS Systems Manager Session Manager instead), encryption at rest on the instance's EBS volume and RDS, a CloudTrail audit trail, per-IP rate limiting on the Caddy proxy plus AWS Shield Standard's automatic DDoS protection against bot/traffic-driven cost, a Budget Action that automatically stops compute at 100% of the $200 ceiling rather than only notifying, and least-privilege Bedrock IAM readiness for the diagnosis agent (research.md Decision 13). **This whole environment is explicitly an interim, cost-minimized evaluation architecture** — see spec.md's Assumptions for what changes (WAF-grade bot protection, likely the Kubernetes/Helm path) once this goes to real production. This is a third deploy path alongside the existing Vercel+Fly.io path (`deploy/DEPLOY.md`) and the Kubernetes/Helm path — not a replacement for either.

## Technical Context

**Language/Version**: TypeScript on Node.js 22 (existing NestJS services, per `deploy/docker/*.Dockerfile`); React 18/Vite for the two SPAs. No application code changes — this feature is infrastructure only.
**Primary Dependencies**: Terraform (AWS provider) for all infrastructure. Application-side dependencies (NestJS 11, Prisma/Postgres, ioredis, NATS client, OpenFGA client) are pre-existing and unchanged; Keycloak is deployed in prod only, not dev (research.md Decision 0).
**Storage**: PostgreSQL 16 + pgvector (RDS in prod, containerized in dev — research.md Decision 5); Redis/Valkey (containerized, both environments — not a source of truth, disposable); a separate Postgres database for Keycloak, prod only.
**Testing**: `terraform validate` / `terraform plan` for infra correctness; scripted external smoke tests against deployed URLs mapping to each Success Criterion (SC-001 dev reachability, SC-002 landing→signup flow, SC-005 external port scan). Existing application test suites (Jest, Testcontainers) are unaffected by this feature.
**Target Platform**: AWS (single region — `us-east-1` default, cheapest/most-available for the services used; not scale/latency-sensitive per FR-012), Linux containers via Docker/docker-compose on EC2.
**Project Type**: Infrastructure-as-code for an existing web application (frontend SPAs + NestJS backend services) — no new application surface.
**Performance Goals**: None beyond parity with the application's existing behavior — this feature changes *where* the app runs, not its performance characteristics.
**Constraints**: Combined AWS spend ≤ $200 for the evaluation window (FR-006), enforced by an automatic stop, not just a notification (FR-015); Terraform-only provisioning, no console-managed resources (FR-001); single instance per service, no autoscaling/HA (FR-012); domain is `landfalls.ai` (FR-014, resolved); no inbound admin ports on any public security group (FR-017); baseline bot/traffic-abuse cost mitigation required, WAF-grade protection optional (FR-016, research.md Decision 12 — tier pending operator decision).
**Scale/Scope**: dev — 1 EC2 instance (t4g.small) running 7 containers [core-api, gateway, billing, sandbox-worker, NATS, OpenFGA, Redis] + Caddy + containerized Postgres + 1 S3/CloudFront static site (`web` only). prod — 1 EC2 instance (t4g.medium) running 8 containers [dev's 7 + Keycloak] + Caddy + RDS + 2 S3/CloudFront static sites (`web`, `marketing`). Plus 1 shared Route 53 zone + shared AWS Budgets guardrail + shared CloudTrail trail.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Notes |
|---|---|---|
| I. Buy/Adopt Over Build | **PASS** | This feature hosts already-adopted components (NATS, OpenFGA, and Keycloak in prod — all chosen under this same principle elsewhere); Keycloak is scoped out of dev only, since dev's reviewer-facing purpose doesn't need it, while prod keeps it so enterprise SSO/SCIM/CLI-OAuth genuinely work in the environment real users reach (research.md Decision 0). The new buy-vs-build question specific to this feature is the AWS compute/secrets shape, resolved in `research.md` with recorded alternatives (EC2+docker-compose over ECS/Fargate; SSM Parameter Store over Secrets Manager; Caddy+Let's Encrypt over ACM+ALB). |
| II. Security & Multi-Tenant Isolation First | **PASS** | Private DB subnet + security-group-scoped access (FR-008), secrets in a managed store never in source/state (FR-009), TLS on every public endpoint (FR-010), least-privilege IAM per component (FR-011), no inbound admin ports — SSM Session Manager only (FR-017), encryption at rest on EBS/RDS (FR-010), a CloudTrail audit trail, and baseline bot/DDoS cost mitigation with a documented paid upgrade path (FR-016, research.md Decision 12). Tenant RLS isolation is implemented at the application/DB layer already and is unaffected by hosting choice. |
| III. Built for Scale & Statelessness From Day One | **DEVIATION — justified, see Complexity Tracking** | FR-012 explicitly excludes horizontal scaling/HA/multi-replica for this environment. |
| IV. Event-Sourced Truth & Immutable Auditability | **PASS** (unaffected) | Postgres event store's model doesn't change with hosting; RDS/containerized choice only affects durability posture (research.md Decision 5), not the event-sourcing model itself. |
| V. Human-in-the-Loop for State-Changing Actions | **N/A** | Not applicable to hosting infrastructure. |
| VI. Monorepo & Framework Discipline (NestJS) | **PASS** | Infra lives under `deploy/aws/` alongside the existing `deploy/fly/`, `deploy/helm/` conventions; no change to app structure or framework usage; all 4 backend services keep their existing Dockerfiles. |
| VII. Spec-Driven, Test-Backed Delivery | **PASS** | This plan follows specify → plan → tasks; success criteria are measurable (spec.md); `terraform plan`/`validate` plus scripted smoke tests stand in for this feature's "tests." |

## Project Structure

### Documentation (this feature)

```text
specs/035-secured-aws-infra/
├── plan.md              # This file
├── research.md          # Phase 0 output — architecture decisions + rationale
├── data-model.md        # Phase 1 output — Terraform resource/state model
├── quickstart.md        # Phase 1 output — how to apply/destroy each environment
├── contracts/           # Phase 1 output — the DNS/URL/port contract other work relies on
└── tasks.md             # Phase 2 output (/speckit-tasks — not created by this command)
```

### Source Code (repository root)

```text
deploy/aws/                          # NEW — this feature's Terraform, alongside existing deploy/fly, deploy/helm
├── modules/
│   ├── network/                     # VPC, public subnet (app), private subnet (db), security groups — no NAT
│   │                                 # Gateway, no port 22 (SSM Session Manager instead, research.md Decision 9)
│   ├── app_instance/                # EC2 instance (encrypted root volume) + docker-compose rendering (core-api,
│   │                                 # gateway, billing, sandbox-worker, nats, openfga, redis + Keycloak IFF
│   │                                 # deploy_keycloak=true — prod only, research.md Decision 0) + custom Caddy
│   │                                 # image (TLS + rate limiting)
│   ├── database/                    # RDS Postgres (prod, encrypted) — parameterized so dev can opt out (containerized)
│   ├── static_site/                 # S3 + CloudFront + ACM + cache policy, reused for both `web` and `marketing`
│   ├── dns/                         # Route 53 hosted zone (landfalls.ai) + records for both environments
│   ├── secrets/                     # SSM Parameter Store SecureString parameters, least-privilege read policy
│   ├── budget/                      # AWS Budgets + SNS alert at 50/80/100% + Budget Action (auto-stop at 100%)
│   └── audit/                       # CloudTrail trail (management events) + its S3 log bucket
├── envs/
│   ├── shared/                      # Singleton resources: DNS zone, budget guardrail, CloudTrail
│   ├── dev/                         # Root module call + tfvars for dev — own state, containerized Postgres,
│   │                                 # deploy_keycloak=false, t4g.small
│   └── prod/                        # Root module call + tfvars for prod — own state, RDS Postgres,
│                                     # deploy_keycloak=true, t4g.medium
└── README.md                        # How this path relates to deploy/DEPLOY.md's Path A/B, plus the explicit
                                      # "interim architecture" note (what changes for real production)

deploy/docker/
└── marketing.Dockerfile             # NEW — currently missing; needed if marketing is ever containerized
                                      # (this plan serves it via S3+CloudFront instead, per research.md Decision 4,
                                      # so this file is only needed if a future path requires a container build)
```

**Structure Decision**: A new `deploy/aws/` tree, mirroring the existing `deploy/fly/` and `deploy/helm/` per-target conventions rather than introducing a different layout. Terraform modules are split by concern (network, compute, database, static site, DNS, secrets, budget) and instantiated twice — once per environment under `deploy/aws/envs/{dev,prod}/` — each with **separate state**, satisfying FR-013 (a change to one environment cannot alter the other). No changes to `apps/*` application code are needed; this feature only adds infrastructure and (optionally) one missing Dockerfile.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Principle III (single instance, no HA/autoscaling) | The spec's own resolved scope (FR-012) explicitly excludes scaling for this environment — it funds a bounded evaluation window (resolved FR-006) on a $200 ceiling, and the team's stated plan is a future migration to Kubernetes when scale is actually needed, not scaling this Terraform codebase in place. | A multi-replica/HA design was rejected because it would multiply EC2/RDS cost across every environment for a requirement that doesn't exist yet, directly conflicting with the $200 budget guardrail (FR-006) that every other decision in this plan is built around. This is scoped as a deliberate, time-boxed exception, not a precedent for skipping Principle III on future work. |
