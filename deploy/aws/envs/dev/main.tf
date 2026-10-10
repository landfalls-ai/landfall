# Dev root — externally reachable, no landing page, no Keycloak, t4g.small (research.md
# Decisions 0/1/5; spec.md User Story 1). Postgres/Redis moved off-container onto RDS/
# ElastiCache 2026-08-21 — see the "Database"/"Cache" sections below and README.md's "Cutover"
# runbook.

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      project     = "landfall"
      managedBy   = "terraform"
      environment = "dev"
    }
  }
}

# `validate` is tied to the feature flag on purpose: with Datadog off, both keys are empty and the
# provider would otherwise fail every plan trying to authenticate a credential nobody supplied,
# turning an unrelated apply into a hard error. With Datadog on, validation is exactly what should
# happen — a bad key should stop the plan, not surface later as a Forwarder that silently drops
# every log line.
provider "datadog" {
  api_key  = var.datadog_api_key
  app_key  = var.datadog_app_key
  api_url  = "https://api.${var.datadog_site}/"
  validate = var.enable_datadog
}

data "terraform_remote_state" "shared" {
  backend = "s3"
  config = {
    bucket = var.state_bucket_name
    key    = "shared/terraform.tfstate"
    region = var.aws_region
  }
}

locals {
  repo_root = abspath("${path.module}/../../../..")
}

# ---- Network ----

module "network" {
  source                   = "../../modules/network"
  environment              = "dev"
  enable_keycloak_instance = var.deploy_keycloak_instance # feature 044
  # 20260825-service-extraction-roadmap US7: the dedicated observability instance's SG pairing.
  enable_observability_instance = true
  # dev is on managed RDS (cutover 2026-08-21), so Keycloak's 5432 path is the
  # database SG, not an app-instance-attached group. Unconditionally true here:
  # inert while deploy_keycloak_instance is false.
  keycloak_uses_managed_db = true

  # 20261010-lab-observability: the demo lab's telemetry arrives over a VPC peering that
  # envs/demo-lab creates. Off until that peering exists (apply the lab first, then set
  # enable_lab_peering = true here), and a pure no-op while it is off.
  lab_peering_connection_id = var.enable_lab_peering ? data.aws_vpc_peering_connection.lab[0].id : ""
  lab_subnet_cidr           = var.enable_lab_peering ? local.lab_subnet_cidr : ""
}

# ---- 20261010-lab-observability: the peering to the demo lab, looked up by name ----
# The connection belongs to envs/demo-lab's state (it is created, and accepted, there); this env
# only reads it, so neither state owns the other's resources.
data "aws_vpc_peering_connection" "lab" {
  count  = var.enable_lab_peering ? 1 : 0
  status = "active"
  tags   = { Name = "landfall-demo-lab-to-landfall-dev" }
}

# ---- Feature 044: Keycloak for LANDFALL STAFF ONLY ----
#
# Default OFF (`deploy_keycloak_instance = false`), so this whole block is inert until the
# operator deliberately turns it on — applying the commit that introduced it creates nothing.
#
# Landfall's own personnel organization authenticates through Keycloak; every customer
# organization uses native email+password until it is onboarded to the enterprise tier, at
# which point feature 043's per-tenant OIDC/SCIM applies. Feature 043 slice 6 makes that a
# structural property in code: a Keycloak-issued token presented for a non-internal
# organization is refused (libs/auth/src/keycloak-org-gate.ts).
#
# The fixed private address is what keeps the module graph acyclic:
#   network -> app_instance -> keycloak
# The app instance names this address as its Caddy upstream WITHOUT depending on the Keycloak
# module. (Keycloak's database was originally the app instance's Postgres container — the other
# half of the original cycle-avoidance story — but since the 2026-08-21 RDS cutover it is a
# dedicated database on module.database instead, so that edge of the graph is gone entirely.)
# See modules/keycloak/variables.tf's `private_ip`.
locals {
  keycloak_private_ip = "10.0.1.50"
  # 20260825 US7: fixed on purpose (the keycloak cycle-breaking pattern) — the app instance
  # names this address (OTLP endpoint, promtail's Loki push) without a module dependency.
  observability_private_ip = "10.0.1.60"
  # The demo lab's public subnet (modules/demo_lab): the one place its telemetry pushes come from.
  lab_subnet_cidr = "10.77.1.0/24"

  # MUST include the /auth path. Keycloak 26 treats a full-URL KC_HOSTNAME as authoritative and
  # derives the issuer from it, OVERRIDING the KC_HTTP_RELATIVE_PATH=/auth baked into the image.
  # With the bare origin here, Keycloak advertised issuer
  # `https://api-dev.landfalls.ai/realms/landfall` while core-api builds its expected issuer from
  # KEYCLOAK_URL (`https://api-dev.landfalls.ai/auth`) — a silent mismatch in which Keycloak works
  # perfectly, tokens are issued fine, and every single one is refused by verification.
  # Observed on the first real boot, 2026-08-01.
  #
  # `api.` not `api-dev.` (2026-08-24, re-enablement): both names alias the same Caddy site
  # block, but Keycloak treats THIS one as its only hostname — its consoles hard-fail when
  # visited via any other alias, and the issuer this value derives is pinned into
  # `user_identities.issuer` for every personnel link. The operator's standard is the stable
  # `api.landfalls.ai` (feature 092), so the canonical Keycloak origin follows it. Changing
  # this later means updating KC_HOSTNAME + KEYCLOAK_URL (both flow from here) AND every
  # personnel identity row's issuer, in one coordinated pass — do not drift it casually.
  keycloak_origin = "https://api.landfalls.ai/auth"
}

resource "random_password" "keycloak_db" {
  count   = var.deploy_keycloak_instance ? 1 : 0
  length  = 32
  special = false # embedded in a JDBC URL / env file without escaping concerns
}

resource "random_password" "keycloak_admin" {
  count   = var.deploy_keycloak_instance ? 1 : 0
  length  = 24
  special = false
}

module "keycloak" {
  count  = var.deploy_keycloak_instance ? 1 : 0
  source = "../../modules/keycloak"

  environment       = "dev"
  repo_root         = local.repo_root
  subnet_id         = module.network.public_subnet_id
  private_ip        = local.keycloak_private_ip
  security_group_id = module.network.keycloak_security_group_id
  keycloak_hostname = local.keycloak_origin
  keycloak_realm    = var.keycloak_realm
  aws_region        = var.aws_region

  # t3.small (2 GB), not the module's free-tier t3.micro default — operator decision
  # 2026-08-24. The module's own memory budget documents ~830–910 MB of ~950 MB usable on a
  # micro: it "works" until the first realm import or login spike, and this environment is
  # the one customers actually use ("dev is prod", same reasoning as the RDS cutover below).
  # ~$15/month, outside the free tier, chosen over a crash-looping identity provider.
  instance_type = "t3.small"

  # Keycloak's database is a dedicated database on the managed RDS instance (post-2026-08-21
  # cutover; the Postgres CONTAINER this module originally pointed at no longer exists on
  # dev's app instance — app_instance's own precondition refuses expose_postgres_port on RDS
  # environments). `module.database.endpoint` is already host:port. The dedicated role and
  # database are created ONCE by the operator; see deploy/aws/README.md.
  db_endpoint    = module.database.endpoint
  db_password    = random_password.keycloak_db[0].result
  admin_password = random_password.keycloak_admin[0].result
}

