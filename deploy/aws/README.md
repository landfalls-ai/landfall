# Deploying Landfall — Path C: AWS (Terraform)

This is **Path C**, alongside `deploy/DEPLOY.md`'s **Path A** (Vercel + Fly.io) and
**Path B** (Kubernetes via `deploy/helm/landfall`). All Terraform for this path lives
under `deploy/aws/`.

**This is a deliberately cost-minimized evaluation architecture, not the final
production target.** It exists to run both a reviewable dev deployment and a real
production deployment inside a bounded ~$200 AWS credit, on infrastructure the team
will likely outgrow. See "Interim architecture" below for exactly what that trade-off
is and what changes once this goes to real production.

**Status: `dev` is live.** `envs/dev` has been fully applied against real AWS
(`us-east-1`) — the app containers are running, the database is migrated, and
`https://dev.landfalls.ai` / `https://api-dev.landfalls.ai` serve real traffic
end-to-end (verified 2026-07-30; see "How this was tested" and research.md Decision 14
for exactly what that took, including nine real bugs found and fixed along the way).
`envs/prod` has not been applied yet. Every module and root config also
`terraform validate`s cleanly and was separately exercised against a local LocalStack
instance before the real deploy.

**`dev` moved onto managed RDS + ElastiCache 2026-08-21** (the operator's own words: "our
dev env serves as our prod env"), matching what feature 092 already did for the public
hostnames — the environment customers actually depend on no longer runs its database/cache
as disposable containers on the app instance's own disk. This Terraform is written and
`validate`s cleanly but has **not yet been applied** — see "Cutover: dev to managed RDS +
ElastiCache" under "Operational runbook" below for the required order of operations
(existing container data must be migrated across, not just pointed at empty new resources).

---

## Architecture at a glance

| | Dev | Prod |
|---|---|---|
| Purpose | External reviewer access (US1) | Real users, reached via the landing page (US2) |
| Reachable at | `dev.landfalls.ai` / `api-dev.landfalls.ai` | `landfalls.ai` (+`www`) → `app.landfalls.ai` / `api.landfalls.ai` |
| Compute | 1× EC2 `t4g.small` | 1× EC2 `t4g.medium` |
| Auth | Native magic-link only (no Keycloak) | Native magic-link **+ Keycloak** (SSO/SCIM/CLI-OAuth) |
| Postgres | RDS `db.t4g.micro`, encrypted, automated backups (moved off-container 2026-08-21 — see "Cutover" runbook) | RDS `db.t4g.micro`, encrypted, automated backups |
| Redis/Valkey | ElastiCache (Valkey) `cache.t4g.micro`, single node (moved off-container 2026-08-21) | Containerized on the instance |
| Est. fixed cost | ~$35/mo once applied (was ~$9/mo containerized — see "Cost" below) | ~$27/mo |

Both environments share one Route 53 zone, one AWS Budgets guardrail ($200,
combined), and one CloudTrail trail — all instantiated once from `envs/shared/`, not
duplicated per environment. Full rationale for every decision below is in
`specs/035-secured-aws-infra/research.md`.

**No ALB, no NAT Gateway, no ECS/Fargate anywhere** — these are the three most common
ways a small AWS deployment silently burns its budget, and none of them are needed
here (research.md Decisions 1–2). TLS terminates via Caddy (free Let's Encrypt) on the
EC2 instance for the API, and via CloudFront+ACM for the two static SPAs.

### The container build pipeline

Each backend service's Dockerfile (`deploy/docker/{core-api,sandbox-worker}.Dockerfile`)
does, per image:

1. `pnpm nx build <app>` — a real Nx target (`@nx/webpack:webpack` + `NxAppWebpackPlugin`,
   configured per-app in `apps/<app>/webpack.config.js`) bundles the app's own source **and**
   every `@landfall/*` workspace lib it depends on into one file, while leaving real third-party
   npm packages (`@nestjs/*`, `reflect-metadata`, `@prisma/client`, …) external — a custom webpack
   plugin in each config handles this split, since `@nx/webpack`'s own auto-detection only scans
   the workspace-root `node_modules` and misses project-level dependencies in this pnpm layout.
   `generatePackageJson: true` additionally emits a real, standalone `package.json` next to the
   bundle, listing exactly those external packages at their real resolved versions.
2. The runtime stage does a plain, fresh `pnpm install --prod` against that generated
   `package.json` — a completely ordinary, non-monorepo Node install, sidestepping every pnpm
   workspace/virtual-store complication entirely (see research.md Decision 14, Finding 6, for why
   three other approaches were tried and rejected first).
3. `@landfall/persistence` (used directly or transitively by most services) needs
   `pnpm nx run persistence:db:generate` run explicitly before the build — pnpm blocks
   dependencies' own postinstall scripts by default, so Prisma's generated client never appears
   without it — and again after the fresh runtime install, since that install resolves a fresh,
   ungenerated `@prisma/client` into its own separate location.

This is genuinely load-bearing: none of the four services could produce a working container image
before this was fixed (research.md Decision 14, Findings 2–6) — the Nx `build` target for all four
was previously a placeholder that did nothing.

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

`terraform apply` alone is **not** enough for a working environment — it provisions
infrastructure, but one thing still needs doing by hand afterward. `quickstart.md` has the
full commands; summary:

1. **Build + upload the static site**: `terraform apply` creates the S3 bucket/CloudFront/DNS but
   never builds or uploads `apps/web`. Build it with `VITE_API_BASE=https://api-dev.landfalls.ai`,
   `VITE_SANDBOX_BASE=https://sandbox-dev.landfalls.ai`, `VITE_POSTHOG_KEY=$(terraform output
   -raw posthog_project_key)`, and `VITE_POSTHOG_HOST=$(terraform output -raw posthog_host)` set
   (all four are Vite build-time env vars — baked into the bundle, not read at runtime; omitting
   any of them silently ships a build that either calls `localhost:3001`/`localhost:4566` or has
   usage analytics disabled — feature 038), then `aws s3 sync` it to `landfall-dev-web` and
   invalidate the CloudFront distribution. The same four variables apply to `apps/marketing`
   wherever it's deployed (prod only — see quickstart.md §4).

### The hosted sandbox (feature 036 — first-run guided demo)

`dev` (and any environment with `var.sandbox_domain` set) runs one more container on the same app
instance: an official `localstack/localstack` image, reverse-proxied by Caddy at
`https://sandbox-dev.landfalls.ai` with a stricter per-IP rate limit (20 req/10s) than the
authenticated API gets — it's deliberately public and unauthenticated (LocalStack Community has no
per-user auth model), so that's the only guardrail. It has no data of its own worth backing up:
`DemoSeedService` plants the 022 cloudfront-5xx CTF flags into it (idempotently) the first time an
org is created, and everything it holds is reproducible by re-running that seed. If the container
is ever recycled (deploy, instance restart), the NEXT new org creation reseeds it automatically —
existing orgs' demo incidents are unaffected (the incident/timeline data lives in Postgres, not
LocalStack). To reseed by hand: `pnpm nx run simulation:ctf` against
`AWS_ENDPOINT_URL=https://sandbox-dev.landfalls.ai`.

### The telemetry read-only role (feature 079 — real-account investigation)

Since feature 079 the sandbox is demo-only: the `landfall` org's own AWS integration points at
the REAL account through `landfall-<env>-telemetry-readonly` (managed `ReadOnlyAccess`, trust
pinned to that env's `app_instance` instance role, one per environment, never shared). Zero
stored keys — the connection is `authMode: 'role'` with no statics, so the instance identity
assumes the role via the SDK default chain and STS yields short-lived credentials (re-assumed at
most once per 60s credential-cache window). The role ships in
`modules/app_instance/iam.tf`; `terraform output telemetry_readonly_role_arn` is what gets
pasted into the org's connection. The full operator procedure (targeted apply → trust
verification → API-only connection swap → rollback) is
`docs/integrations/aws-landfall-org-onboarding.md`. Customer-side onboarding uses the public
`landfalls-ai/landfall-aws-onboarding` module (same role shape + required external id) —
documented at `https://docs.landfalls.ai/integrations/aws`.

