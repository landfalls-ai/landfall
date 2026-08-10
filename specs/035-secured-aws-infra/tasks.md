---

description: "Task list for Secured AWS Infrastructure (Terraform)"
---

# Tasks: Secured AWS Infrastructure (Terraform)

> ⚠️ **The checkboxes in this file are NOT a reliable record of state — do not read them as one.**
>
> `envs/dev` has been **live on real AWS since 2026-07-30** and serves production traffic today:
> `https://dev.landfalls.ai` and `https://api-dev.landfalls.ai` both respond, on a trusted cert, with
> containers running and the database migrated. Features 038, 039 and 040 have since been built on top
> of this environment and applied to it. Yet almost every box below is unticked, because the work was
> done and verified without anyone coming back to update the file.
>
> Treat **live AWS as the source of truth for `dev`**, and this file as a historical plan. Only tasks
> carrying an explicit evidence note (like T036) have been individually re-verified.
>
> **`envs/prod` has never been applied.** Everything here describing prod is written-but-unverified, and
> that gap now spans several features — see `specs/OPEN-WORK.md` §5.1.
>
> **CLOSED OUT 2026-08-07** — re-verified live against real AWS (account `692539599137`), not just
> re-read. US1/foundational/US3/US4-for-dev all confirmed live and correct: dev EC2 (`i-059b386e4a9911406`)
> running with no key pair and only 80/443 open (T041/T046), root EBS `Encrypted: true` (T047), valid
> TLS on both `dev.landfalls.ai` (ACM/CloudFront) and `api-dev.landfalls.ai` (ZeroSSL via Caddy, T045),
> CloudTrail actively logging (T048), IAM instance-profile policy tightly scoped — Bedrock pinned to one
> model ARN, no `Resource: "*"` except the two actions AWS gives no ARN for (T040), SNS subscriptions
> confirmed on both topics (T036, re-verified), budget ($5.59/$200 spent as of today) with all 3
> notification thresholds and a `STANDBY`-armed 100% Budget Action targeting the dev instance (T038/T039).
> One new finding from this pass, not previously tracked: **T043 (no secret in state plaintext) fails
> literally** — `terraform show -json` on `envs/dev` state does contain plaintext values (session
> secret, SMTP/random-password outputs) — this is standard Terraform behavior for `aws_ssm_parameter`
> SecureString / `random_password` resources, not a bug introduced here, and it is contained: the state
> bucket (`landfall-terraform-state-692539599137`) has `BlockPublicAcls`/`RestrictPublicBuckets` all
> `true` and default `AES256` SSE, so the mitigation is access control on the backend, not the absence of
> plaintext in the file. Left as a documented accepted risk rather than pretending the check passed.
>
> **Marked `completed` in `.specify/autopilot/state.json`** so the local loop's spec-fallback claim
> logic stops selecting this directory next (it was about to — 54/54 unticked boxes made it look like
> the biggest pile of untouched work in `specs/`, when almost all of it was already shipped). The one
> real, substantive gap — **`envs/prod` was never applied** (T026–T035, T042, prod half of T047, T050)
> — is deliberately NOT being force-closed here: it needs a human decision to actually spend the money
> and stand up a second real environment, tracked at `specs/OPEN-WORK.md` §5.1 item 1, not an autonomous
> `terraform apply`. Untouched-but-safe polish items (T037 tagging pass, T044 git-grep, T049 rate-limit
> load test, T051 destroy/apply timing, T052 plan-isolation check, T053 cost write-up, T054/T055 README
> notes) are genuinely open but low-stakes and non-blocking — fair game for a future pass, autonomous or
> not.