# ---- Database: RDS (encrypted, automated backups — mirrors envs/prod/main.tf) ----
#
# CHANGED 2026-08-21: dev was containerized Postgres (035 Decision 5, saved ~$12/mo) — the
# operator has since confirmed dev now IS the environment customers use ("dev env serves as our
# prod env"), same reasoning feature 092 already recorded for the public hostnames. A disposable,
# non-durable database under real user data is the wrong tradeoff once that's true, same as
# feature 092's MANUAL budget-action switch below did for the "stop compute automatically" one.
# See deploy/aws/README.md's "Cutover: dev to managed RDS + ElastiCache" runbook (under
# "Operational runbook") for the one-time data-migration this flag flip requires — flipping it
# alone only creates an EMPTY RDS instance; the existing container's real rows still need
# dumping/restoring across, in that runbook's order.
#
# `random_password.postgres` is now doing double duty: it was always the containerized
# Postgres's POSTGRES_PASSWORD (the `landfall` superuser), which is exactly the master user/
# password an RDS instance also needs — so this is the same credential moving to a new host,
# not a new one to generate and thread through.

resource "random_password" "postgres" {
  length  = 32
  special = false # simpler to embed in a connection-string URL without extra escaping
}

module "database" {
  source                     = "../../modules/database"
  environment                = "dev"
  use_managed_db             = true
  private_subnet_ids         = module.network.private_subnet_ids
  database_security_group_id = module.network.database_security_group_id
  master_password            = random_password.postgres.result
  # Found live on the first real apply attempt: this AWS account is still Free-Tier-restricted,
  # and RDS rejected the module's own 7-day default with FreeTierRestrictionError ("backup
  # retention period exceeds the maximum available to free tier customers"). 1 day is the
  # smallest value that still gets a real automated backup rather than none at all; raise this
  # once the account's Free Tier restriction is lifted (this is an account-wide constraint, not
  # something specific to dev — envs/prod will need the same override until then).
  backup_retention_days = 1
}

# ---- Cache: ElastiCache (Valkey) — mirrors the database swap above, same reasoning ----
#
# Added alongside the RDS cutover rather than separately: both are "the container this box runs
# has real consequences now, so it moves off a single 426-MB-free t4g.small onto its own managed
# resource" — modules/cache's own header comment covers why this is a like-for-like swap (no
# HA/encryption upgrade bundled in) rather than a hardening pass.

module "cache" {
  source                  = "../../modules/cache"
  environment             = "dev"
  use_managed_cache       = true
  private_subnet_ids      = module.network.private_subnet_ids
  cache_security_group_id = module.network.cache_security_group_id
}

# The runtime role's password. Migration 0006 creates `landfall_app` with the literal
# password 'landfall_app' — a guessable credential, committed to git, on a role holding
# full DML over every table. That was survivable only while nothing connected as it.
# Pointing the application at the role makes it a live credential, so it gets a generated
# one first; the redeploy provisioner rotates the role to this value out of SSM.
resource "random_password" "app_db" {
  length  = 32
  special = false
}

# Feature 046's widget capability-token signing key. Generated for the same reason as
# the connector's key below: `WIDGET_TOKEN_SECRET` has a schema default of `''`, which
# LOOKS safe, but WidgetTokenService refuses to construct on an empty secret — "a
# signing key that is guessable is not a signing key". So the app boots, Nest throws
# during DI, and core-api crash-loops. That is exactly how it failed on 2026-08-02.
#
# Generating it means the secret cannot be forgotten. It is deliberately its own value,
# never shared with AUTH_SESSION_SECRET or MCP_TOKEN_SECRET — three token families,
# three keys, so a token forged for one is worthless against the others.
resource "random_password" "widget_token_secret" {
  length  = 32
  special = false
}

# 20260822-124217-grafana (research.md R11) — Grafana's own admin credential, generated for the
# same reason as widget_token_secret/mcp_token_secret above: a self-hosted third-party container's
# admin password should never be a hand-typed value that ends up in shell history or a chat log.
# Referenced by module.app_instance's docker-compose.yml.tftpl via $${GRAFANA_ADMIN_PASSWORD}
# compose interpolation from .env — deliberately NOT env_file, which would hand every OTHER
# Landfall secret in .env to a third-party container.
resource "random_password" "grafana_admin" {
  length  = 32
  special = false
}

# The connector's token-signing key (feature 042). Generated rather than required as a
# tfvar: `var.mcp_token_secret` defaults to "", so enabling the gateway without separately
# remembering to set it makes core-api refuse to boot — the guard is correct, but it turns
# a one-line flag flip into an outage of the whole API. Generating it means the only way to
# enable the connector is with a valid key that differs from AUTH_SESSION_SECRET by
# construction. The tfvar still wins if set, so an operator can pin a specific value.
resource "random_password" "mcp_token_secret" {
  length  = 32
  special = false
}

# Issue #306 / PR #352's dev-only service-login token, generated for the same reason as
# mcp_token_secret above: `var.dev_service_login_token` defaults to "", and DevServiceLoginGuard
# fails closed on an empty configured token (never "unconfigured = accept anything"), so leaving
# this unset would silently make the endpoint permanently unusable rather than fail to boot. The
# tfvar still wins if set, so an operator can pin a specific value (e.g. to match one already
# handed to the routine's claude.ai environment).
resource "random_password" "dev_service_login_token" {
  length  = 32
  special = false
}

# 2026-09-14 real voice adapters — the API secret livekit-server signs room tokens with
# AND the one core-api uses to build them. `special = false` because this value rides
# inside the compose template's `LIVEKIT_KEYS: "$${LIVEKIT_API_KEY}: $${LIVEKIT_API_SECRET}"`
# interpolation (docker-compose.yml.tftpl) — a YAML/shell-special character there would
# corrupt that one-line "key: secret" pair rather than fail loudly. 40 chars: LiveKit's own
# server logs "secret is too short" under 32, observed live at exactly 32.
resource "random_password" "livekit_api_secret" {
  length  = 40
  special = false
}

locals {
  # ── Two roles, deliberately ────────────────────────────────────────────────────────
  # The application connects as `landfall_app`: NOSUPERUSER, NOBYPASSRLS, DML only.
  # That is the ONLY thing that makes Row-Level Security actually bind. `landfall` is
  # the bootstrap superuser, and Postgres exempts a superuser from RLS unconditionally —
  # FORCE ROW LEVEL SECURITY raises the bar for a table's owner, but nothing constrains a
  # superuser. Measured on this environment while it still connected as `landfall`, with
  # the tenant GUC set to a nonexistent tenant, `SELECT count(*) FROM incidents` returned
  # 1 where it must return 0: every tenant_isolation policy in the schema was inert.
  #
  # Migrations keep the privileged role — DDL needs an owner, and CREATE EXTENSION
  # genuinely requires superuser for untrusted extensions like pgvector. The entrypoint
  # uses MIGRATION_DATABASE_URL for `prisma migrate deploy` and nothing else.
  #
  # CHANGED 2026-08-21 (RDS cutover): host is now module.database.endpoint (RDS's own
  # "host:port" address) instead of the compose-network alias "postgres:5432". Deliberately
  # NOT switched to module.database.database_url (what envs/prod uses) — that output
  # constructs a URL for the MASTER `landfall` user only, and this environment's app tier
  # must keep connecting as the least-privilege `landfall_app` role (see the comment above)
  # for the same reason prod doesn't have this split: RLS only actually binds when the
  # connecting role is NOSUPERUSER — see the "Two roles, deliberately" comment above.
  database_url           = "postgresql://landfall_app:${random_password.app_db.result}@${module.database.endpoint}/landfall"
  migration_database_url = "postgresql://landfall:${random_password.postgres.result}@${module.database.endpoint}/landfall"
}