Migrating the database and enabling the `vector`/`citext` extensions is **no longer a manual
step** (038): `core-api`'s container entrypoint (`deploy/docker/core-api-entrypoint.sh`) runs
`prisma migrate deploy` against `DATABASE_URL` before the app starts, every time the container
boots. It's a safe no-op when the schema is already current, so a plain
`docker compose up -d --force-recreate core-api` (after a new image push, or after `user_data`'s
first-boot `.env` fetch) both refreshes the running code **and** applies any migrations that
shipped with it — no SSM tunnel required for routine deploys. The old manual tunnel + `prisma
migrate deploy` procedure (still documented in the Operational runbook below) remains available
as a fallback if you need to run a migration without restarting the container, or need to
inspect the database directly.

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

## GitHub Actions → dev (automated redeploy)

`.github/workflows/deploy-aws-dev.yml` — the day-to-day way to ship a code change to `dev` without
running anything by hand. **Git-flow branch model (2026-08-05)**: `dev` is a real branch, and
merging a PR into it deploys exactly that merge commit — no separate step:

```bash
gh pr create --base dev --head my-feature-branch
gh pr merge --merge   # (or however it gets merged — the push to dev is what deploys)
```

(Before 2026-08-05 this was a TAG push — `git tag -f dev main && git push origin dev --force` —
kept here only as history; there is no tag any more.)

Authenticates via **GitHub OIDC**: GitHub mints a short-lived signed token per workflow run, and
AWS trades it for temporary credentials scoped to one narrow IAM role
(`deploy/aws/modules/deploy_role`, instantiated per-environment from `envs/dev/main.tf`) — no AWS
access keys are stored anywhere in this repo's secrets, nothing long-lived to leak or rotate. The
role's trust policy authorizes **only** a push of the exact `refs/heads/dev` ref from this repo —
no other branch, tag, or PR can assume it. (There is no separate ancestry-check job any more; a
branch push already IS the authorization boundary, the same way it is for every other
branch-triggered workflow in this repo.)

This is a **lightweight redeploy** (`docker build`+`push` to ECR, then an SSM rollout —
`deploy/aws/scripts/build-push-image.sh` / `redeploy-compose.sh`, the SAME scripts
`null_resource.build_push_app` / `redeploy_compose` below call), **not** `terraform apply` — the
role cannot create/modify/destroy any AWS resource, only push an image and roll it out. Actual
infrastructure changes (a new resource, an IAM change, a database change) stay a human-run
`terraform apply`, exactly as documented below.

**One-time setup**, after applying the `github_oidc` (`envs/shared`) and `deploy_role`
(`envs/dev`) modules:

```bash
gh variable set AWS_DEV_DEPLOY_ROLE_ARN --body "$(terraform -chdir=deploy/aws/envs/dev output -raw deploy_role_arn)"
gh variable set AWS_REGION --body "us-east-1"
gh variable set DEV_INSTANCE_ID --body "$(terraform -chdir=deploy/aws/envs/dev output -raw instance_id)"
gh variable set DEV_CLOUDFRONT_DISTRIBUTION_ID --body "$(terraform -chdir=deploy/aws/envs/dev output -raw cloudfront_distribution_id)"
gh variable set VITE_API_BASE --body "https://api-dev.landfalls.ai"
gh variable set VITE_SANDBOX_BASE --body "https://sandbox-dev.landfalls.ai"
gh variable set VITE_POSTHOG_KEY --body "$(terraform -chdir=deploy/aws/envs/dev output -raw posthog_project_key)"
gh variable set VITE_POSTHOG_HOST --body "$(terraform -chdir=deploy/aws/envs/dev output -raw posthog_host)"
# Public docs site (apps/docs) — same static_site module pattern as web, above.
gh variable set DEV_DOCS_CLOUDFRONT_DISTRIBUTION_ID --body "$(terraform -chdir=deploy/aws/envs/dev output -raw docs_cloudfront_distribution_id)"
gh variable set VITE_DOCS_BASE --body "https://docs-dev.landfalls.ai"
```

None of these are secret (a role ARN, an instance id, a distribution id, and four Vite build-time
values baked into the public JS bundle regardless) — all set as GitHub Actions repo **variables**,
never a secret.

**Scope note:** `dev` only, for now. `prod` isn't applied yet (see "4. Prod" above); extending this
there is a follow-up — instantiate `modules/deploy_role` again from `envs/prod/main.tf` with its
own `environment`/`deploy_ref` (e.g. a `prod` tag), which gets its own IAM role with its own,
separately-scoped trust condition and permissions.

---

## Operational runbook

Common day-to-day operations against a live environment. All of these go through **AWS Systems
Manager Session Manager** — there is no SSH access to either instance at all (research.md
Decision 9). One-time local prerequisite: `brew install --cask session-manager-plugin` (the pkg
installer it downloads needs `sudo`; if Homebrew's own install step can't prompt you for a
password in your terminal, run `sudo installer -pkg <path-brew-printed> -target /` yourself — find
the cached path with `brew --cache --cask session-manager-plugin` if brew already purged it after
a failed attempt).

**Run a command on an instance** (no shell session needed):
```bash
aws ssm send-command --instance-ids <instance-id> --document-name AWS-RunShellScript \
  --parameters 'commands=["<command>"]'
# poll for the result:
aws ssm get-command-invocation --command-id <command-id> --instance-id <instance-id> \
  --query '{Status:Status,Output:StandardOutputContent}'
```

**Check container status / logs**:
```bash
# via send-command, e.g.:
'commands=["cd /opt/landfall && docker compose ps"]'
```

**Read logs from CloudWatch, not `docker logs`.** Every container (except the feature-036
`localstack` sandbox) ships its stdout/stderr to CloudWatch Logs via Docker's built-in `awslogs`
driver (feature 039 — applied and verified end-to-end on live `dev`); see "Logs" below for the
no-SSM-needed query path, which is the **intended day-to-day workflow** for anything beyond a
one-off spot check.

```bash
# ok for a quick spot check during a live SSM session — see the caveat below:
'commands=["docker logs landfall-core-api-1 --tail 50"]'
```

Treat `docker logs` as a convenience, not a source of truth, for two reasons: (1) it only shows
the container's *current* local buffer — a restarted or replaced container (instance refresh,
`docker compose up -d`, an OOM kill) shows nothing, with no way to recover what scrolled off; (2)
whether Docker's dual-logging cache reliably keeps a local buffer alongside the `awslogs` driver
over time has not been independently re-confirmed against the live instance since 039 shipped —
CloudWatch is where the `awslogs` driver's delivery is guaranteed, so it is the only path that is
both durable and confirmed. Use CloudWatch for anything that matters: an incident, a support
question, or any query spanning more than "is it up right now".

### Cutover: dev to managed RDS + ElastiCache (2026-08-21)

**Written but NOT YET APPLIED.** This is the one-time migration `module.database`/`module.cache`
in `envs/dev/main.tf` require — flipping `use_managed_db`/`use_managed_cache` alone only
provisions two EMPTY managed resources; the existing containers' real rows have to be moved
across in the right order, or the cutover step silently starts core-api against a blank
database. Follow this in order; every step is either read-only, additive, or reversible until
the explicit cutover step says otherwise.

Redis/Valkey needs no data-migration step — it holds only rate-limiter counters and ephemeral
session cache, nothing worth preserving across the swap (same reasoning `modules/cache`'s header
comment gives for skipping HA/encryption). Everything below is about Postgres.

1. **Check for drift first** — `git fetch && git log --oneline HEAD..origin/dev`. If local is
   behind, `app_source_revision` will look stale and an untargeted apply below would trigger a
   full local Docker build/push for an unrelated reason (see this file's own AWS-apply warning /
   `CLAUDE.md`). If behind, either update the checkout or keep every apply below `-target`ed.

