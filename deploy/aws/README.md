# Deploying Landfall — Path C: AWS (Terraform)

This is **Path C**, alongside `deploy/DEPLOY.md`'s **Path A** (Vercel + Fly.io) and
**Path B** (Kubernetes via `deploy/helm/landfall`). All Terraform for this path lives
under `deploy/aws/`.

**This is a deliberately cost-minimized evaluation architecture, not the final
production target.** It exists to run both a reviewable dev deployment and a real
production deployment inside a bounded ~$200 AWS credit, on infrastructure the team
will likely outgrow. See "Interim architecture" below for exactly what that trade-off
is and what changes once this goes to real production.

**Status of this directory: code only.** Every module and root config here has been
written and validated (`terraform validate`, plus a full `terraform apply` cycle
against a local LocalStack instance — see "How this was tested" below), but **nothing
has been applied against real AWS**. Applying it is a deliberate, separate step the
operator takes after reviewing this README.

---

## Architecture at a glance

| | Dev | Prod |
|---|---|---|
| Purpose | External reviewer access (US1) | Real users, reached via the landing page (US2) |
| Reachable at | `dev.landfalls.ai` / `api-dev.landfalls.ai` | `landfalls.ai` (+`www`) → `app.landfalls.ai` / `api.landfalls.ai` |
| Compute | 1× EC2 `t4g.small` | 1× EC2 `t4g.medium` |
| Auth | Native magic-link only (no Keycloak) | Native magic-link **+ Keycloak** (SSO/SCIM/CLI-OAuth) |
| Postgres | Containerized on the instance | RDS `db.t4g.micro`, encrypted, automated backups |
| Est. fixed cost | ~$9/mo | ~$27/mo |

Both environments share one Route 53 zone, one AWS Budgets guardrail ($200,
combined), and one CloudTrail trail — all instantiated once from `envs/shared/`, not
duplicated per environment. Full rationale for every decision below is in
`specs/035-secured-aws-infra/research.md`.