# ---- Secrets ----

# ---- AI spend guardrails (specs/20261010-cost-guardrails) ----
# Every limit becomes an SSM parameter (merged into module.secrets below), plus CloudWatch alarms on
# the Bedrock models. Nothing here changes behaviour until the core-api image that reads the
# parameters is deployed. Roll it out as docs/runbooks/ai-guardrails.md describes: target only the
# specific SSM parameters, diff the re-rendered .env, then restart with
# deploy/aws/scripts/staged-service-rollout.sh. Never an untargeted apply, and never the redeploy_compose
# target (CLAUDE.md, "AWS dev/prod Terraform applies"; the 2026-10-03 and 2026-09-05 incidents).
module "ai_guardrails" {
  source      = "../../modules/ai_guardrails"
  environment = "dev"
  alert_email = var.ai_spend_alert_email

  # specs/20261010-cost-guardrails (review S8): the alarms watch the model the app really invokes.
  bedrock_chat_model_id      = module.app_instance.bedrock_model_id
  bedrock_embedding_model_id = module.app_instance.bedrock_embedding_model_id
  # (review S1) the logs the guard writes its fail open markers to.
  app_log_groups = ["/landfall/dev/core-api", "/landfall/dev/background-worker", "/landfall/dev/trigger-ingest"]

  ai_enabled                      = var.ai_enabled
  ai_require_verified_email_since = var.ai_require_verified_email_since
  limits                          = var.ai_limits
  signup_blocked_email_domains    = var.signup_blocked_email_domains
  turnstile_secret_key            = var.turnstile_secret_key
  ai_price_table_json             = var.ai_price_table_json
}

module "secrets" {
  source      = "../../modules/secrets"
  environment = "dev"