2. **Provision the new, empty resources — nothing live is touched yet:**
   ```bash
   cd deploy/aws/envs/dev
   terraform plan -target=module.database -target=module.cache   # confirm ONLY these two
   terraform apply -target=module.database -target=module.cache
   ```
   `-target` matters here beyond drift-safety: `module.database`/`module.cache` have no
   dependents in the graph yet at this step (nothing else references their outputs until step 5's
   apply), so this creates the RDS instance and ElastiCache replication group and stops — the
   running containers, `module.secrets`, and the compose file are all untouched. Note
   `module.database.instance_id` from the output; it's needed to fetch the master password below.

3. **Stand up the new database's schema, without touching the live app.** Run this from the app
   instance over SSM (it has network access to the new RDS's security group; your own machine
   does not, by design — `modules/network`'s database SG only admits the app instance):
   ```bash
   # fetch the master password terraform generated (random_password.postgres) and the RDS
   # endpoint (module.database.endpoint) from `terraform show`/`terraform output` locally first,
   # then, via send-command on the app instance:
   'commands=[
     "docker run --rm postgres:16 sh -c \"PGPASSWORD=<master-password> psql -h <rds-endpoint-host> -p 5432 -U landfall -d landfall -c \\\"select 1\\\"\""
   ]'
   ```
   Confirms connectivity before anything schema-shaped happens. Then apply migrations against
   the FRESH database manually (not via the entrypoint, which only runs at container boot) —
   easiest is a one-off `core-api` image invocation via send-command with
   `MIGRATION_DATABASE_URL` overridden to point at the new RDS host instead of `postgres:5432`.
   This creates the schema AND the `landfall_app` role (migration 0006) on the new instance,
   exactly as the entrypoint would on first boot — verify with `\dt` / `\du` over the same tunnel
   as "Tunnel to the database" above.

4. **Dump the OLD container's data and restore it into the NEW, now-schema'd RDS** — from the app
   instance (same box, so no transfer needed), via send-command:
   ```bash
   'commands=[
     "docker exec landfall-postgres-1 pg_dump -U landfall -Fc -d landfall --data-only > /tmp/landfall-data.dump",
     "docker run --rm --network host -v /tmp:/tmp postgres:16 sh -c \"PGPASSWORD=<master-password> pg_restore -h <rds-endpoint-host> -U landfall -d landfall --data-only --disable-triggers /tmp/landfall-data.dump\""
   ]'
   ```
   `--data-only` on both ends (dump AND restore) — the schema/roles already exist from step 3, so
   this only copies rows. Restoring **as the `landfall` master user, not `landfall_app`**, is
   load-bearing: `landfall` is a superuser and Postgres exempts superusers from RLS
   unconditionally (see the "Two roles, deliberately" comment in `envs/dev/main.tf`), so the
   restore isn't blocked by every table's own `tenant_isolation` policy the way a `landfall_app`
   connection would be. `--disable-triggers` avoids FK-order restore failures without needing to
   compute a dependency order by hand.

5. **Spot-check row counts before cutting over** — over the "Tunnel to the database" path against
   BOTH the old container and the new RDS, compare `select count(*) from organizations`,
   `incidents`, `users` (or whatever tables matter most) on each. They should match exactly.

6. **The actual cutover — this is the step that redirects live traffic:**
   ```bash
   terraform plan    # confirm this now shows module.secrets + the app instance's redeploy
                      # provisioner, and does NOT show null_resource.build_push_app (step 1)
   terraform apply
   ```
   This updates `DATABASE_URL`/`MIGRATION_DATABASE_URL`/`REDIS_URL` in SSM and runs
   `null_resource.redeploy_compose`, which re-renders `docker-compose.yml` (now omitting the
   `postgres`/`redis` service blocks entirely — see `docker-compose.yml.tftpl`'s
   `use_managed_cache`/`containerized_db` conditionals) and restarts the stack **in place** — this
   is confirmed to NOT replace the EC2 instance (neither flag feeds `user_data_replace_on_change`,
   see the comment on `module.app_instance` in `main.tf`). Expect a brief core-api restart while
   containers cycle onto the new upstreams.

7. **Verify live**, in this order: `docker compose ps` (via send-command) shows no `postgres`/
   `redis` containers at all; CloudWatch `core-api` logs show clean startup, no connection
   errors; the app itself — sign in, open an existing incident, confirm data from BEFORE the
   migration is visible (proves the restore actually landed, not just that a fresh empty schema
   boots cleanly).

**Rollback, if step 6 or 7 surfaces a problem:** the OLD `postgres-data`/`valkey-data` docker
named volumes are never touched or deleted by any step above — flipping `use_managed_db`/
`use_managed_cache` back to `false` and re-applying restores the exact pre-migration containers
against their still-intact local volumes. Nothing is destructive until you deliberately prune
those volumes (not part of this runbook — do that only once the new setup has run stable for a
while).

### Adding a new platform secret to an already-running environment (issue #943's pattern, worked example)

Follow this whenever a feature needs a new SSM-backed value read by `render-env.sh.tftpl` (a new
`variable` in `envs/{dev,prod}/variables.tf`, added to `module.secrets`'s `secrets = {...}` map in
`main.tf`) — the GitHub App platform credential (feature 20260818, research D2) is the worked
example this section documents.

1. **Add the Terraform variable + wire it into `module.secrets`**, same shape every other secret in
   that file uses. Update `terraform.tfvars.example` (commit it) and your own `terraform.tfvars`
   (gitignored, never commit it).
2. **`git fetch && git log --oneline HEAD..origin/dev`** first — if you're behind, `app_source_revision`
   will look stale and an untargeted apply will trigger a local image build/push regardless of what
   you actually changed (the top-level CLAUDE.md warning, restated here because this runbook is
   where you'll actually be running the command).
3. **Plan `module.secrets` in isolation FIRST**: `terraform plan -target='module.secrets'`. It
   should show only new/changed `aws_ssm_parameter.this[...]` resources — `0 to destroy`. If it
   shows anything touching `module.app_instance`, stop and read point 5 below before going further.
4. **Apply that same targeted scope**: `terraform apply -target='module.secrets'`. This only writes
   SSM parameters — no compute impact, always safe on its own.
5. **Roll the new value out to the ALREADY-RUNNING instance.** The normal path is
   `terraform apply -target='module.app_instance.null_resource.redeploy_compose'` (CLAUDE.md's own
   documented pattern: re-renders `.env` from SSM and restarts the compose stack via SSM Run
   Command — no local Docker, no image build/push). **But check the plan first**
   (`terraform plan -target=...` on that same target) — `redeploy_compose` `depends_on`
   `aws_instance.app`, so if the instance ITSELF has a pending, unrelated diff (see the ⚠️ below),
   targeting `redeploy_compose` drags the instance into the plan too, and applying it would replace
   the instance — for `dev`'s containerized Postgres (no separate EBS volume) that means destroying
   the database. If the plan shows `aws_instance.app must be replaced`, **do not apply it**. Instead:
   - Base64-encode `render-env.sh.tftpl`, rendered with this environment's real
     `environment`/`aws_region`/`bedrock_model_id`/`artifacts_bucket` values (read them off the
     instance's OWN currently-rendered `user_data` in the plan diff you just produced in step 3/5 if
     you're unsure — it's right there in the JSON, unredacted for anything non-secret).
   - Send it directly via `aws ssm send-command --document-name AWS-RunShellScript` using the SAME
     command sequence `deploy/aws/modules/app_instance/main.tf`'s `local.redeploy_commands` builds
     (render `.env` → re-fetch `docker-compose.yml`/`Caddyfile` from the `/landfall-compose/*`
     namespace → ECR login → `docker compose pull` → the containerized-Postgres bootstrap line, if
     `containerized_db = true` → `docker compose up -d --remove-orphans` → `openfga migrate` →
     `docker image prune -af`). This is exactly what `deploy/aws/scripts/redeploy-compose.sh` does;
     you're just invoking the same AWS CLI calls it would, directly, bypassing the one Terraform
     resource whose dependency graph is currently unsafe to touch.
   - Poll `aws ssm get-command-invocation` until `Status` is `Success`, then confirm from the
     `StandardErrorContent` (`docker compose`'s own progress output lands there) that only the
     STATELESS services (`core-api`, `sandbox-worker`, `openfga`) show `Recreate`/`Recreated` —
     `postgres` and `caddy` should stay `Running` throughout, never recreated.
   - Terraform's own state for `module.secrets` is already correct (step 4 used real `terraform
     apply`). Nothing about the manual SSM Run Command step needs "importing" into state — it isn't
     a Terraform-managed resource. `redeploy_compose`'s own trigger hash will simply be stale until
     `aws_instance.app`'s pending diff is separately resolved; that's expected, not drift to chase.

⚠️ **Known issue, live on `dev` as of 2026-08-18, found via this exact runbook**: `terraform plan`
against `dev` shows `module.app_instance.aws_instance.app must be replaced`, from a genuine
`user_data.sh.tftpl` content change (2026-08-18's `BEDROCK_MODEL_ID` removal, T037 — a real, already-
merged, correctly-motivated fix) that was never rolled out via an actual instance replacement. Two
`Warning: Failed to decode resource from state` messages accompany it (`aws_instance.app`'s
`cpu_core_count`, `aws_eip.app`'s `vpc`) — an AWS provider schema drift against whatever version last
successfully applied this state, likely compounding the diff. **Do not `terraform apply` this
without a target on `dev` until this is investigated and deliberately resolved** — an untargeted
apply, or any apply that pulls `aws_instance.app` into scope, would destroy dev's containerized
Postgres (no separate EBS volume backs it). This is exactly the class of failure
`render-env.sh.tftpl`'s own header comment and `user_data.sh.tftpl`'s BEDROCK_MODEL_ID fix both
exist to prevent — the prevention held (nothing has actually replaced the instance), but the
underlying diff itself is still open and needs a deliberate, planned instance replacement (or a
provider-state reconciliation) to close out, not an accidental one via an unrelated `-target`.

### Logs (feature 039)

Every non-`localstack` container ships stdout/stderr to CloudWatch Logs via Docker's built-in
`awslogs` driver — no agent, no sidecar, no SSH/SSM needed to read them day-to-day. Full detail
(naming, retention, IAM, cost) is in `specs/039-budget-observability-logs/`; this is the
day-to-day summary.

**Where logs live**: `/landfall/{dev|prod}/{service}`, e.g. `/landfall/dev/core-api` —
see `specs/039-budget-observability-logs/contracts/log-groups.md` for the full naming
contract and the guaranteed-queryable field set (`level`, `message`, `context`, `timestamp`,
`traceId`, `spanId` are individually filterable for anything using `libs/observability`'s
`StructuredLogger` — today `core-api`/`sandbox-worker`; other containers are
full-text searchable via `@message` only).

**Querying**: CloudWatch console → Logs Insights → select the `/landfall/{env}/` groups → paste
one of the canned queries from `contracts/log-groups.md` §4 (errors across services, one trace
across services, a single service's timeline, error rate by service, full-text search). Or from
the CLI, `aws logs start-query` / `aws logs get-query-results` — see quickstart.md for a worked
example.

**Getting read access**: Terraform creates a read-only `landfall-logs-reader` IAM policy
(`envs/shared` output `logs_reader_policy_arn`) but attaches it to nothing — there is no human
IAM principal in this account's Terraform state to attach it to. Grant it deliberately:
```bash
aws iam attach-user-policy --user-name <engineer> \
  --policy-arn "$(cd deploy/aws/envs/shared && terraform output -raw logs_reader_policy_arn)"
```
Read-only: no `Put*`, `Delete*`, or `PutRetentionPolicy` — a reader can't extend retention and
create storage cost.

### Shipping those logs to Datadog (optional, default OFF)

`modules/datadog_logs` puts Datadog's own Forwarder Lambda in front of the feature-039 log groups,
so the same lines are queryable in Datadog and the `datadog` source in `libs/signals/` reads this
environment's real telemetry instead of a mock. CloudWatch is unchanged — same groups, same
retention, same daily ingest alarm; Datadog becomes an additional reader, not a new system of
record.

**It is off unless you turn it on.** `enable_datadog` defaults to `false`, so
applying the commit that added it creates nothing.

**Before enabling, cost it.** Enabling means the environment's log volume is ingested *and*
indexed by a metered third party on top of what CloudWatch already charges. Feature 039 sized dev
at ~2.8 GB/month; check that against the Datadog plan and the deployment's budget cap first. The
`filter_pattern` variable is the one knob that narrows volume without touching retention.

**To enable** (in `envs/dev/terraform.tfvars`):
```hcl
enable_datadog = true
datadog_api_key               = "<Datadog → Organization Settings → API Keys>"
datadog_site                  = "datadoghq.com"   # fixed at Datadog signup, cannot change later
```
Then a targeted apply — this touches no application image, so do **not** run a bare `apply` (see
the warning at the top of this file about `app_source_revision` drift triggering a local Docker
build):
```bash
cd deploy/aws/envs/dev
terraform plan  -target=aws_ssm_parameter.datadog_api_key -target=module.datadog_logs
terraform apply -target=aws_ssm_parameter.datadog_api_key -target=module.datadog_logs
```

**The API key is passed by reference, never by value.** It is written to
`/landfall/infra/dev/DATADOG_API_KEY` and the Forwarder's own Lambda role reads it at runtime.
That path is deliberately outside `/landfall/dev/*`: `render-env.sh` turns every parameter under
that prefix into a line of core-api's `.env`, and a process-wide Datadog credential in the app
container is exactly what feature 046 removed (it is how organization A ends up reading
organization B's telemetry). Landfall's own Datadog *connection* is per-organization data in
`integration_configs` like any customer's — configure it in the app under
Settings → Integrations, not here.

**Verifying delivery**:
```bash
terraform output datadog_subscribed_log_groups    # should equal module.logging's group list
aws logs tail "/aws/lambda/$(terraform output -raw datadog_forwarder_function_name)" --follow
```
A Forwarder that authenticates but delivers nothing is almost always a missing
`aws_lambda_permission` — the subscription filter exists and CloudWatch Logs is silently denied at
invoke time. The module creates one permission per log group precisely so this shows up in the
plan rather than at 3am.

**To disable**: set the flag back to `false` and apply. The Forwarder, every subscription filter,
and the SSM parameter are removed, and the account returns to its prior state.

**Deliberately not included**: the Datadog AWS *metrics/resource* integration (the
`DatadogIntegrationRole` + `datadog_integration_aws_account`). It needs the `datadog` Terraform
provider and an application key in Terraform state, attaches the account-wide `SecurityAudit`
policy, and bills per polled resource across every region. None of it is required to ship logs.
Datadog's console generates that config on demand under Integrations → AWS → "Terraform"; add it
as its own module, costed separately, if metrics are ever wanted.

**The volume alarm**: one `aws_cloudwatch_metric_alarm` per environment (dev 34 MB/day, prod
100 MB/day) on `AWS/Logs` `IncomingBytes`, publishing to 035's **existing**
`landfall-budget-alerts` SNS topic — no new subscription to confirm. **It is notification-only**:
nothing throttles, samples, or disables collection when it fires (FR-005) — an incident's own
error surge is exactly when logs matter most. If it fires: (a) find the noisy source with the
contract's Q4 query and fix the over-logging code; (b) shorten that group's retention; (c) accept
the overage, which is $0.50/GB — even a sustained 1 GB/month overrun is $0.50/month; (d) if volume
is structurally high, the Fluent Bit "Tier B" path in research.md Decision 1 exists for exactly
this. The twice-daily cost-report email (see "Cost" below) also carries a "Log volume
(month-to-date)" trend line — check that to see volume creeping up *before* the alarm fires.

**Cost caution — Logs Insights queries are NOT in the always-free tier.** Ingest and storage are
$0 at expected volume (see "Cost" below), but Logs Insights bills **$0.005 per GB scanned**. At
this feature's retained volume a query over an entire environment's history costs well under a
cent, but this is a **usage-driven** charge: never poll Logs Insights from a script over wide time
ranges — use `FilterLogEvents`/`GetLogEvents` for anything automated, and narrow the console's
time range for interactive use. Full arithmetic in research.md's "Estimated cost" section.

**Tunnel to the database** (both dev and prod: RDS, in a private subnet, as of dev's 2026-08-21
cutover — see "Cutover" runbook below for the environment that is still mid-migration):
```bash
aws ssm start-session --target <instance-id> \
  --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters '{"host":["<rds-endpoint, from module.database.endpoint>"],"portNumber":["5432"],"localPortNumber":["15432"]}'
# then, in another terminal, point any Postgres client at postgresql://...@127.0.0.1:15432/...
```
(Pre-2026-08-21 dev, or any future environment still on `use_managed_db = false`: find the
containerized Postgres's docker-network IP first — `'commands=["docker inspect
landfall-postgres-1 --format \"{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}\""]'`
via `send-command` — and use that IP as `host` instead of the RDS endpoint above.)

**Refresh secrets/env vars after changing an SSM parameter** (e.g. after `terraform apply` adds
or changes a value in `generated_values`/`secrets` — `user_data` only fetches these once, at first
boot):
```bash
'commands=[
  "cd /opt/landfall",
  "aws ssm get-parameters-by-path --path /landfall/{env} --with-decryption --recursive --query \"Parameters[*].{Name:Name,Value:Value}\" --output text | awk -F\"\\t\" -v prefix=\"/landfall/{env}/\" \"{name=\\$1; sub(prefix,\\\"\\\",name); print name\\\"=\\\"\\$2}\" > .env",
  "docker compose up -d --force-recreate <service...>"
]'
```
Use `--force-recreate` (or plain `up -d`, which recreates whatever changed) — `docker compose
restart` restarts the existing container process in place without re-reading `env_file`, so it
silently keeps stale values.

**Redeploy a new image build** (code change to `core-api`/`sandbox-worker`) — for `dev`, prefer the
"GitHub Actions → dev" section above (merge a PR into the `dev` branch); this manual path is the
one it and `terraform apply` both still use underneath, and remains the only
option for `prod` until that environment gets its own `deploy_role`:
`terraform apply` re-runs the affected `null_resource.build_push_app` (triggered by a
`filesha256()` hash of the app's Dockerfile — extend this trigger if you need it to also watch
source changes, not just Dockerfile changes) and pushes a new `:latest` tag to ECR, but the
running instance won't pull it automatically — follow with the same
`docker compose up -d --force-recreate <service>` (via SSM) to actually roll it out, which also
re-pulls the image since compose sees the service's config didn't change but you can force a pull
first with `docker compose pull <service>`. For `core-api` specifically, this single command is
now the *entire* redeploy — its entrypoint applies any pending migration before the app starts
(038), so there's no separate migration step to remember.

**Manually apply/inspect migrations** (rarely needed — `core-api`'s entrypoint already does this
on every boot): tunnel to the database as in "Tunnel to the database" above, then from
`libs/persistence`, `DATABASE_URL=postgresql://...@127.0.0.1:15432/landfall pnpm exec prisma
migrate deploy --schema prisma/schema.prisma` (or `prisma migrate status` to see what's pending
without applying anything).

---

## The hosted manager connector (feature 042)

A public MCP endpoint that lets a manager point Claude mobile / Claude desktop / ChatGPT mobile at
one incident and get a read-only brief. Full spec: `specs/042-manager-incident-companion/`; the
connect-and-verify runbook is that feature's `quickstart.md`.

**It ships OFF, and that is also the emergency stop.** `MCP_GATEWAY_ENABLED` defaults to `false`,
and when it is false `McpGatewayModule.register()` mounts **no controller at all** — the OAuth
endpoints, the discovery documents and the transport route do not exist (404, not 403).

> Feature 030 built this same surface, merged it, and left the flag false in every environment.
> A never-enabled internet-facing endpoint is indistinguishable from an unbuilt one, which is why
> 042 treats enabling it as a first-class deliverable rather than a deployment footnote.

### Enable

```bash
# 1. A signing key of the connector's OWN. MUST differ from AUTH_SESSION_SECRET —
#    core-api REFUSES TO BOOT when the gateway is enabled and the two match.
terraform apply -var "mcp_token_secret=$(openssl rand -hex 32)"     # in deploy/aws/envs/dev

# 2. Apply the migration (0021_mcp_oauth) — see the migration section above.

# 3. Confirm PUBLIC_BASE_URL is the API's real public URL. Every metadata
#    document and every credential's `resource` claim is built from it; if it is
#    wrong, clients discover endpoints that do not answer.
aws ssm get-parameter --name /landfall/dev/PUBLIC_BASE_URL --query Parameter.Value --output text

# 4. Flip MCP_GATEWAY_ENABLED to "true" in envs/dev/main.tf, apply, redeploy core-api.

# 5. CONFIRM BY OBSERVATION, not by configuration:
curl -s https://api-dev.landfalls.ai/.well-known/oauth-authorization-server | jq -r .issuer
#    → https://api-dev.landfalls.ai   (a Keycloak URL here means the old path is live)
curl -si https://api-dev.landfalls.ai/o/<slug>/mcp | head -3
#    → 401 + WWW-Authenticate       (404 means it is still disabled)
```

### Disable — the one-action kill switch

```bash
# Set MCP_GATEWAY_ENABLED = "false" in envs/dev/main.tf, apply, redeploy.
curl -si https://api-dev.landfalls.ai/o/<slug>/mcp | head -3     # → 404, the surface is gone
```

### Rotate `MCP_TOKEN_SECRET`

Rotation invalidates every outstanding connector access token immediately; refresh tokens survive,
so connected assistants recover on their next refresh (within 30 minutes) without anyone
reconnecting. Apply with a new value and redeploy — there is no dual-key window and none is needed,
because the blast radius is one short-lived token per connection.

### Revoke one connection

A manager does it themselves: **Settings → Connected assistants → Revoke**. It takes effect on that
connection's very next request, because the grant is re-read from the database on every request.
Operator-side, the same thing is `UPDATE mcp_grants SET revoked_at = now() WHERE id = '<grant>'`.

### Read the audit trail

Every connection, consent decision, revocation and capability invocation is audited. No token
material is ever recorded.

```sql
SELECT occurred_at, action, target_type, target_id, outcome, metadata
FROM audit_log_entries
WHERE action LIKE 'mcp.%'
ORDER BY occurred_at DESC
LIMIT 50;
```

`mcp.session.established` — a connection served a request. `mcp.tool.call` — one capability
invocation, with the human-readable incident reference (never a raw id). `mcp.grant.revoked` — a
manager cut a connection.

### Rate limiting

Three independent layers, outermost first: Caddy's `mcp_connector` zone (20 req/10 s per IP, tighter
than the 60/10 s API zone), the per-identity `McpThrottlerGuard` on the transport route keyed on the
token subject (`MCP_GATEWAY_RATE_LIMIT`, default 60/min), and the MCP SDK's own per-endpoint limiters
on authorize/token/register/revoke.

---

## Self-monitoring (feature 040) — Landfall's own alarms become Landfall incidents

CloudWatch alarms on Landfall's own infrastructure are delivered by SNS to a public endpoint
(`POST /triggers/aws-sns`) and become real incidents inside Landfall. Full spec:
`specs/040-self-monitoring-alerts/`; the security contract is `contracts/sns-ingest.md` and is
authoritative.

**Status: shipped OFF.** `SELFMON_ENABLED=false` in both `envs/dev` and `envs/prod`, and
`enable_self_monitoring = false` in `envs/shared`. Nothing is exposed until someone turns it on.

**`envs/prod` is WRITTEN BUT UNVERIFIED.** `envs/prod` has never been applied at all (see "Status"
at the top of this file), so feature 040's prod configuration — the `SELFMON_*` SSM values, the
`landfall-prod-log-ingest-daily` allow-list entry, and the scoped `DescribeAlarmHistory` grant —
has been `terraform validate`d and nothing more. On top of that, feature 039's own research flagged
prod's `daily_ingest_alarm_bytes` as sitting at ~77% of its volume estimate and needing
re-measurement, so the prod entry must not be enabled until that threshold is re-tuned against a
real prod baseline.

### Enablement order — follow it exactly

Two of these orderings are load-bearing, not stylistic.

| # | Step | Why the order matters |
|---|---|---|
| 1 | Deploy the code with `SELFMON_ENABLED=false` | The module registers no controller, so the route **does not exist** (404). |
| 2 | `terraform apply envs/shared` (`signature_version = 2`, the feedback role, the gap topic + alarm) | ⚠️ **Must precede step 6.** SNS's first delivery to a new HTTPS subscriber is the `SubscriptionConfirmation`; the endpoint rejects `SignatureVersion 1`, so a subscription created while the topic is still on v1 **silently never confirms**. |
| 3 | **Resolve the OTel exporter noise loop** on live `dev` core-api, re-measure log ingest over 24 clean hours, and re-tune `daily_ingest_alarm_bytes` | ⚠️ **Must precede step 4.** Dev's core-api currently emits an OpenTelemetry exporter failure with a full stack trace roughly every 30s — about **5 MB/day against a 34 MB/day alarm threshold**, ~15% of the budget consumed by one broken exporter before the app does anything. Enable first and the feature's very first output is a junk incident: "log ingest is high", caused by "we are logging that we cannot export traces". |
| 4 | Set `SELFMON_ENABLED=true`, `SELFMON_SNS_TOPIC_ARN`, `SELFMON_ORG_SLUG` in SSM; redeploy `core-api` | Endpoint live, still no subscription pointed at it. |
| 5 | **Run the full rejection battery** (`specs/040-self-monitoring-alerts/quickstart.md` §4) against the live endpoint | Prove the trust boundary *before* pointing a real topic at it. Confirm all seven cases are rejected, **zero incidents created**, and that the 401 bodies are byte-identical. |
| 6 | `terraform apply -var enable_self_monitoring=true -var selfmon_endpoint_url=https://api-dev.landfalls.ai/triggers/aws-sns` | Creates the HTTPS subscription; the app performs the handshake on first delivery. |
| 7 | `aws cloudwatch set-alarm-state --alarm-name landfall-dev-log-ingest-daily --state-value ALARM …` | Confirm exactly one incident appears, carrying the alarm name, metric, threshold and reason. |

### The emergency stop

**`SELFMON_ENABLED=false` in SSM + redeploy `core-api`.** The route disappears. That is the stop —
**not** editing `apps/core-api/src/selfmon/alarm-allowlist.ts` under pressure. Diagnose afterwards:
is the *alarm* wrong (threshold badly tuned → fix Terraform) or the *entry* wrong (the alarm is
inherently noisy → remove it per `contracts/alarm-allowlist.md` §6)?

### ⚠️ Never remove the email subscription

`aws_sns_topic_subscription.budget_alerts_email` (and `selfmon_gap_alerts_email`) carry
`lifecycle { prevent_destroy = true }` deliberately (FR-010). They are the **only** alerting
channel that does not depend on Landfall being alive — which is precisely the situation
self-monitoring cannot cover itself. Do not remove them "because the app handles alerts now": the
whole point is that when the app does not, these still do.

Likewise, **never add an HTTPS subscriber to `landfall-selfmon-gap-alerts`.** Its lack of one is
what makes the delivery-failure loop structurally impossible.

### Runbook

**A self-monitoring incident appeared.** Open it. The timeline carries the alarm name, metric,
threshold, environment and the verbatim `NewStateReason` — you should not need the AWS console.
Treat it as a real incident, because it is one. **Resolve it explicitly when done**: nothing
auto-closes (FR-004), and the episode does not end until you do, so a later occurrence keeps
appending to the same room rather than opening a new one.

**It is producing junk.** Emergency stop above, then diagnose, then re-enable.

**The endpoint is being probed.** `GET /o/<slug>/audit`, filter `selfmon.rejected*`. Aggregated
entries carry `{count, firstAt, lastAt}` per IP+reason. Steady probing on a fixed path is expected
internet background noise and needs no action — the pipeline rejects it on string comparisons for
free. Escalate only on `selfmon.rejected.signature` entries, which mean someone is attempting
actual forgery.

**`GET .../coverage` says `sweepStale: true`.** Coverage is **unknown**, not healthy. Either
core-api restarted in the last 30 minutes (benign — `lastSweepAt` is in-memory by design, so a
fresh replica reports "unverified since restart" rather than inheriting a stale green tick), or the
sweep is failing. Check core-api logs for `SelfMonReconcileService` and confirm the instance role
still carries `cloudwatch:DescribeAlarmHistory`.

**Adding an alarm.** `contracts/alarm-allowlist.md` §6 — six steps, ending in "revisit against
SC-006, and remove it if the operator did not want to know."

### 📅 SC-006 review — one month after enablement

Walk `contracts/alarm-allowlist.md` §6 step 6 for every entry in `SELF_MONITORING_ALARMS` and ask
the operator, per alarm: **did you actually want to know about that?** Remove any entry where the
honest answer is no. Removal is as legitimate as addition, and a monitoring feature that survives
its first month unexamined is how cry-wolf starts.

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

**Closed (feature 039's `apps/billing` logging gap):** `apps/billing` never adopted
`libs/observability`'s shared `createLogger('billing')`, so its lines shipped to CloudWatch as
plain Nest-default text with none of `level`/`context`/`traceId` as discrete fields. The app has
since been **deleted** — it was an empty `@Module({})` scaffold whose only real content lived in
core-api's `BillingModule` all along — so the gap is closed by removal rather than by adopting the
logger. `apps/gateway` was removed at the same time and for the same reason.

Both log groups (`/landfall/{env}/billing`, `/landfall/{env}/gateway`) are dropped from the
`logging` module's `services` list. Terraform will plan to **destroy** them on the next apply;
existing log data is deleted with the group, so export anything worth keeping first. The same
applies to their ECR repositories — see `modules/app_instance/images.tf`.

The underlying packaging problem that made billing's logger hard to adopt (the
`@landfall/observability` barrel pulling in Terminus → Prisma) is unresolved and still applies to
any future lightweight service — tracked in issue #168.

**Known gap (feature 039):** metrics collection remains explicitly out of scope (FR-010) — this
feature is logs only. `specs/039-budget-observability-logs/research.md` Decision 9 records what a
future metrics spec must decide (the $0.30/custom-metric/month cost cliff, whether to adopt the
constitution's own named Prometheus/Grafana stack vs. CloudWatch metric filters vs. the
already-initialized-but-nowhere-exported OpenTelemetry SDK, and whether single-instance topology
can even host it). `traceId`/`spanId` are already correlated on every structured log line, so
whichever metrics/tracing backend comes next inherits a working join key rather than needing to
retrofit one.

**Known gap (feature 039):** `envs/prod`'s log collection (the `logging` module instantiation in
`envs/prod/main.tf`) ships **written but unverified** — `prod` has never been `terraform apply`'d
(see "Status" above), so none of feature 039's verification tasks have run against it. When `prod`
is first deployed, repeat `specs/039-budget-observability-logs/tasks.md` T018–T024 and T029–T031
against it, exactly as this note's sibling gaps above already apply to the rest of `envs/prod`.

---

## Cost

See `specs/035-secured-aws-infra/research.md`'s "Estimated cost" section for the full
breakdown. Summary: **~$9/mo (dev) + ~$27/mo (prod) ≈ $36/mo fixed**, plus usage-based
Bedrock token cost — roughly a 5+ month runway on the $200 credit even at full
on-demand pricing. These are estimates pending confirmation in Cost Explorer once both
environments have actually run for a few days; treat them as directional.

**Updated 2026-08-21 (dev's RDS + ElastiCache cutover):** dev's fixed cost rises from
~$9/mo to roughly **~$35/mo** once applied — the EC2 instance itself is unchanged
(~$9/mo, it still runs core-api/sandbox-worker/nats/openfga/caddy), plus `db.t4g.micro`
RDS (~$12/mo on-demand + ~$2.30/mo for 20 GB gp3 storage, single-AZ — the same line item
prod already carries) plus `cache.t4g.micro` ElastiCache single-node (~$12/mo). This is
additive cost, not a swap-in-place, because it now pays for two managed services that
used to be free containers on the same box. Directional, pending Cost Explorer
confirmation once this has actually run for a few days — see the "Cutover" runbook
below for the applied-vs-written distinction (this Terraform is written, not yet
applied).

**Centralized log collection (feature 039) adds < $0.01/month recurring.** Ingest (~2.8 GB/month
combined, estimated) and storage (~0.90 GB, estimated) both sit comfortably inside CloudWatch
Logs' always-free 5 GB + 5 GB allowances — **$0** at expected volume, with ~45% ingest headroom
and ~82% storage headroom even before accounting for compression. The two daily volume alarms are
$0 (2 of the always-free 10; `AWS/Logs` is an AWS-provided metric, not billable custom metrics).
The only genuinely new recurring charge is the cost-report Lambda's `GetMetricData` call
(~**$0.007/month**, ~60 invocations × ~12 metrics/month) — disclosed rather than rounded away.
Overage beyond the free tier bills at $0.50/GB rather than dropping data, so the worst case is a
small bill, never lost diagnostics (research.md Decision 8 quantifies a 10× single-day prod surge
at ~$0.30). Full arithmetic: `specs/039-budget-observability-logs/research.md` → "Estimated cost".

## Security posture

No SSH anywhere — admin shell access is via `aws ssm start-session --target
<instance-id>` (Session Manager), not a key pair or an open port 22. Root EBS volumes
and the prod RDS instance are encrypted at rest (default AWS-managed KMS key, no extra
cost). Secrets live in SSM Parameter Store `SecureString` under `/landfall/{env}/*`,
never in Terraform source or committed `.tfvars` (only `*.tfvars.example` is
committed — `deploy/aws/**/terraform.tfvars` is gitignored). One CloudTrail trail
covers both environments' management-event API history.

### Feature 043 — per-tenant OIDC federation

Two parameters, both under `/landfall/{env}/`:

| Parameter | Type | dev | prod | Notes |
|---|---|---|---|---|
| `TENANT_IDP_ENABLED` | String | `false` | `false` | Default-OFF (FR-054). When not `true`, `TenantIdpModule` mounts **no controller at all**, so the routes do not exist rather than returning 403 — the same posture as `SELFMON_ENABLED`. Turning it on is per-environment; an organization *additionally* opts in by activating its own provider. |
| `TENANT_IDP_ALLOW_INSECURE` | String | **unset** | **unset** | **Never set in any deployed environment.** |

**`TENANT_IDP_ALLOW_INSECURE` deserves the emphasis.** It permits `http://` discovery, JWKS and
token URLs so a developer can point at a plain-text stand-in provider on a laptop. In a deployed
environment it would make every provider validation trivially interceptable. It is therefore
**forced to `false` whenever `NODE_ENV === 'production'`, inside `AppConfigService.tenantIdp`** —
not at the call sites, so there is exactly one place it can be got wrong. Setting the parameter in
`prod` would have no effect; it is listed here so nobody adds it believing it does.

**No new IAM is required for the feature itself.** Customer client secrets go to the *existing*
Secrets Manager backend under `landfall/tenants/<tenantId>/idp/<providerId>` — the same
`SecretsBackend` port, the same `AWS_ENDPOINT_URL`-driven adapter and the same
`INTEGRATION_SECRETS_PREFIX` scoping that feature 041 introduced for integration credentials. If
the instance role's `secretsmanager` policy is scoped by name prefix, confirm it covers
`landfall/tenants/*` and not only `landfall/tenants/*/integrations/*`.

**Egress note.** With the feature enabled, `core-api` makes outbound HTTPS requests to
customer-supplied hostnames (discovery, JWKS, token exchange) — a genuinely new egress class. Those
requests go through the SSRF-guarded fetch: `https` only, every forbidden address range refused
(loopback, RFC1918, CGNAT, and specifically `169.254.169.254`), DNS resolved once and the connection
**pinned** to the validated address, every redirect hop re-validated, bounded timeouts and size
caps. The instance-metadata refusal is not decorative on EC2: IMDS is what an SSRF would go for
first. Prefer IMDSv2-only on the instance as defence in depth.

## Keycloak for Landfall staff (feature 044 + feature 043 slice 6)

**Who authenticates how, after this change:**

| Organization | Sign-in |
|---|---|
| **Landfall's own** (`is_internal = true`) | **Keycloak, and only Keycloak.** There is deliberately no password fallback — an internal organization silently falling back to a password is precisely the privilege confusion feature 043 removed. |
| Every other organization | Native **email + password**, until it is onboarded to the enterprise tier — at which point feature 043's per-tenant OIDC/SCIM applies, gated behind `hasFeature('sso'\|'scim')`. |

A Keycloak-issued token presented for a **non-internal** organization is refused with the
platform's uniform `401 {"error":"authentication_failed"}`, and the refusal is audited as
`auth.keycloak.refused`. That is asserted end-to-end by
`apps/core-api/test/integration/keycloak-personnel-only.integration-spec.ts`.

### The instance

`dev`'s app instance is a `t4g.small` with roughly **426 MB free** across its ten containers. A
JVM does not fit in that, so Keycloak gets its **own `t3.micro`** — x86_64, because the standard
12-month free tier covers 750 h/month of `t2/t3.micro`, an allowance entirely separate from the
`t4g` promotional trial the app instance depends on.

* Public subnet, **public IP for EGRESS ONLY** (this VPC has no NAT Gateway — 035 Decision 2 — so
  a private-subnet instance could not pull its own container image).
* Inbound: **8080 from the app instance's security group and nothing else.** Keycloak is not
  reachable from the internet.
* No SSH, encrypted 8 GB root, IMDSv2 required, its own SSM namespace
  (`/landfall-keycloak/dev/*`) that does **not** include the application's secrets.
* Its database is a **dedicated database on the managed RDS instance** (2026-08-24 update — the
  Postgres container this section originally pointed at was removed in the 2026-08-21 RDS
  cutover, and `app_instance` now has a precondition refusing `expose_postgres_port` on RDS
  environments). The database security group admits 5432 from the Keycloak SG (network module's
  `keycloak_uses_managed_db`); either way this box runs no Postgres of its own.

**Memory budget and its honest risk** are documented in
`deploy/aws/modules/keycloak/main.tf`'s header. Short version: `-Xmx384m` plus non-heap plus the
operating system lands around **830–910 MB of ~950 MB usable**. It is tight. If Keycloak
crash-loops on first login, the fix is `instance_type = "t3.small"` (2 GB, ~$15/mo, outside the
free tier) — not more JVM flags. **`dev` already passes `instance_type = "t3.small"`** (operator
decision 2026-08-24, taken up front rather than after the first crash-loop — this environment is
the one customers use); the t3.micro math above remains the module's default posture.

**Cost:** ~**$3.60/month** for the second public IPv4 address (billed per address since Feb 2024),
plus ~**$0.80/month** of EBS beyond the 30 GB free-tier allowance the app instance already
exhausts. At the module's default `t3.micro`, compute is free-tier while the 750 h/month allowance
lasts (**≈ $4.40/month**); at `dev`'s chosen `t3.small`, add ~**$15/month** (**≈ $19/month**).

### The route

Keycloak has **no subdomain and no certificate of its own**. The app instance's existing Caddy
proxies `https://api-dev.landfalls.ai/auth/*` to it over the VPC, reusing that host's certificate,
its Route 53 record and the persistent cert-cache volume. The `/auth` prefix is **preserved**
(`handle`, not `handle_path`) because the image is built with `KC_HTTP_RELATIVE_PATH=/auth`.

So the realm issuer is `https://api-dev.landfalls.ai/auth/realms/landfall`, and `KEYCLOAK_URL` is
`https://api-dev.landfalls.ai/auth` — `keycloakVerifyInput(url, realm)` rebuilds exactly that
string and compares it to the token's `iss`. **If those two ever disagree, every personnel token
is refused as an unrecognized issuer.** That is not hypothetical: `envs/prod` had
`KEYCLOAK_URL = "http://keycloak:8080"`, the container's internal address, which could never have
matched. Fixed in the same change.

### Bringing it up — in this order

Everything below is off by default; applying the commit that introduced it creates nothing.

```bash
# 1. A client secret matching the landfall-core client in the imported realm.
#    Add to deploy/aws/envs/dev/terraform.tfvars (gitignored):
#      deploy_keycloak_instance = true
#      keycloak_client_secret   = "<the secret from landfall-realm.json>"

# 2. Apply. Since the RDS cutover this does NOT replace the app instance (the
#    original shape's expose_postgres_port user_data change is gone along with
#    the Postgres container it exposed) — it creates the Keycloak instance, its
#    security group, and the database-SG ingress, and updates the app
#    instance's Caddy route + KEYCLOAK_* env. Prefer a targeted plan first, as
#    for any dev apply (see "never build/push images locally" above):
cd deploy/aws/envs/dev && terraform plan   # inspect: no app_instance replacement expected
cd deploy/aws/envs/dev && terraform apply

# 3. ONE-TIME database bootstrap, against RDS, run FROM the app instance over
#    SSM (the RDS security group admits only the app instance and the Keycloak
#    instance — your laptop cannot reach it). Terraform deliberately does NOT
#    do this: it would require handing the Keycloak instance the application
#    database's master credentials, and the whole point of a dedicated role is
#    that it never has them. The one-off psql container is needed because the
#    app instance no longer runs a Postgres container to `exec` into.
aws ssm start-session --target "$(terraform output -raw instance_id)"
#   then, in the session:
#     sudo -i
#     REGION=us-east-1
#     KCPW=$(aws ssm get-parameter --name /landfall-keycloak/dev/KC_DB_PASSWORD \
#       --with-decryption --query Parameter.Value --output text --region $REGION)
#     # Master URL: the same value core-api's migrations use (host:port/db + creds).
#     MASTER_URL=$(aws ssm get-parameter --name /landfall/dev/MIGRATION_DATABASE_URL \
#       --with-decryption --query Parameter.Value --output text --region $REGION)
#     docker run --rm -i postgres:17-alpine psql "$MASTER_URL" <<SQL
#       CREATE ROLE keycloak LOGIN PASSWORD '$KCPW';
#       CREATE DATABASE keycloak OWNER keycloak;
#     SQL

# 4. Restart the Keycloak instance so it retries against the now-existing database.
aws ec2 reboot-instances --instance-ids "$(terraform output -raw keycloak_instance_id)"

# 5. Confirm BY OBSERVATION, not by configuration:
curl -s https://api-dev.landfalls.ai/auth/realms/landfall/.well-known/openid-configuration | jq .issuer
#   → "https://api-dev.landfalls.ai/auth/realms/landfall"
#   → must equal `terraform output -raw keycloak_issuer_url`
```

### Marking the Landfall organization internal

`Organization.isInternal` is the switch that decides whose credentials Keycloak may speak for. It
is **deliberately absent from every admin API** — an administrator who could set it on their own
organization would be handing themselves the personnel branch. There is exactly one supported way
to set it, and it is **audited on the same tamper-evident hash chain as every other privilege
change** (a bare `UPDATE` leaves no trace anywhere but the row):

```bash
# Dry run first — it prints exactly what it would do and changes nothing.
LANDFALL_OPERATOR="you@landfalls.ai" \
  pnpm exec ts-node -r tsconfig-paths/register \
  tools/mark-organization-internal.ts --slug landfall

# Then, with --confirm:
LANDFALL_OPERATOR="you@landfalls.ai" \
  pnpm exec ts-node -r tsconfig-paths/register \
  tools/mark-organization-internal.ts --slug landfall --confirm
```

It refuses to flag a second organization while one is already internal (pass `--allow-multiple`
only if you are certain), and `--unset` reverses it, audited identically. On the deployed
environment, run it inside the `core-api` container over an SSM session — `DATABASE_URL` is
already in its environment. The audit record is `organization.is_internal.set`, and
`pnpm typecheck:tools` keeps the script compiling.

**⚠️ Order matters.** Marking an organization internal in an environment with **no** Keycloak
makes its sign-in fail **closed** with an operator error — by design (`branch-resolver.ts` step 1:
an internal organization has no password fallback, ever). Bring Keycloak up first, verify the
issuer in step 5, and only then run this.

### The FR-049 transition window

While it is open, a Keycloak credential presented for a **previously brokered** organization is
still accepted, is audited as `auth.keycloak.deprecated_broker_path` on **every** use, and sets
`deprecatedBrokerPath: true` on that organization's view for an admin prompt to read. It closes on
`2026-11-01` in code (`BROKER_WINDOW_DEFAULT_CLOSES_AT`); `KEYCLOAK_BROKER_WINDOW_UNTIL` can only
move that date deliberately, and an unparseable value falls back to the deadline rather than
leaving the window open.

The expected population is **zero** — `dev` has always run `deploy_keycloak = false` and `prod`
has never been applied, so no organization has ever been brokered. Verify before task T081 closes
the window for good:

```sql
SELECT count(*) FROM organizations WHERE keycloak_org_id IS NOT NULL OR sso_config IS NOT NULL;
-- MUST return 0.
```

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
successfully against LocalStack.

**`envs/dev` was then fully applied against real AWS** (`us-east-1`, 2026-07-30) — the
one deploy target LocalStack Community structurally couldn't validate (ECR image
builds/pushes, a real EC2 boot, CloudFront+ACM, and the application actually running
against a real database). This is what LocalStack testing exists to *not* be a
substitute for, and it found nine more real, previously-undetectable bugs beyond the
two above — full detail in research.md **Decision 14**, summarized:

1. Security-group *resource*-level `description` fields (not just the rule-level ones
   already fixed) had the same non-ASCII em-dash problem.
2. All four backend apps' Nx `build` target was a no-op placeholder — no service could
   ever have produced a real container image.
3. `@nx/webpack`'s auto-externals detection misses project-level pnpm dependencies —
   broke on `@nestjs/terminus` specifically.
4. Prisma's client needs an explicit `generate` step (pnpm blocks the postinstall that
   would normally do it) — needed in the Docker build, not just CI.
5. Nx's daemon doesn't work reliably in an ephemeral container — `NX_DAEMON=false`.
6. Neither reusing the monorepo's `node_modules` nor `pnpm deploy` reliably produces a
   correct standalone runtime dependency set in this pnpm workspace — landed on
   `generatePackageJson: true` + a fresh `pnpm install --prod` instead.
7. The AMI's root EBS volume must be ≥ its snapshot's size (20GB → 30GB).
8. `ssm:GetParametersByPath`'s IAM check needs the exact path granted, not just the
   wildcard-suffixed form.
9. `OPENFGA_API_URL` was never actually set in the Terraform secrets maps (and, once
   added, was pointed at OpenFGA's gRPC port instead of its HTTP one) — plus a separate,
   non-Terraform gap: `apps/web`'s `VITE_API_BASE` must be set at *build* time or the
   deployed SPA silently calls `localhost:3001`.

`envs/prod` has not been applied yet. All nine findings above are already fixed in the
committed code, so `prod`'s deploy should not need to rediscover them — but it does add
two paths dev's test never exercised (RDS, Keycloak), so treat it as still needing its
own real verification pass, not just a copy-paste of dev's result.