**No ALB, no NAT Gateway, no ECS/Fargate anywhere** — these are the three most common
ways a small AWS deployment silently burns its budget, and none of them are needed
here (research.md Decisions 1–2). TLS terminates via Caddy (free Let's Encrypt) on the
EC2 instance for the API, and via CloudFront+ACM for the two static SPAs.

```
deploy/aws/
├── bootstrap/          # one-time: S3 state bucket + DynamoDB lock table
├── modules/            # network, secrets, static_site, database, dns(+record),
│                        # app_instance, budget(+action), audit
└── envs/
    ├── shared/         # Route 53 zone, AWS Budgets, CloudTrail — singletons
    ├── dev/            # t4g.small, no Keycloak, containerized Postgres
    └── prod/           # t4g.medium, Keycloak, RDS Postgres, landing page
```

---

## Prerequisites

- Terraform >= 1.15 (`brew tap hashicorp/tap && brew install hashicorp/tap/terraform` —
  the `terraform` formula was pulled from `homebrew-core` after HashiCorp's license
  change).
- An AWS account with the $200 credit and CLI credentials configured.
- Ownership of the `landfalls.ai` domain at some registrar.
- Docker (the `app_instance` module builds and pushes container images at apply time).

## Deploy order

### 1. Bootstrap remote state (once, ever)

```bash
cd deploy/aws/bootstrap
terraform init
terraform apply -var="state_bucket_name=<globally-unique-bucket-name>"
```

Creates the S3 bucket (versioned, encrypted) + DynamoDB lock table that every other
root's `backend.tf` points at. Note the bucket name — every other root needs it.

### 2. Shared singleton resources

```bash
cd deploy/aws/envs/shared
terraform init -backend-config="bucket=<state-bucket-name>"
cp terraform.tfvars.example terraform.tfvars   # fill in alert_email
terraform apply
```

Creates the `landfalls.ai` Route 53 zone, the combined $200 AWS Budget (with its
auto-stop action's dependencies), and the CloudTrail trail.

**Manual step (Terraform can't do this):** delegate `landfalls.ai`'s nameservers at
your registrar to the zone's `name_servers` output. DNS records created later won't
resolve publicly until this propagates.

**Manual step (Terraform can't do this):** request Bedrock model access for the
Anthropic Claude model(s) referenced in `modules/app_instance/variables.tf`'s
`bedrock_model_arns` default, in the AWS Console → Bedrock → Model access. AWS
requires an explicit per-account EULA acceptance before `InvokeModel` calls succeed
(research.md Decision 13) — without this, Bedrock calls will fail even though the IAM
permissions are correctly in place.

**Manual step:** confirm the SNS email subscription — AWS sends a confirmation link to
`alert_email` on first subscribe; budget alerts won't deliver until it's clicked.

### 3. Dev

```bash
cd deploy/aws/envs/dev
terraform init -backend-config="bucket=<state-bucket-name>"
cp terraform.tfvars.example terraform.tfvars   # fill in real secret values
terraform apply
```

Then, per `quickstart.md`: enable the `vector`/`citext` Postgres extensions and run
`prisma migrate deploy` against dev's `DATABASE_URL`.

### 4. Prod

```bash
cd deploy/aws/envs/prod
terraform init -backend-config="bucket=<state-bucket-name>"
cp terraform.tfvars.example terraform.tfvars   # fill in real secret + Keycloak values
terraform apply
```

Then, per `quickstart.md`: same migration step against prod's `DATABASE_URL`, **plus**
import `deploy/docker/keycloak/landfall-realm.json` into prod's Keycloak (Admin →
Realm → Import) and point its redirect/web origins at `https://app.landfalls.ai`. The
`KEYCLOAK_CLIENT_SECRET` you put in `terraform.tfvars` must match the `landfall-core`
client's secret in that realm JSON.

---

## Interim architecture — what changes at real production scale

This environment is deliberately cost-minimized to fit a bounded ~$200 evaluation
window, not built as the long-term production target:

- **Dev drops Keycloak entirely** (native magic-link auth only, `t4g.small`) — its
  purpose is external reviewer access, not exercising SSO/SCIM/CLI-OAuth.
  **Prod keeps Keycloak** (`t4g.medium`) specifically so those enterprise features
  genuinely work in the one environment real users and customers reach.
- **Single EC2 instance per environment, no horizontal scale, no HA** — one instance
  running every container via docker-compose. FR-012 explicitly permits this for now.
- **Baseline (Tier A) bot/traffic protection only** — Shield Standard (free, automatic)
  + Caddy per-IP rate limiting + CloudFront edge caching. This stops single-IP abuse
  and common flood patterns but **not** a sustained, distributed (many-IP)
  application-layer flood against `api.landfalls.ai`. Stopping that needs AWS WAF,
  which only attaches to CloudFront/ALB/API Gateway — not a raw EC2 instance — so it
  would require adding a CloudFront distribution in front of the API too (Tier B,
  research.md Decision 12, ~$7–8/mo per protected environment). Not built here; revisit
  once real traffic patterns are observed.

**When this goes to real production**, expect:
- A move to the Kubernetes/Helm path (`deploy/helm/landfall`, Path B) for actual
  horizontal scale and HA — this EC2-single-instance shape was never meant to be that.
- Tier B bot protection (WAF + CloudFront-for-API) added once real traffic justifies
  the cost.
- Reassessing instance sizing/RDS multi-AZ once real usage data exists (the sizing in
  this doc is estimated, not measured under load).

**Known, out-of-scope gap:** the diagnosis (investigator) agent's Bedrock model
provider is IAM/network-ready here (`modules/app_instance/iam.tf` scopes
`bedrock:InvokeModel`/`InvokeModelWithResponseStream` to specific Claude model ARNs),
but `libs/diagnosis-agent/src/model.mjs`'s `buildModel()` only implements the Ollama
branch today — any other `LANDFALL_AGENT_PROVIDER` value throws. **The diagnosis agent
will not functionally run real investigations in either deployed environment** until
that application-side Bedrock branch is written. That's real application work outside
this Terraform-only feature's scope, likely its own small spec.

**Known, out-of-scope discrepancy:** `landfall.app` is referenced in a few places in
the existing application code (the magic-link outbound sender address, an SCIM
documentation URI) while this infrastructure uses the operator's actual domain,
`landfalls.ai`. Reconciling those references is out of scope here — noted so it isn't
silently lost, but it doesn't block standing up the infrastructure itself.

---

## Cost

See `specs/035-secured-aws-infra/research.md`'s "Estimated cost" section for the full
breakdown. Summary: **~$9/mo (dev) + ~$27/mo (prod) ≈ $36/mo fixed**, plus usage-based
Bedrock token cost — roughly a 5+ month runway on the $200 credit even at full
on-demand pricing. These are estimates pending confirmation in Cost Explorer once both
environments have actually run for a few days; treat them as directional.

## Security posture

No SSH anywhere — admin shell access is via `aws ssm start-session --target
<instance-id>` (Session Manager), not a key pair or an open port 22. Root EBS volumes
and the prod RDS instance are encrypted at rest (default AWS-managed KMS key, no extra
cost). Secrets live in SSM Parameter Store `SecureString` under `/landfall/{env}/*`,
never in Terraform source or committed `.tfvars` (only `*.tfvars.example` is
committed — `deploy/aws/**/terraform.tfvars` is gitignored). One CloudTrail trail
covers both environments' management-event API history.

## How this was tested

Every module `terraform validate`s cleanly. Beyond that, both `envs/dev` and
`envs/prod` (plus `bootstrap` and `envs/shared`) were `terraform apply`'d against a
local **LocalStack** instance (`docker run localstack/localstack:4.9`, Community
edition) to catch real bugs `validate` alone can't — and it did catch two:

1. A sensitive-tainted map used directly as a `for_each` key set (Terraform disallows
   this) — fixed by deriving the key set with `nonsensitive()` while keeping the
   actual secret *values* fully sensitive.
2. An emptiness filter over `merge(var.secrets, var.generated_values)` that made the
   whole `for_each` key set "unknown until apply" in prod specifically, because
   `generated_values.DATABASE_URL` there is built from an RDS endpoint that doesn't
   exist yet at plan time (dev's equivalent value is a static string, so this only
   surfaced once prod was tested). Fixed by only ever filtering `var.secrets`
   (always plan-time-known, user-supplied) for emptiness, never `generated_values`
   (internally computed, never intentionally empty). The same unknown-until-apply
   pattern also broke the budget-action module's RDS-conditional `count`/`dynamic`
   blocks (`var.rds_instance_id == null ? ... `) for the identical reason — fixed by
   adding an explicit, statically-known `manage_rds` boolean instead of inferring
   presence from the ID value itself.

LocalStack Community (not Pro) doesn't emulate ECR, CloudFront, ACM, RDS, or AWS
Budgets/CloudTrail's actual resource creation (confirmed live, HTTP 501 "not included
in your current license plan" for each) — those paths were validated structurally
(`terraform validate`, provider schema checks) but not exercised end-to-end locally.
Everything else — VPC/subnets/security groups, IAM roles/policies/instance profiles,
S3 buckets+policies, SSM parameters, Route 53 zone/records, SNS — was created
successfully against LocalStack. No resource was ever created against real AWS during
this work.