  secrets = merge({
    AUTH_SESSION_SECRET   = var.auth_session_secret
    SMTP_HOST             = var.smtp_host
    SMTP_PORT             = var.smtp_port
    SMTP_USER             = var.smtp_user
    SMTP_PASSWORD         = var.smtp_password
    STRIPE_SECRET_KEY     = var.stripe_secret_key
    STRIPE_WEBHOOK_SECRET = var.stripe_webhook_secret
    AWS_ACCESS_KEY_ID     = var.sandbox_worker_aws_access_key_id
    AWS_SECRET_ACCESS_KEY = var.sandbox_worker_aws_secret_access_key
    PUBLIC_BASE_URL       = "https://api-dev.landfalls.ai"
    # 2026-10-03, operator decision: this environment IS production (there is no
    # separate dev environment, to save money), so the address it gives people is
    # app.landfalls.ai. Every link the API writes uses this value: invitations,
    # password resets, room links in pages and alerts, the connector's consent
    # screen, the links inside a second brain vault. It was dev.landfalls.ai
    # until then, which put a "dev" address in front of every invited person.
    WEB_BASE_URL = "https://app.landfalls.ai"
    # dev.landfalls.ai is the web CloudFront distribution's primary name and
    # still serves this SAME app (see `domain_name` below), so it stays an
    # allowed origin. Real production bug (2026-08-21), the other way round: a
    # user on the host that was NOT the web base was silently CORS-rejected on
    # login, because WEB_BASE_URL alone can only express one allowed web origin.
    # Additive, never a replacement for it.
    ADDITIONAL_CORS_ORIGINS = "https://dev.landfalls.ai"
    # 20261010-lab-observability: Beacon reads Loki and Prometheus on the observability instance, plain
    # http on a private address. A connection's own opt-in (allowPlainHttpPrivate) only counts when the
    # deployment lists the organization AND the range (libs/integrations/src/plain-http-private.ts), and
    # neither was ever listed, so every read of the self-monitoring stack failed. One organization, one
    # address: the observability instance (local.observability_private_ip), nothing wider.
    INTEGRATIONS_PRIVATE_HTTP_ORG_IDS = "9eabeb50-d7b7-47bc-881e-c1b4d463865b"
    INTEGRATIONS_PRIVATE_HTTP_CIDRS   = "${local.observability_private_ip}/32"
    # Backfilled 2026-08-21 — see variables.tf's own comment on these four.
    GITHUB_APP_ID             = var.github_app_id
    GITHUB_APP_PRIVATE_KEY    = var.github_app_private_key
    GITHUB_APP_WEBHOOK_SECRET = var.github_app_webhook_secret
    GITHUB_APP_SLUG           = var.github_app_slug
    # Dev is externally reachable (US1) but not yet open to reviewers generally —
    # gate magic-link sign-in to the operator's own address for now. Prod
    # deliberately has no equivalent (its whole purpose is real user signup).
    MAGIC_LINK_ALLOWED_EMAILS = "jhonny@landfalls.ai"

    # Feature 036 — points DemoSeedService's plantCtfFlags() call at the real
    # hosted LocalStack container. Deliberately DISTINCT env vars from
    # AWS_ENDPOINT_URL/AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY above, which are
    # sandbox-worker's own real, least-privilege AWS credentials (feature 002's
    # read-only telemetry adapters) — reusing those for a public, unauthenticated
    # LocalStack demo would both collide and silently repurpose real credentials.
    # Dummy LocalStack creds only, never real AWS creds.
    DEMO_AWS_ENDPOINT_URL      = "https://sandbox-dev.landfalls.ai"
    DEMO_AWS_ACCESS_KEY_ID     = "test"
    DEMO_AWS_SECRET_ACCESS_KEY = "test"
    FIRST_RUN_DEMO_ENABLED     = "true"

    # Feature 038 — usage-analytics pseudonym salt. Optional at the module level
    # (the secrets module drops empty-string values entirely, so core-api boots
    # fine without it — data-model.md §11); once set, treat it as PERMANENT —
    # rotating it re-pseudonymizes every user and severs funnel continuity.
    ANALYTICS_ID_SALT = var.analytics_id_salt

    # Feature 102 — SERVER-SIDE product analytics. core-api emits the events the
    # browser cannot be trusted to report: sign-in outcomes (the browser is
    # deliberately not told WHY a sign-in failed, so it could only ever chart
    # "rejected") and war-room activity folded from the timeline.
    #
    # The emitter is inert unless BOTH of these and ANALYTICS_ID_SALT are set,
    # which is what keeps local development and CI silent with no feature flag.
    # All three are empty here and live only in SSM (see variables.tf).
    PRODUCT_ANALYTICS_KEY  = var.product_analytics_key
    PRODUCT_ANALYTICS_HOST = var.product_analytics_host

    # Feature 040 — Landfall monitors its OWN infrastructure.
    #
    # ENABLED 2026-08-09: the OTel exporter noise loop the deploy/aws/README.md
    # runbook's step 3 named (~5 MB/day of export-failure stack traces) is
    # resolved (OTEL_TRACES_EXPORTER/OTEL_METRICS_EXPORTER=none, already in
    # docker-compose.yml.tftpl) and confirmed quiet on live dev core-api
    # (zero OTLP-related log lines sampled). The OTHER, larger noise source
    # found investigating landfall-dev-log-ingest-daily's 2026-08-09 firing —
    # OpenFGA's per-Check access log, ~29.5 MB of that day's ~35 MB total —
    # is fixed separately (issue #1099, OPENFGA_LOG_LEVEL=warn).
    #
    # SELFMON_ENABLED=false means SelfMonitoringModule registers no controller at
    # all, so POST /triggers/aws-sns does not exist (404, not 403) — this is also
    # the documented EMERGENCY STOP if the feature ever starts producing junk
    # mid-incident: flip back to "false" + redeploy core-api, no other change.
    #
    # SELFMON_SNS_TOPIC_ARN and SELFMON_ORG_SLUG are NOT secrets — they are plain
    # configuration. They ride in module.secrets purely because that is 035's one
    # delivery mechanism for container environment.
    SELFMON_ENABLED       = "true"
    SELFMON_SNS_TOPIC_ARN = data.terraform_remote_state.shared.outputs.sns_topic_arn
    SELFMON_ORG_SLUG      = var.selfmon_org_slug
    SELFMON_AWS_REGION    = var.aws_region

    # Feature 042 — the hosted MANAGER CONNECTOR (Claude mobile / Claude desktop
    # / ChatGPT mobile). SHIPPED OFF, and turning it on is a first-class task of
    # the feature rather than a follow-up: feature 030 built this surface,
    # merged it, and never enabled it anywhere, which is indistinguishable from
    # never having built it. `MCP_GATEWAY_ENABLED=false` means McpGatewayModule
    # mounts no controller, so /o/{slug}/mcp and the OAuth metadata do not exist
    # (404, not 403) — and that IS the documented emergency stop (FR-039).
    #
    # ⚠️ MCP_TOKEN_SECRET MUST DIFFER FROM AUTH_SESSION_SECRET. core-api REFUSES
    # TO BOOT otherwise when the gateway is enabled. The connector accepts
    # self-registered clients on a public endpoint; if its credential could be
    # confused with a platform session, one consent tap on an application anyone
    # could have registered would yield full API access. The distinct key is one
    # of the two mechanisms that prevents that (the other is the audience).
    # ENABLED 2026-08-01 on the operator's instruction. The three-client matrix
    # (US5, T059–T067) still needs a human with a phone; this makes that possible.
    #
    # MCP_TOKEN_SECRET is NOT here — it moved to `generated_values` below. This map is
    # filtered by value (`if v != ""`), and that filter must only ever see values known at
    # plan time. Once the secret became a generated `random_password` attribute rather than
    # a tfvar, putting it here made the whole for_each KEY SET unknown before apply:
    # "local.all_secrets will be known only after apply". The secrets module's own header
    # says exactly this, and reserves `generated_values` for the unfiltered case.
    MCP_GATEWAY_ENABLED = "true"
    # Customer federation (feature 043/104: own identity provider, domain
    # claims, SSO policy). The flag mounts the routes for the whole deployment;
    # WHICH organization may use them is the `sso` entitlement on its plan
    # (billing/entitlements.guard.ts): today only the `team` plan carries it,
    # so only the landfalls organization can configure a provider (operator
    # decision 2026-09-04). A starter organization gets the plan-upgrade
    # refusal, never a form that 404s.
    TENANT_IDP_ENABLED = "true"
    # ChatGPT capability aliases stay OFF until live verification (US5) shows
    # that client actually needs them — adding capability surface speculatively
    # is the opposite of what a public endpoint wants.
    MCP_CHATGPT_COMPAT = "false"

    # 2026-09-14 real voice adapters (specs/20260914-real-voice-adapters/plan.md) —
    # the war room's voice conversation, carried by a self-hosted LiveKit SFU
    # (module.app_instance's docker-compose.yml.tftpl `livekit` service). Both
    # default to the simulated token/mock engine in every OTHER environment (tests,
    # CI, the autopilot); this is the one place a real media credential is set.
    # LIVEKIT_API_SECRET is NOT here — it is a `random_password`, so it lives in
    # `generated_values` below for the same reason MCP_TOKEN_SECRET does (this map
    # is filtered by value, and that filter must only ever see plan-time-known
    # values).
    VOICE_MEDIA_PROVIDER = "livekit"
    # Caddyfile.tftpl's `/rtc/*` handle_path proxies this path to the livekit container's
    # signaling port with `/rtc` stripped, because livekit-client appends its own
    # `/rtc`, `/rtc/v1` and `/rtc/validate` to this URL's path; the actual media
    # (RTP over ICE) never crosses Caddy — it reaches the instance directly on the
    # ports network.aws_security_group.app_instance opens for exactly that.
    LIVEKIT_URL = "wss://api-dev.landfalls.ai/rtc"
    # core-api's own calls to LiveKit (Egress, the voice recording) go over the
    # compose network, never through Caddy: the server SDK drops LIVEKIT_URL's
    # `/rtc` path, so on the public URL it reached core-api's 404 instead of
    # LiveKit and no recording ever started (2026-09-27).
    LIVEKIT_API_URL = "http://livekit:7880"
    LIVEKIT_API_KEY = "landfall"

    # Feature 044 — Keycloak for LANDFALL STAFF ONLY. Empty strings when the
    # instance is disabled, and the secrets module DROPS empty values outright,
    # so `dev`'s parameter set is unchanged until the operator turns this on.
    #
    # KEYCLOAK_URL must carry the /auth path segment exactly ONCE. The realm issuer
    # is `<KEYCLOAK_URL>/realms/<KEYCLOAK_REALM>`
    # (libs/auth/src/token-verifier.ts's keycloakVerifyInput), and it must equal what
    # Keycloak actually stamps into tokens — Keycloak is built with
    # KC_HTTP_RELATIVE_PATH=/auth because Caddy proxies it as a PATH on the API host
    # rather than on a subdomain of its own.
    #
    # ⚠️ `local.keycloak_origin` ALREADY ENDS IN `/auth` — it has to, because Keycloak 26
    # derives its issuer from a full-URL KC_HOSTNAME and overrides the baked-in relative
    # path. Appending `/auth` here as well produced `.../auth/auth/realms/landfall`,
    # while Keycloak stamped `.../auth/realms/landfall`. Verification compares the two,
    # so Keycloak would have worked perfectly and had every token it issued refused —
    # the same silent mismatch fixed on 2026-08-01, reintroduced by the fix for it.
    #
    # An ABSENT KEYCLOAK_URL is a supported, first-class state (043 T004,
    # AppConfigService.keycloakOptional): it means "this environment has no
    # personnel branch", never a boot failure and never a fallback.
    KEYCLOAK_URL           = var.deploy_keycloak_instance ? local.keycloak_origin : ""
    KEYCLOAK_REALM         = var.deploy_keycloak_instance ? var.keycloak_realm : ""
    KEYCLOAK_CLIENT_ID     = var.deploy_keycloak_instance ? var.keycloak_client_id : ""
    KEYCLOAK_CLIENT_SECRET = var.deploy_keycloak_instance ? var.keycloak_client_secret : ""

    # Issue #306 / PR #352 — dev-only passwordless service-login for the onboarding-ux-auditor
    # routine. `DevServiceLoginModule.register()` also requires NODE_ENV != production (belt and
    # suspenders, unconditional here since `dev` never sets NODE_ENV=production).
    # DEV_SERVICE_LOGIN_TOKEN is NOT here — same "generated value, unfiltered map" reasoning as
    # MCP_TOKEN_SECRET above — see `generated_values` below.
    DEV_SERVICE_LOGIN_ENABLED        = "true"
    DEV_SERVICE_LOGIN_ALLOWED_EMAILS = var.dev_service_login_allowed_emails
    },
    # specs/20261010-cost-guardrails: every AI spend limit and the kill switch, as one map from
    # modules/ai_guardrails. Merged here, not into generated_values, because an unset limit is an
    # empty string and only THIS map drops empty values (SSM refuses an empty parameter).
    module.ai_guardrails.ssm_values,
  )