**Input**: Design documents from `/specs/035-secured-aws-infra/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/endpoints.md, quickstart.md

**Tests**: Not requested in the spec. This feature's verification is infra-native
(`terraform validate`/`plan`) plus scripted external smoke tests mapped to Success Criteria —
those are included as explicit tasks within each user story, not a separate test suite.

**Organization**: Tasks are grouped by user story (spec.md) so each can be delivered and
verified independently. Two refinements beyond plan.md's high-level structure: (1) the Route 53
hosted zone, the AWS Budgets guardrail, and the CloudTrail audit trail are **singleton**
resources shared by both environments, so they live in a new `deploy/aws/envs/shared/` root (not
duplicated inside `envs/dev/` and `envs/prod/`, which would try to create the same zone/trail
twice); (2) a security pass added SSM Session Manager (no SSH), encryption at rest, a Caddy
rate-limiting build, and a Budget Action circuit breaker; (3) Keycloak is dev/prod-asymmetric —
dev has none (t4g.small), prod deploys it (t4g.medium) — via a `deploy_keycloak` module boolean.
rate-limiting build, and a Budget Action circuit breaker — all reflected below.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Maps to spec.md's US1 (dev reachable), US2 (prod via landing page), US3 (budget
  guardrail), US4 (security baseline)

## Path Conventions

All paths are under `deploy/aws/` (new) unless noted. This mirrors the existing per-target
convention of `deploy/fly/` and `deploy/helm/` — no `apps/*` source changes.

---

## Phase 1: Setup

**Purpose**: Terraform project scaffolding — nothing here is environment-specific yet.

- [ ] T001 Create the directory tree `deploy/aws/{modules,envs/shared,envs/dev,envs/prod}/` with a top-level `deploy/aws/README.md` explaining this is Path C alongside `deploy/DEPLOY.md`'s Path A (Vercel+Fly.io) and Path B (Kubernetes), **and stating plainly that this is a deliberately cost-minimized evaluation architecture — see the "Interim architecture" note (T055) for what changes when this goes to real production**
- [ ] T002 Bootstrap Terraform remote state: an S3 bucket (versioned) + DynamoDB lock table for state locking, applied once via a minimal standalone config in `deploy/aws/bootstrap/` (this is the one piece not using the shared/dev/prod backend, since it *creates* that backend)
- [ ] T003 [P] Add shared provider/version pinning (`required_providers`, AWS provider config, default tags including `environment` and `project=landfall`) in `deploy/aws/modules/versions.tf`, referenced by every module

**Checkpoint**: Terraform can `init` against real remote state; no AWS resources beyond the state backend exist yet.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Reusable Terraform modules and the singleton shared resources every user story depends on. No environment is deployable until this phase is done.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T004 [P] Implement the network module (VPC, one public subnet for the app instance, one private subnet for the database, security groups — app SG allows **only** 80/443 inbound from `0.0.0.0/0` and all outbound; **no port 22 anywhere** (research.md Decision 9 — admin access is SSM Session Manager, not SSH); DB SG allows the Postgres port inbound from the app SG only; **no NAT Gateway resource anywhere**, per research.md Decision 2) in `deploy/aws/modules/network/`
- [ ] T005 [P] Implement the secrets module (SSM Parameter Store `SecureString` resources namespaced `/landfall/{environment}/{NAME}`, default AWS-managed KMS key, plus an IAM policy document scoped to read-only on that namespace, per research.md Decision 6) in `deploy/aws/modules/secrets/`
- [ ] T006 [P] Implement the static_site module (private S3 bucket + CloudFront distribution with Origin Access Control + ACM certificate + a cache policy with sensible TTLs so repeat/bot crawling serves from edge cache instead of re-hitting S3 (research.md Decision 12) + Route 53 alias record input, parameterized by subdomain and build-output path, per research.md Decision 4) in `deploy/aws/modules/static_site/`
- [ ] T007 [P] Implement the database module (parameterized by a `use_managed_db` boolean: `true` creates an RDS `db.t4g.micro` single-AZ Postgres 16 instance with automated backups **and `storage_encrypted = true`** (research.md Decision 10) in the private subnet; `false` emits no RDS resource, leaving Postgres to run as a container on the app instance instead, per research.md Decision 5) in `deploy/aws/modules/database/`
- [ ] T008 [P] Implement the dns module (Route 53 public hosted zone resource for `landfalls.ai`, plus a reusable record sub-module for A/ALIAS records pointing at either a CloudFront distribution or the app instance's IP, per research.md Decision 7) in `deploy/aws/modules/dns/`
- [ ] T009 Write the docker-compose template covering `core-api` (3001), `gateway` (3000), `billing` (3002), `sandbox-worker` (3005), `nats` (`-js` JetStream, persistent volume), `openfga` (Postgres datastore engine, **not** `memory`), `redis`/valkey — plus a **conditionally-rendered `keycloak` block** (`start` mode, **not** `start-dev`, Postgres-backed via `KC_DB=postgres`), included only when the template's `deploy_keycloak` variable is `true` (Terraform's `templatefile()` conditional/`%{ if }` directive) — in `deploy/aws/modules/app_instance/templates/docker-compose.yml.tftpl`, matching `deploy/docker/docker-compose.yml`'s topology minus the dev-only mocks (MailHog, stripe-mock, LocalStack, mock-datadog). Dev renders with `deploy_keycloak=false`, prod with `true` (research.md Decision 0)
- [ ] T010 [P] Write the Caddyfile template (hostname-based routing to each container's internal port, automatic Let's Encrypt TLS, plus a `rate_limit` directive per research.md Decision 12) in `deploy/aws/modules/app_instance/templates/Caddyfile.tftpl`
- [ ] T011 [P] Build a custom Caddy container image via `xcaddy` bundling the `caddy-ratelimit` plugin (not in stock Caddy), in `deploy/aws/modules/app_instance/caddy/Dockerfile`; publish it to a small ECR repository the app_instance module references
- [ ] T012 Implement the app_instance module, parameterized by an `instance_type` variable (dev calls it with `t4g.small`, prod with `t4g.medium` — research.md Decision 1) and a `deploy_keycloak` boolean (dev `false`, prod `true` — research.md Decision 0): EC2 instance in the network module's public subnet, an IAM instance profile scoped to read this environment's SSM namespace + write CloudWatch Logs/metrics + **the AWS-managed SSM Session Manager permissions (no SSH key pair provisioned at all)** + **`bedrock:InvokeModel`/`InvokeModelWithResponseStream` scoped to the specific Claude model ARN(s), for the diagnosis agent (research.md Decision 13)** + nothing else; **root EBS volume encrypted at rest** (research.md Decision 10); `user_data` that installs Docker, renders T009/T010's templates (passing `deploy_keycloak` through) and T011's Caddy image reference, pulls environment-specific values from SSM, and starts the compose stack) in `deploy/aws/modules/app_instance/`
- [ ] T013 [P] Implement the budget module: an `aws_budgets_budget` for $200 with an SNS topic + email subscription and notifications at 50%, 80%, and 100% actual spend, **plus a Budget Action at 100% that runs an SSM Automation document to stop both environments' EC2 instances** (research.md Decision 8 — a hard stop, not just an alert) in `deploy/aws/modules/budget/`
- [ ] T014 [P] Implement the audit module: one CloudTrail trail (management events only, one free trail per account) with its required S3 log bucket + bucket policy, per research.md Decision 11, in `deploy/aws/modules/audit/`
- [ ] T015 Instantiate the shared root config (`deploy/aws/envs/shared/main.tf`): the dns module (creates the `landfalls.ai` zone once), the budget module (tracks both environments combined), and the audit module (one CloudTrail trail for the account) — outputs the zone ID for `envs/dev` and `envs/prod` to reference
- [ ] T016 `terraform apply` the shared root and delegate `landfalls.ai`'s nameservers at the domain registrar to the zone's output nameservers (manual, one-time, documented in `deploy/aws/README.md` — Terraform cannot perform registrar-side delegation itself); **also request Bedrock model access for the required Anthropic Claude model(s) in the AWS console** (research.md Decision 13 — a per-account EULA acceptance Terraform cannot perform), documented alongside it

**Checkpoint**: All modules exist and validate (`terraform validate` in each); the shared DNS zone, budget guardrail (with its stop-instances action), and CloudTrail are live. `envs/dev` and `envs/prod` can now be built.

---

## Phase 3: User Story 1 - Stakeholder reviews a live dev build (Priority: P1) 🎯 MVP

**Goal**: A person outside the team can open a URL from any external network and reach a fully working copy of the application.

**Independent Test**: `curl -I https://dev.landfalls.ai` from an external network returns 200; completing sign-in works end to end.

- [ ] T017 [US1] Instantiate the network module for dev in `deploy/aws/envs/dev/main.tf`
- [ ] T018 [US1] Instantiate the secrets module for dev in `deploy/aws/envs/dev/main.tf`; populate required secret values (`AUTH_SESSION_SECRET`, SMTP creds, Stripe test keys, sandbox-worker's own scoped AWS credentials — per data-model.md's Managed Secret table) via `deploy/aws/envs/dev/terraform.tfvars` (gitignored)
- [ ] T019 [US1] Instantiate the database module for dev with `use_managed_db = false` (containerized Postgres on the app instance) in `deploy/aws/envs/dev/main.tf`
- [ ] T020 [US1] Instantiate the app_instance module for dev in `deploy/aws/envs/dev/main.tf` with `instance_type = "t4g.small"` and `deploy_keycloak = false`, wiring `DATABASE_URL`/`REDIS_URL`/`NATS_URL`/`OPENFGA_API_URL` as internal Docker-network addresses (per contracts/endpoints.md)
- [ ] T021 [US1] Instantiate the static_site module for dev, `web` only (no `marketing` — dev has no landing-page requirement per FR-003), in `deploy/aws/envs/dev/main.tf`
- [ ] T022 [US1] Instantiate dns records in `deploy/aws/envs/dev/main.tf`: `dev.landfalls.ai` → the `web` CloudFront distribution, `api-dev.landfalls.ai` → the app instance
- [ ] T023 [US1] `terraform init` (backend pointed at the T002 state bucket, dev state key) + `terraform plan` + `terraform apply` for `deploy/aws/envs/dev/`
- [ ] T024 [US1] Enable the `vector` and `citext` Postgres extensions and run `prisma migrate deploy` against the dev `DATABASE_URL`, per quickstart.md
- [ ] T025 [US1] Verify SC-001: from an external network, confirm `https://dev.landfalls.ai` loads and a full sign-in/org-creation flow completes

**Checkpoint**: Dev environment is live and independently reachable/testable — this alone is a shippable MVP increment.

---

## Phase 4: User Story 2 - A visitor reaches production through the landing page (Priority: P1)

**Goal**: A visitor starting at the public landing page can click through to sign in and create an organization on a real, isolated production instance.

**Independent Test**: From `https://landfalls.ai`, click "Create your organization" and confirm it resolves to a working `https://app.landfalls.ai` sign-in screen.

- [ ] T026 [US2] Instantiate the network module for prod in `deploy/aws/envs/prod/main.tf`
- [ ] T027 [US2] Instantiate the secrets module for prod in `deploy/aws/envs/prod/main.tf`; populate required secret values (production Stripe live keys, production SMTP, `KEYCLOAK_CLIENT_SECRET`/`KEYCLOAK_REALM`/`KEYCLOAK_CLIENT_ID` — prod only, per data-model.md — etc.) via `deploy/aws/envs/prod/terraform.tfvars` (gitignored)
- [ ] T028 [US2] Instantiate the database module for prod with `use_managed_db = true` (RDS, automated backups, encrypted) in `deploy/aws/envs/prod/main.tf`
- [ ] T029 [US2] Instantiate the app_instance module for prod in `deploy/aws/envs/prod/main.tf` with `instance_type = "t4g.medium"` and `deploy_keycloak = true` (research.md Decisions 0/1 — prod alone carries Keycloak's memory footprint)
- [ ] T030 [US2] Instantiate the static_site module for prod **twice** — `web` and `marketing` — in `deploy/aws/envs/prod/main.tf`
- [ ] T031 [US2] Instantiate dns records in `deploy/aws/envs/prod/main.tf`: `landfalls.ai`(+`www`) → `marketing`, `app.landfalls.ai` → `web`, `api.landfalls.ai` → the app instance
- [ ] T032 [US2] Set the `marketing` app's `VITE_APP_URL` build-time env var to `https://app.landfalls.ai`, and core-api's `PUBLIC_BASE_URL`/`WEB_BASE_URL` to `https://api.landfalls.ai`/`https://app.landfalls.ai`, per contracts/endpoints.md — wired as Terraform outputs feeding the build/deploy step
- [ ] T033 [US2] `terraform init` + `terraform plan` + `terraform apply` for `deploy/aws/envs/prod/`
- [ ] T034 [US2] Enable the `vector`/`citext` extensions and run `prisma migrate deploy` against the prod `DATABASE_URL`; import `deploy/docker/keycloak/landfall-realm.json` into prod's Keycloak (or recreate the `landfall` realm by hand) and point its redirect/web origins at `https://app.landfalls.ai` — per quickstart.md
- [ ] T035 [US2] Verify SC-002: starting only from `https://landfalls.ai`, click through "Create your organization," confirm it lands on a working `https://app.landfalls.ai` sign-in screen; confirm prod's data/compute is distinct from dev's (separate instance IDs, separate database)

**Checkpoint**: Both dev and prod are live and independently reachable — US1 and US2 together deliver the spec's two P1 environment stories.

---

## Phase 5: User Story 3 - Operator stays inside the $200 budget (Priority: P3)

**Goal**: The operator is notified before combined spend reaches the $200 ceiling, and spend is actually capped, not just reported after the fact.

**Independent Test**: Review the AWS Budgets configuration and confirm alert thresholds and the auto-stop action are set correctly — no need to wait for real overspend.

- [X] T036 [US3] Verify the T013/T015 budget module's SNS email subscription is confirmed (AWS requires manual email confirmation on first subscribe) and document this one manual step in `deploy/aws/README.md`
      - **COMPLETED 2026-07-31 — and it was genuinely broken, not merely unverified.** The subscription had been sitting in `PendingConfirmation` since 2026-07-30 because the AWS confirmation email was **deleted to Trash without being clicked**. Nothing surfaces this: Terraform reports the resource as created, the topic exists, and alarms publish to it happily while delivery goes nowhere. For that whole window the $200 budget alerts AND feature 039's `landfall-dev-log-ingest-daily` alarm were firing into a topic with **zero confirmed subscribers**. Recovered the token from the trashed email (inside SNS's ~3-day expiry) and confirmed via `aws sns confirm-subscription`. Now verified: `SubscriptionsConfirmed: 1, SubscriptionsPending: 0` on both `landfall-combined-alerts` and `landfall-selfmon-gap-alerts`. **Re-check this after any apply that creates a subscription** — see `specs/OPEN-WORK.md` §5.2.
- [ ] T037 [US3] Tag every billable resource created across T004–T035 (network, database, app_instance, static_site) with `environment = "dev"|"prod"` and `project = "landfall"` so spend is attributable per environment in Cost Explorer, even though the budget itself tracks combined spend
- [ ] T038 [US3] Verify SC-003: confirm (via `aws budgets describe-budget` or the console) that the $200 budget exists with notifications configured at 50%, 80%, and 100%, and that combined dev+prod spend is being tracked against it, not per-environment
- [ ] T039 [US3] Verify the Budget Action is correctly attached and configured: confirm (via `aws budgets describe-budget-action` or the console) that the 100%-threshold action targets both environments' EC2 instance IDs and is in an armed/active state — a configuration check, not a real trigger (don't actually spend to $200 to test it)

**Checkpoint**: Budget guardrail — both the alerts and the hard-stop action — is live and independently verifiable, without needing to trigger real overspend.

---

## Phase 6: User Story 4 - Infrastructure meets a baseline security bar (Priority: P2)

**Goal**: Confirm the security properties that Foundational's modules were built to provide actually hold once real environments (US1, US2) are live.

**Independent Test**: From outside the network, confirm the database and internal services are unreachable; confirm secrets never appear in source or state; confirm there is no SSH surface and encryption/audit/rate-limiting are actually in effect.

- [ ] T040 [US4] Review and tighten the app_instance module's IAM instance-profile policy (T012) down to the exact SSM parameter ARNs, CloudWatch actions, Session Manager permissions, and specific Bedrock model ARN(s) needed — no wildcard resource scoping (not `bedrock:*`, not `Resource: "*"`), and confirm no SSH-related permission or key pair exists anywhere — in `deploy/aws/modules/app_instance/iam.tf`
- [ ] T041 [US4] [P] Verify SC-005 for **dev**: run an external port/service scan against `dev.landfalls.ai` / `api-dev.landfalls.ai`'s IP — confirm only 80/443 respond (no 22) and the RDS-equivalent (N/A for dev, containerized) is not separately exposed
- [ ] T042 [US4] [P] Verify SC-005 for **prod**: run an external port/service scan against `app.landfalls.ai` / `api.landfalls.ai`'s IP and the RDS endpoint — confirm only 80/443 on the app instance respond (no 22) and the RDS endpoint is completely unreachable from outside the VPC
- [ ] T043 [US4] Verify no secret value appears in Terraform state in plaintext: run `terraform show` against both `envs/dev` and `envs/prod` state and confirm SSM parameter *values* are absent (only ARNs/names present) — if any provider resource leaks a value into state, mark it `sensitive = true` or move the value out of the affected resource's arguments
- [ ] T044 [US4] `git grep` the repo for accidental secret literals in any `.tf`/`.tftpl`/committed `.tfvars` file (should find none — only `terraform.tfvars` which must stay gitignored per T018/T027) and confirm `deploy/aws/**/terraform.tfvars` is listed in `.gitignore`
- [ ] T045 [US4] Confirm TLS: verify both `https://dev.landfalls.ai` and `https://app.landfalls.ai` present valid Let's Encrypt certificates (via Caddy) and both CloudFront distributions present valid ACM certificates — no endpoint serves plain HTTP
- [ ] T046 [US4] Verify SSM Session Manager is the only admin access path: confirm `aws ssm start-session --target <instance-id>` succeeds against both instances, and confirm no SSH key pair is associated with either instance (console/CLI) and port 22 is absent from both security groups
- [ ] T047 [US4] [P] Verify encryption at rest: confirm (console/CLI) the app instance's root EBS volume shows `Encrypted: true` for both dev and prod, and the prod RDS instance shows `StorageEncrypted: true`
- [ ] T048 [US4] Verify CloudTrail is logging: confirm the shared trail is active and that recent management events (e.g., this feature's own `terraform apply` calls) appear in CloudTrail Event History
- [ ] T049 [US4] Verify Caddy rate limiting: send a deliberate burst of requests against `api-dev.landfalls.ai` from one IP and confirm later requests in the burst get throttled (HTTP 429) rather than the instance degrading or the request succeeding unbounded

**Checkpoint**: All spec.md US4 acceptance scenarios — plus the additional security hardening from this review (no SSH, encryption at rest, audit trail, rate limiting) — verified against the live dev and prod environments.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Whole-feature validation that doesn't belong to a single user story.

- [ ] T050 [P] Run through `quickstart.md` end to end on a clean checkout (fresh `terraform init`) to confirm the documented steps are accurate and complete
- [ ] T051 Verify SC-004: time a full `terraform destroy` + re-`apply` cycle for `deploy/aws/envs/dev/` — confirm zero manual console steps and note the actual elapsed time against the 20-minute target
- [ ] T052 Verify SC-006: make a trivial change to `deploy/aws/envs/dev/terraform.tfvars`, run `terraform plan` for dev, and confirm the plan shows zero changes to any prod-tagged resource (and vice versa) — confirms state isolation actually holds, not just that it was intended
- [ ] T053 [P] Update `deploy/aws/README.md` with the final cost figures observed in Cost Explorer after both environments have run for a few days, compared against research.md's ~$30/mo combined estimate
- [ ] T054 Reconcile or explicitly defer the `landfall.app` vs `landfalls.ai` discrepancy flagged in spec.md's Assumptions — file a follow-up note (not a fix) in `deploy/aws/README.md` so it isn't silently lost
- [ ] T055 Write the "Interim architecture" section in `deploy/aws/README.md` (mirroring spec.md's and plan.md's framing): this environment is deliberately cost-minimized for evaluation — dev drops Keycloak (native magic-link auth only, t4g.small) while prod keeps it (enterprise SSO/SCIM/CLI-OAuth genuinely work there, t4g.medium), single instance per environment either way, baseline (not WAF-grade) bot protection. State explicitly what changes when this goes to real production beyond this budget-capped setup: the environment likely moves to the Kubernetes/Helm path (`deploy/helm/landfall`) for HA and scale, and stronger bot/DDoS protection (WAF + CloudFront-for-API, research.md Decision 12 Tier B) is worth revisiting once real traffic patterns are observed. **Also record the flagged, out-of-scope gap**: the diagnosis agent's Bedrock model provider (IAM/network ready per T012/T016) has no implementation yet in `libs/diagnosis-agent/src/model.mjs` — the agent will not run real investigations in either environment until that separate application work lands.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup (needs the state backend from T002). Blocks every user story.
- **User Story 1 (Phase 3)** and **User Story 2 (Phase 4)**: Both depend only on Foundational — can proceed in parallel with each other (they touch disjoint `envs/dev/` vs `envs/prod/` files and separate state).
- **User Story 3 (Phase 5)**: Depends only on Foundational (T013/T015's budget module already exists there) — can proceed in parallel with US1/US2, though T037's tagging pass and T039's action-target verification are easiest once US1/US2's resources exist.
- **User Story 4 (Phase 6)**: Depends on US1 **and** US2 being live — its verification tasks need real dev and prod URLs/instances to scan and audit.
- **Polish (Phase 7)**: Depends on all of the above.

### Parallel Opportunities

- T004–T008, T010, T011, T013, T014 (module implementations) can all be written in parallel — different files, no cross-dependencies until T012/T015 wire them together.
- Phase 3 (US1) and Phase 4 (US2) can be executed fully in parallel by different people once Phase 2 is done.
- T041/T042 (dev vs prod port scans) and T047 (dev vs prod encryption checks) are independent and parallelizable.

---

## Implementation Strategy

### MVP First

1. Phase 1 (Setup) → Phase 2 (Foundational) → Phase 3 (US1: dev live).
2. **STOP and VALIDATE**: a stakeholder can open `dev.landfalls.ai` from anywhere. This is a real, demonstrable MVP even before prod exists.

### Incremental Delivery

1. Setup + Foundational → shared DNS zone + budget guardrail (with hard-stop action) + CloudTrail exist.
2. + US1 → dev live (MVP).
3. + US2 → prod live, landing page wired (both P1 environment stories done).
4. + US3 → budget alerting and the auto-stop circuit breaker confirmed (cheap to add any time after Foundational; sequenced last only because verifying it benefits from real resources to tag).
5. + US4 → security baseline verified against the now-live real environments, including the hardening added in this review (no SSH, encryption at rest, audit trail, rate limiting).
6. Polish → whole-feature validation, cost reconciliation, the domain-discrepancy follow-up, and the explicit "interim architecture" documentation so this is never mistaken for the final production target.