  generated_values = {
    DATABASE_URL = local.database_url
    # Read by core-api-entrypoint.sh for `prisma migrate deploy` only — never by the app.
    MIGRATION_DATABASE_URL = local.migration_database_url
    APP_DB_PASSWORD        = random_password.app_db.result
    POSTGRES_PASSWORD      = random_password.postgres.result
    # Feature 042's connector token-signing key. Generated, so it belongs in this
    # (deliberately unfiltered) map rather than in `secrets` — see the note there. The tfvar
    # still wins when an operator pins a specific value.
    MCP_TOKEN_SECRET = var.mcp_token_secret != "" ? var.mcp_token_secret : random_password.mcp_token_secret.result
    # Feature 046 — signs the short-lived tokens widgets present to /widget-data.
    WIDGET_TOKEN_SECRET = random_password.widget_token_secret.result
    # 20260822-124217-grafana (research.md R11) — Grafana's own admin password, read by
    # docker-compose.yml.tftpl's grafana service via $${GRAFANA_ADMIN_PASSWORD} compose
    # interpolation. This is Grafana's OWN credential, not a Landfall one — it never leaves this
    # single environment variable read by that one service block.
    GRAFANA_ADMIN_PASSWORD = random_password.grafana_admin.result
    # Issue #306 / PR #352's dev-only service-login token — see random_password.dev_service_login_token
    # above for why this is generated rather than a plain tfvar.
    DEV_SERVICE_LOGIN_TOKEN = var.dev_service_login_token != "" ? var.dev_service_login_token : random_password.dev_service_login_token.result
    # CHANGED 2026-08-21: was the literal "redis://redis:6379" compose-network address — now
    # ElastiCache's own address (modules/cache). No credentials in this URL; see that module's
    # redis_url output comment for why (parity with the container it replaces, not a new gap).
    REDIS_URL       = module.cache.redis_url
    NATS_URL        = "nats://nats:4222"
    OPENFGA_API_URL = "http://openfga:8080"
    # See VOICE_MEDIA_PROVIDER's comment above — generated because it's a
    # random_password attribute, unknown before apply.
    LIVEKIT_API_SECRET = random_password.livekit_api_secret.result
  }
}

# ---- Centralized log collection (feature 039 — research.md Decisions 2, 3/4, 6) ----
# keycloak NO (035 Decision 0), localstack NEVER (FR-001 — the module's own validation block
# rejects it if ever added by mistake). postgres/redis DROPPED 2026-08-21 (RDS/ElastiCache
# cutover, see module.database/module.cache above) — CloudWatch collection only ever applied to
# the CONTAINERS; RDS/ElastiCache ship no logs into these groups regardless, so keeping them
# listed would just retain two permanently-empty log groups.

module "logging" {
  source = "../../modules/logging"

  environment = "dev"
  services = [
    "core-api", "sandbox-worker", "openfga",
    "caddy", "nats",
    # 20260824-otel-collector (T008): the awslogs driver's `awslogs-create-group: "false"`
    # (docker-compose.yml.tftpl's own `x-logopts` anchor) means these MUST already exist as
    # Terraform-managed groups before the containers can start at all — an omission here is not
    # cosmetic, it is a container that never comes up. "alertmanager" joins in US3 (T051/T052).
    "otel-collector", "prometheus", "alertmanager",
    # 20260821-160438-loki (T010, research.md R9 — corrected from the plan's original "no new
    # variables expected"): same non-negotiable requirement. Omitting these means loki/promtail
    # crash-loop on startup and the whole feature is inert.
    "loki", "promtail",
    # 20260822-124217-grafana (T010, research.md R9) — same non-negotiable requirement.
    "grafana",
    # 20260825-service-extraction-roadmap (T014/T023/T028): the three extracted
    # services. Same non-negotiable requirement as the entries above —
    # `awslogs-create-group: "false"` means a missing group is a container that
    # never starts, not a cosmetic gap.
    "background-worker", "trigger-ingest", "realtime-gateway",
  ]
  retention_days = {
    default = 7 # application tier — 035 Decision 5 already treats dev as disposable
    caddy   = 3 # edge/infra tier — volume, not value (mostly bot-scan noise)
    nats    = 3
    # Observability's own telemetry-about-telemetry is the same "volume, not value" tier as
    # caddy/nats above — the Collector's/Prometheus's/Alertmanager's own operational logs are
    # useful for a few days of debugging, not a durable record.
    "otel-collector" = 3
    prometheus       = 3
    alertmanager     = 3
    # 20260821-160438-loki (T010, research.md R9/R12) — same "volume, not value" tier; doubles
    # CloudWatch cost for telemetry-about-telemetry if left at the 7-day default.
    loki     = 3
    promtail = 3
    # 20260822-124217-grafana (T010, research.md R9) — same "volume, not value" tier; the senior
    # design review caught this as a real gap (services entry alone is not enough — the 7-day
    # default still applies without a matching retention_days entry).
    grafana = 3
  }
  daily_ingest_alarm_bytes = 35651584 # 34 MB/day — 1 GB/month allocation (research.md Decision 6)
  sns_topic_arn            = data.terraform_remote_state.shared.outputs.sns_topic_arn
  aws_region               = var.aws_region
}

# ---- Datadog log forwarding (default OFF) ----
#
# Ships the SAME groups module.logging just declared onwards to Datadog, so the `datadog` source in
# libs/signals/ reads this environment's real telemetry. `log_group_names` is passed straight from
# that module rather than re-listed here — the two sets are then equal by construction, and the
# localstack exclusion module.logging enforces (attacker-controlled volume, FR-001) is inherited
# rather than re-derived and possibly re-derived wrongly.
#
# Enabling this does NOT change CloudWatch: same groups, same retention, same feature-039 ingest
# alarm. Datadog becomes an additional reader. Setting the flag back to false removes the Forwarder
# and every subscription filter and returns the account to its prior state.

# Deliberately NOT written through module.secrets, and deliberately NOT under /landfall/dev/.
#
# render-env.sh.tftpl turns EVERY /landfall/dev/* parameter into a line of core-api's .env. A
# Datadog API key placed there would become a process-wide container credential that nothing reads
# — feature 046 removed exactly that (AppConfigService.datadog), because one process-wide key is
# how organization A ends up reading organization B's telemetry. Landfall's own Datadog connection
# is per-organization data in integration_configs like every customer's, resolved by
# TenantCredentialResolver; this parameter belongs to the Forwarder Lambda alone.
#
# /landfall/infra/dev/* is outside both the instance role's grant (modules/secrets scopes it to
# /landfall/dev and /landfall/dev/*) and render-env.sh's --path, so the app tier can neither read
# it nor accidentally inherit it.
resource "aws_ssm_parameter" "datadog_api_key" {
  count = var.enable_datadog ? 1 : 0

  name  = "/landfall/infra/dev/DATADOG_API_KEY"
  type  = "SecureString"
  value = var.datadog_api_key

  tags = {
    environment = "dev"
    project     = "landfall"
  }
}

module "datadog_logs" {
  count  = var.enable_datadog ? 1 : 0
  source = "../../modules/datadog_logs"

  environment     = "dev"
  log_group_names = module.logging.log_group_names

  dd_site = var.datadog_site
  # By reference, never by value — the Forwarder's own role is granted ssm:GetParameter on this one
  # parameter and reads it at runtime, so the module needs no `datadog` provider.
  dd_api_key_ssm_parameter_name = one(aws_ssm_parameter.datadog_api_key[*].name)

  # dev is disposable (035 Decision 5) — match modules/logging's own application-tier retention
  # rather than inheriting the upstream module's 90-day default.
  forwarder_log_retention_days = 7

  # CloudTrail is delivered to S3, not to a log group, so it rides an object-created notification
  # instead of a subscription filter. The bucket belongs to envs/shared (modules/audit); it is
  # looked up rather than hardcoded, so a rename there fails loudly here instead of silently
  # collecting nothing.
  cloudtrail_bucket_name = data.aws_s3_bucket.cloudtrail.bucket
}

# The trail bucket lives in envs/shared's state. Reading it as a data source rather than adding a
# shared output keeps the dependency one-directional (dev reads shared, never the reverse) and
# avoids an apply on shared purely to expose a name.
data "aws_s3_bucket" "cloudtrail" {
  bucket = "landfall-cloudtrail-${data.aws_caller_identity.current.account_id}"
}

data "aws_caller_identity" "current" {}

# ---- Datadog AWS metrics integration (default OFF, same flag) ----
#
# The metrics half: Datadog assumes a read-only role and polls CloudWatch. Separate module because
# this one genuinely needs the `datadog` provider and an application key, where log shipping does
# not. Scoped to one region and an explicit namespace list — `include_all` regions on a
# single-region account is a bill for nothing.
module "datadog_aws_integration" {
  count  = var.enable_datadog ? 1 : 0
  source = "../../modules/datadog_aws_integration"

  environment    = "dev"
  aws_account_id = data.aws_caller_identity.current.account_id
  regions        = [var.aws_region]

  # Tells Datadog that logs arriving from this Lambda belong to this AWS account.
  forwarder_lambda_arns = [module.datadog_logs[0].forwarder_arn]
}

# ---- App instance (no Keycloak, t4g.small — research.md Decisions 0/1) ----

module "app_instance" {
  source = "../../modules/app_instance"

  environment   = "dev"
  repo_root     = local.repo_root
  instance_type = "t4g.small"
  # Pinned 2026-08-07 — modules/app_instance/variables.tf's ami_id comment has the refresh command.
  # CORRECTED same day: the first pin (ami-09bbc4bc7a0b3faaf) was al2023-ami-**minimal**-...,
  # which does NOT ship the SSM Agent preinstalled (unlike the standard AL2023 AMI) — the naive
  # `sort_by(&CreationDate)[-1]` picked whichever variant happened to publish most recently, and
  # this time that was minimal. Consequence, observed live: the replaced instance never
  # registered with SSM, so the redeploy_compose provisioner's DB-password-sync step (which runs
  # over SSM, see main.tf's random_password.app_db comment) never ran, and core-api crash-looped
  # on "Authentication failed... for landfall_app" — its DATABASE_URL held the real generated
  # password while the role itself still had whatever the migration set at creation. Re-pinned to
  # the STANDARD variant (name matches `al2023-ami-2023*-arm64`, no `-minimal-` segment).
  ami_id = "ami-09317ccfac89b432d"
  # CHANGED 2026-08-21: both flipped false/true for the RDS/ElastiCache cutover (module.database
  # / module.cache above) — this instance no longer runs either container. Confirmed this is an
  # IN-PLACE redeploy via null_resource.redeploy_compose, not an instance replace: neither flag
  # feeds user_data_replace_on_change (main.tf's docker_compose_full templatefile() call is the
  # only place either variable is consumed), so the AMI/EBS root disk this instance already has
  # is untouched by this change.
  containerized_db  = false
  use_managed_cache = true
  # 2026-09-20 (specs/20260919-voice-passive-presence): the bare `host:port` LiveKit's
  # REDIS_HOST env var and Egress's config-body need — module.cache's own redis_url output
  # is a full `redis://...` URL (core-api's REDIS_URL shape), not this shape, and this
  # module has no direct dependency on module.cache to compute it itself.
  redis_host_port = "${module.cache.endpoint}:${module.cache.port}"
  # Dev keeps the landfall_app/landfall least-privilege role split even on RDS (RLS enforcement
  # — see the "Two roles, deliberately" comment above; prod does NOT set this, since prod
  # connects as the master user directly and has nothing to rotate). See
  # rotate_rds_app_role's own doc comment in modules/app_instance/variables.tf for why RDS needs
  # its own rotation step distinct from the containerized case's redeploy_postgres_bootstrap.
  rotate_rds_app_role = true
  subnet_id           = module.network.public_subnet_id
  security_group_id   = module.network.app_instance_security_group_id

  # 20260824-otel-collector (US3, FR-008b) — see envs/dev/variables.tf's own comment on this
  # variable for the two-step bootstrap (issue the secret via the API, then set this and re-apply).
  # 20260825 US7: alertmanager (and its webhook secret) live on the observability
  # instance now — see module "observability" below. These two literals are the
  # app side of that split, built from local.observability_private_ip so no
  # module cycle forms (the observability module depends on THIS module's
  # computed private_ip for its scrape targets).
  otel_collector_endpoint = "http://${local.observability_private_ip}:4318"
  loki_push_url           = "http://${local.observability_private_ip}:3100"

  # Feature 044. `deploy_keycloak` stays FALSE — dev's app instance is a t4g.small with roughly
  # 426 MB free across ten containers, which is why Keycloak got its own box in the first place.
  # `keycloak_upstream` is the separate instance's fixed private address; the two are mutually
  # exclusive and modules/app_instance fails the plan if both are set.
  deploy_keycloak   = false
  keycloak_upstream = var.deploy_keycloak_instance ? "${local.keycloak_private_ip}:8080" : ""
  keycloak_hostname = var.deploy_keycloak_instance ? local.keycloak_origin : ""
  # Hard false since the RDS cutover: there is no Postgres container on this instance to
  # expose, and the module's own precondition fails the plan if this is set while
  # containerized_db = false. Keycloak reaches its database on RDS directly (see
  # module "keycloak" above), so enabling Keycloak no longer touches this instance's
  # user_data at all — i.e. no instance replacement on enablement, unlike the original
  # feature-044 shape.
  expose_postgres_port     = false
  extra_security_group_ids = module.network.app_extra_security_group_ids

  secrets_read_policy_json = module.secrets.read_only_policy_json
  # Names + versions of every SSM parameter, so a changed secret actually redeploys. See the
  # variable's own description for what silently broke without it.
  env_config_version = sha256(jsonencode(module.secrets.parameter_versions))
  api_domain         = "api-dev.landfalls.ai"
  # Feature 092: the stable address the published CLI targets, served by the same site block.
  # APPLY module.dns_record_api_stable FIRST and confirm `api.landfalls.ai` resolves; ACME
  # HTTP-01 validation fails for the whole block if any name here does not resolve yet.
  api_domain_aliases     = ["api.landfalls.ai"]
  sandbox_domain         = "sandbox-dev.landfalls.ai" # feature 036 — first-run guided demo's hosted LocalStack
  aws_region             = var.aws_region
  log_group_prefix       = module.logging.log_group_prefix  # feature 039
  logs_write_policy_json = module.logging.write_policy_json # feature 039
}

# ---- Feature 092: the stable, environment-neutral public addresses ----
#
# `app.` / `api.` / `docs.landfalls.ai` are the addresses the PUBLISHED CLI hardcodes, and
# they deliberately name no environment. Two decisions, both recorded in
# specs/092-cli-instance-address/spec.md:
#
#   Q1 (option A): the shipped CLI must not hardcode an environment's name, because the value
#   ships inside every customer's installed copy and can only be changed by cutting a release
#   AND having every user upgrade. Environment-neutral names make a future repoint a DNS
#   change instead.
#
#   Q2 (PROMOTE): this environment IS production. The `*-dev` names below are retained as
#   legacy aliases, not withdrawn (FR-015), so nothing already pointing at them breaks.
#   NOTE the deliberate non-change: no resource is renamed. This directory stays `envs/dev`
#   and every resource keeps its `landfall-dev-*` name. Renaming buckets and ECR repositories
#   is a destructive migration delivering nothing a customer can see; promotion is about what
#   this environment is FOR and what address it answers on. See the spec's "What promote does
#   NOT mean".
#
# Ordering matters for `api.` specifically and is enforced by the task list: the A record must
# resolve BEFORE Caddy is asked to serve the name, because Caddy obtains its certificate over
# HTTP-01, which cannot validate a hostname that does not resolve.

# ---- Static site: web only (dev has no landing page — FR-003) ----

module "static_site_web" {
  source      = "../../modules/static_site"
  environment = "dev"
  site_name   = "web"
  domain_name = "dev.landfalls.ai"
  # Feature 092: the stable address the CLI sends a browser to for sign-in. The module
  # threads every alias through the ACM SANs, the CloudFront aliases AND one Route53 record
  # per alias, so this single entry is the whole change (same mechanism already carrying
  # `www.landfalls.ai` on marketing).
  additional_aliases = ["app.landfalls.ai"]
  route53_zone_id    = data.terraform_remote_state.shared.outputs.zone_id
}

# ---- Static site: public docs (apps/docs) ----
#
# Unlike marketing (prod-only, FR-003), the docs site is deployed here on dev because dev is
# where real traffic actually lands today — prod's Terraform is written but not yet applied
# (see envs/prod's own header). Same reusable static_site module as web/marketing.
module "static_site_docs" {
  source      = "../../modules/static_site"
  environment = "dev"
  site_name   = "docs"
  domain_name = "docs-dev.landfalls.ai"
  # Feature 092: the address the CLI prints in failure messages, and the one the docs site's
  # own canonical/social-card metadata moves onto once this resolves.
  additional_aliases = ["docs.landfalls.ai"]
  route53_zone_id    = data.terraform_remote_state.shared.outputs.zone_id
}

# ---- Static site: Landfall Edge distribution (apps/edge) ----
#
# Landfall Edge T138 / FR-041, FR-048. Not a website: this is the download and
# update origin an MDM points at. It serves, from one bucket behind one
# distribution:
#
#   LandfallEdge-<version>.pkg   the signed, notarized MDM installer
#   manifest.plist               the ManifestURL an MDM's InstallEnterpriseApplication fetches
#   version-manifest.json        the single source of truth for "current"
#                                (apps/edge/build/version-manifest.json)
#   appcast.xml                  Sparkle 2 — unmanaged/BYO machines only
#   *.mobileconfig               the two MDM configuration profiles
#
# WHY ITS OWN INSTANTIATION rather than a path under docs or web: an MDM fetches
# these unauthenticated, from a whole fleet, on a schedule, and the cache
# behaviour a package download wants is not the one a SPA wants. A separate
# distribution also means a bad deploy here cannot take the app or the docs down.
#
# ⚠️ THE TRAP THIS REPO HAS ALREADY PAID FOR ONCE. CLAUDE.md records that the
# marketing site shipped gated behind MARKETING_DEPLOY_ENABLED until the deploy
# role's S3/CloudFront grant was actually applied — the bucket and distribution
# existed and the pipeline that was supposed to publish to them could not. The
# grant is added to module.deploy_role below IN THE SAME CHANGE for exactly that
# reason.
#
# Apply with `terraform apply -target=module.static_site_edge_dl -target=module.deploy_role`,
# after a `terraform plan` confirming the plan touches ONLY those two: per
# deploy/aws/README.md and CLAUDE.md, an untargeted apply re-runs a local Docker
# build and ECR push whenever app_source_revision has drifted from state, which
# it has after almost any merge to dev.
module "static_site_edge_dl" {
  source      = "../../modules/static_site"
  environment = "dev"
  site_name   = "edge-dl"
  # Environment-NEUTRAL, unlike dev.landfalls.ai / docs-dev.landfalls.ai. This
  # URL is baked into MDM configuration on every managed machine in a customer's
  # fleet; a name a later promotion would change is a name that strands them.
  domain_name     = "edge-dl.landfalls.ai"
  route53_zone_id = data.terraform_remote_state.shared.outputs.zone_id
}

# ---- DNS record for the API (points at the app instance's stable Elastic IP) ----

module "dns_record_api" {
  source       = "../../modules/dns/record"
  zone_id      = data.terraform_remote_state.shared.outputs.zone_id
  name         = "api-dev.landfalls.ai"
  ipv4_address = module.app_instance.public_ip
}

# Feature 092: the stable, environment-neutral API address the published CLI targets.
#
# APPLY THIS BEFORE the Caddy change that serves the name (T009 gates T010). Caddy obtains
# its TLS certificate from Let's Encrypt over HTTP-01, which validates by being reached AT
# the hostname — so the name must already resolve to this instance, or every issuance attempt
# fails and burns rate limit. Same module, same Elastic IP, as the `api-dev` record above.
module "dns_record_api_stable" {
  source       = "../../modules/dns/record"
  zone_id      = data.terraform_remote_state.shared.outputs.zone_id
  name         = "api.landfalls.ai"
  ipv4_address = module.app_instance.public_ip
}

# ---- DNS record for the hosted sandbox LocalStack (feature 036) ----

module "dns_record_sandbox" {
  source       = "../../modules/dns/record"
  zone_id      = data.terraform_remote_state.shared.outputs.zone_id
  name         = "sandbox-dev.landfalls.ai"
  ipv4_address = module.app_instance.public_ip
}

# ---- GitHub Actions -> AWS deploy role (OIDC) ----
#
# The lightweight redeploy pipeline (.github/workflows/deploy-aws-dev.yml): pushing to the `dev`
# BRANCH lets that workflow assume this role and (a) build+push new images to ECR, (b) roll them
# out to THIS instance over SSM, (c) sync apps/web's build to S3/CloudFront. It cannot run
# `terraform apply` and cannot touch anything this policy doesn't name — see modules/deploy_role's
# own header comment for why that split exists.
#
# CHANGED 2026-08-05 (git-flow migration): was `refs/tags/dev` — deploying meant force-moving a
# tag, a deliberate action separate from merging. Landfall moved to a real `dev` branch instead
# (PRs target `dev`; merging IS deploying). `deploy_ref` must match `deploy-aws-dev.yml`'s trigger
# ref exactly — this apply must land BEFORE that workflow's `on.push.branches` is switched from
# `tags: ['dev']` to `branches: ['dev']`, or the first real merge to `dev` fails at
# AssumeRoleWithWebIdentity (access denied on a `ref:refs/heads/dev` token this trust policy
# doesn't yet recognize) rather than at the build step.
module "deploy_role" {
  source = "../../modules/deploy_role"

  environment              = "dev"
  github_oidc_provider_arn = data.terraform_remote_state.shared.outputs.github_oidc_provider_arn
  github_repo              = "landfalls-ai/landfall"
  # This account's GitHub OIDC subject-claim customization embeds these — see
  # modules/deploy_role/variables.tf's github_owner_id/github_repository_id comment.
  #
  # CHANGED 2026-08-07 (repo transfer pickjonathan/landfall -> landfalls-ai/landfall): the repo's
  # own numeric id is stable across a transfer (confirmed: `gh api repos/landfalls-ai/landfall
  # --jq .id` still returns 1307951356) but the OWNER id necessarily changes — ownership moved from
  # a user account (pickjonathan, 6555558) to a distinct organization account (landfalls-ai,
  # confirmed via `gh api orgs/landfalls-ai --jq .id`). Every push to `dev` since the transfer had
  # been failing at AssumeRoleWithWebIdentity for exactly this reason — the trust policy still named
  # the old owner id, so no token minted for the new repo location matched it.
  github_owner_id            = "312629358"
  github_repository_id       = "1307951356"
  deploy_ref                 = "refs/heads/dev"
  aws_region                 = var.aws_region
  instance_id                = module.app_instance.instance_id
  cloudfront_distribution_id = module.static_site_web.distribution_id
  ecr_repository_arns        = values(module.app_instance.ecr_repository_arns)
  web_bucket_arn             = module.static_site_web.bucket_arn

  docs_bucket_arn                 = module.static_site_docs.bucket_arn
  docs_cloudfront_distribution_id = module.static_site_docs.distribution_id

  # Landfall Edge's download/update origin (T138). Applied in the SAME change as
  # the bucket above — see that module's comment for the marketing-site trap this
  # avoids repeating.
  edge_bucket_arn                 = module.static_site_edge_dl.bucket_arn
  edge_cloudfront_distribution_id = module.static_site_edge_dl.distribution_id

  # The apex marketing site (landfalls.ai). LITERALS, not module outputs: the
  # bucket + distribution live in envs/prod's static_site_marketing, but the
  # dev pipeline is the only one that deploys anything today, so it owns the
  # marketing deploy too (deploy-aws-dev.yml's deploy-marketing job). Apply
  # with `terraform apply -target=module.deploy_role` — plan first and confirm
  # only IAM changes, per deploy/aws/README.md's warning about untargeted
  # applies triggering a local image build.
  marketing_bucket_arn                 = "arn:aws:s3:::landfall-prod-marketing"
  marketing_cloudfront_distribution_id = "E2LSI569YJTAJO"
}

# ---- Budget Action: stop dev's instance at 100% of the shared $200 budget ----

module "budget_action" {
  source          = "../../modules/budget/action"
  environment     = "dev"
  budget_name     = data.terraform_remote_state.shared.outputs.budget_name
  sns_topic_arn   = data.terraform_remote_state.shared.outputs.sns_topic_arn
  ec2_instance_id = module.app_instance.instance_id
  # CHANGED 2026-08-21: dev now has an RDS instance (module.database above) — mirrors
  # envs/prod/main.tf's identical two lines exactly. NOTE this budget action has no
  # ElastiCache equivalent: unlike EC2/RDS, ElastiCache clusters have no stop/start operation at
  # all (AWS_SSM has no STOP_ELASTICACHE_INSTANCES action_sub_type) — only delete, which is not
  # an analogous "pause spend, resume later" safety action, so it is deliberately not wired here.
  rds_instance_id = module.database.instance_id
  manage_rds      = true

  # Feature 092, FR-016. This instance now serves customers at api.landfalls.ai,
  # and the operator promoted this environment to production (spec Q2). An
  # AUTOMATIC stop here is no longer a cost guard, it is an unattended
  # production outage: spend crosses a line, compute stops, every customer's CLI
  # and war room goes dark, and the first anyone hears of it is the outage.
  #
  # MANUAL keeps the entire guardrail — the threshold, the alert, the prepared
  # stop action — and removes only the part that acts without a human. Raising
  # the dollar ceiling was considered and rejected: it moves the cliff rather
  # than removing it, and FR-016 requires that the breaker not be ABLE to stop
  # production silently, not merely that it be less likely to.
  approval_model = "MANUAL"
}


# ---- 20260825-service-extraction-roadmap US7: the dedicated observability instance ----
# The otel-collector/prometheus/alertmanager/loki/grafana stack, moved off the app instance
# (operator directive; modules/observability's header carries the full rationale). promtail
# stays on the app instance and pushes here. The five services keep their module.logging
# groups — only the writing instance changed.
module "observability" {
  source = "../../modules/observability"

  environment       = "dev"
  subnet_id         = module.network.public_subnet_id
  private_ip        = local.observability_private_ip
  security_group_id = module.network.observability_security_group_id
  aws_region        = var.aws_region

  # One dependency direction only: this module consumes the app instance's
  # computed private IP (Prometheus scrape targets); the app instance names
  # OUR address via local.observability_private_ip, never via this module.
  app_private_ip = module.app_instance.private_ip

  # Operator directive 2026-08-25: `api.`, never `api-dev.` — both alias the
  # same Caddy site (feature 092's api_domain_aliases), api. is canonical
  # (same reasoning as local.keycloak_origin above).
  api_origin                  = "https://api.landfalls.ai"
  alertmanager_webhook_secret = var.alertmanager_webhook_secret

  grafana_admin_password = random_password.grafana_admin.result

  log_group_prefix       = module.logging.log_group_prefix
  logs_write_policy_json = module.logging.write_policy_json
}
