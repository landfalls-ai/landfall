# Prod root — reached via the public landing page (which also links to the app's own directly-
# reachable URL), Keycloak included, t4g.medium, RDS Postgres (research.md Decisions 0/1/5;
# spec.md User Story 2).

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      project     = "landfall"
      managedBy   = "terraform"
      environment = "prod"
    }
  }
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
  source      = "../../modules/network"
  environment = "prod"
}

# ---- Database: RDS (encrypted, automated backups — research.md Decisions 5/10) ----

resource "random_password" "rds_master" {
  length  = 32
  special = false
}

module "database" {
  source                     = "../../modules/database"
  environment                = "prod"
  use_managed_db             = true
  private_subnet_ids         = module.network.private_subnet_ids
  database_security_group_id = module.network.database_security_group_id
  master_password            = random_password.rds_master.result
}

resource "random_password" "keycloak_admin" {
  length  = 24
  special = false
}

locals {
  keycloak_db_jdbc_url = "jdbc:postgresql://${module.database.endpoint}/landfall"
}

# ---- Secrets ----

# ---- AI spend guardrails (specs/20261010-cost-guardrails): see envs/dev for the full note ----
module "ai_guardrails" {
  source      = "../../modules/ai_guardrails"
  environment = "prod"
  alert_email = var.ai_spend_alert_email

  # specs/20261010-cost-guardrails (review S8): the alarms watch the model the app really invokes.
  bedrock_chat_model_id      = module.app_instance.bedrock_model_id
  bedrock_embedding_model_id = module.app_instance.bedrock_embedding_model_id
  # (review S1) the logs the guard writes its fail open markers to.
  app_log_groups = ["/landfall/prod/core-api", "/landfall/prod/background-worker", "/landfall/prod/trigger-ingest"]

  ai_enabled                      = var.ai_enabled
  ai_require_verified_email_since = var.ai_require_verified_email_since
  limits                          = var.ai_limits
  signup_blocked_email_domains    = var.signup_blocked_email_domains
  turnstile_secret_key            = var.turnstile_secret_key
  ai_price_table_json             = var.ai_price_table_json
}

module "secrets" {
  source      = "../../modules/secrets"
  environment = "prod"

  secrets = merge({
    AUTH_SESSION_SECRET    = var.auth_session_secret
    SMTP_HOST              = var.smtp_host
    SMTP_PORT              = var.smtp_port
    SMTP_USER              = var.smtp_user
    SMTP_PASSWORD          = var.smtp_password
    STRIPE_SECRET_KEY      = var.stripe_secret_key
    STRIPE_WEBHOOK_SECRET  = var.stripe_webhook_secret
    AWS_ACCESS_KEY_ID      = var.sandbox_worker_aws_access_key_id
    AWS_SECRET_ACCESS_KEY  = var.sandbox_worker_aws_secret_access_key
    PUBLIC_BASE_URL        = "https://api.landfalls.ai"
    WEB_BASE_URL           = "https://app.landfalls.ai"
    KEYCLOAK_CLIENT_SECRET = var.keycloak_client_secret
    KEYCLOAK_REALM         = var.keycloak_realm
    KEYCLOAK_CLIENT_ID     = var.keycloak_client_id

    # Feature 038 — usage-analytics pseudonym salt. Optional (the secrets module
    # drops empty-string values); once set, treat as PERMANENT — rotating it
    # re-pseudonymizes every user and severs funnel continuity.
    ANALYTICS_ID_SALT = var.analytics_id_salt

    # Feature 040 — self-monitoring. SHIPPED OFF, and WRITTEN BUT UNAPPLIED:
    # envs/prod has never been applied at all (deploy/aws/README.md "Status").
    # prod's log-ingest alarm threshold is the one feature 039's own research
    # flagged as sitting at ~77% of estimate and needing re-measurement, so this
    # must stay false until that is re-tuned against a real prod baseline —
    # otherwise the first self-monitoring incident in prod is a junk one.
    SELFMON_ENABLED       = "false"
    SELFMON_SNS_TOPIC_ARN = data.terraform_remote_state.shared.outputs.sns_topic_arn
    SELFMON_ORG_SLUG      = var.selfmon_org_slug
    SELFMON_AWS_REGION    = var.aws_region
    },
    # specs/20261010-cost-guardrails: every AI spend limit and the kill switch (see envs/dev).
    module.ai_guardrails.ssm_values,
  )

  generated_values = {
    DATABASE_URL         = module.database.database_url
    REDIS_URL            = "redis://redis:6379"
    NATS_URL             = "nats://nats:4222"
    OPENFGA_API_URL      = "http://openfga:8080"
    KEYCLOAK_DB_JDBC_URL = local.keycloak_db_jdbc_url
    # Feature 044 — this used to be "http://keycloak:8080", the container's INTERNAL address.
    # That is a token-verification bug, not a style preference: `keycloakVerifyInput` builds the
    # expected issuer as `<KEYCLOAK_URL>/realms/<realm>` and compares it to the `iss` Keycloak
    # actually stamps, which is derived from KC_HOSTNAME — the public origin. The two never
    # matched, so every Keycloak token would have been refused as an unrecognized issuer. The
    # /auth suffix is Keycloak's KC_HTTP_RELATIVE_PATH; see the Caddyfile's /auth/* handler.
    KEYCLOAK_URL            = "https://api.landfalls.ai/auth"
    KEYCLOAK_ADMIN_USER     = "admin"
    KEYCLOAK_ADMIN_PASSWORD = random_password.keycloak_admin.result
    # Consumed by docker-compose.yml.tftpl's keycloak service. Previously absent entirely: the
    # Fly-targeted image derived them from a `postgres://` URI that nothing here ever set.
    KEYCLOAK_DB_USERNAME = "landfall"
    KEYCLOAK_DB_PASSWORD = random_password.rds_master.result
  }
}

# ---- Centralized log collection (feature 039 — research.md Decisions 2, 3/4, 6) ----
# postgres NO (RDS, not containerized — 035 Decision 5), keycloak YES (035 Decision 0). No
# localstack sandbox exists in prod at all (feature 036 dev-only).
# NOTE: prod has never been applied (see README's "Status") — this module ships written but
# unverified, exactly like the rest of envs/prod (task T038).

module "logging" {
  source = "../../modules/logging"

  environment = "prod"
  services = [
    "core-api", "sandbox-worker", "openfga",
    "keycloak", "caddy", "nats", "redis",
  ]
  retention_days = {
    default = 14 # application tier — a full detect -> investigate -> postmortem cycle
    caddy   = 7  # edge/infra tier
    nats    = 7
    redis   = 7
  }
  daily_ingest_alarm_bytes = 104857600 # 100 MB/day — 3 GB/month allocation (research.md Decision 6)
  sns_topic_arn            = data.terraform_remote_state.shared.outputs.sns_topic_arn
  aws_region               = var.aws_region
}

# ---- App instance (Keycloak included, t4g.medium — research.md Decisions 0/1) ----

module "app_instance" {
  source = "../../modules/app_instance"

  environment   = "prod"
  repo_root     = local.repo_root
  instance_type = "t4g.medium"
  # Pinned 2026-08-07, same value as dev at the time — modules/app_instance/variables.tf's ami_id
  # comment has the refresh command (and its warning about the Minimal AMI variant, which caused
  # a real live SSM-registration failure on dev the same day — this value was corrected to match).
  # Re-verify before this env is ever actually applied (unverified against real infrastructure,
  # like the rest of this root — see the note below).
  ami_id                   = "ami-09317ccfac89b432d"
  deploy_keycloak          = true
  containerized_db         = false
  subnet_id                = module.network.public_subnet_id
  security_group_id        = module.network.app_instance_security_group_id
  secrets_read_policy_json = module.secrets.read_only_policy_json
  api_domain               = "api.landfalls.ai"
  keycloak_hostname        = "api.landfalls.ai" # served at api.landfalls.ai/auth/* — Caddyfile.tftpl

  # Feature 044, for consistency with `dev` — but NOT the same choice. Prod runs Keycloak as a
  # container on its own t4g.medium (`deploy_keycloak = true` above), which has the headroom
  # `dev`'s t4g.small does not, and its database is RDS rather than a container. So there is no
  # separate instance here and nothing to expose: `keycloak_upstream` stays empty (Caddy uses the
  # in-compose `keycloak:8080`) and `expose_postgres_port` stays false.
  #
  # ⚠️ envs/prod HAS NEVER BEEN APPLIED (deploy/aws/README.md "Status"). These lines are written
  # and validated, not verified against real infrastructure — like the rest of this root.
  keycloak_upstream        = ""
  expose_postgres_port     = false
  extra_security_group_ids = module.network.app_extra_security_group_ids
  aws_region               = var.aws_region
  log_group_prefix         = module.logging.log_group_prefix # feature 039
  # 20260825-service-extraction-roadmap US7: prod has NO observability instance yet
  # (this environment has never been applied — deploy/DEPLOY.md). These point at the
  # address a future module "observability" instantiation would pin (mirror dev's
  # local.observability_private_ip pattern when that lands); until then promtail's
  # push and OTLP export simply fail-and-retry, which is the pre-existing posture of
  # every exporter here (OTEL_*_EXPORTER are 'none' on AWS anyway).
  otel_collector_endpoint = "http://10.0.1.60:4318"
  loki_push_url           = "http://10.0.1.60:3100"
  logs_write_policy_json  = module.logging.write_policy_json # feature 039
}

# ---- Static sites: web AND marketing (prod has the landing page — FR-004) ----

module "static_site_web" {
  source          = "../../modules/static_site"
  environment     = "prod"
  site_name       = "web"
  domain_name     = "app.landfalls.ai"
  route53_zone_id = data.terraform_remote_state.shared.outputs.zone_id
}

module "static_site_marketing" {
  source             = "../../modules/static_site"
  environment        = "prod"
  site_name          = "marketing"
  domain_name        = "landfalls.ai"
  additional_aliases = ["www.landfalls.ai"]
  route53_zone_id    = data.terraform_remote_state.shared.outputs.zone_id
}

# ---- DNS record for the API ----

module "dns_record_api" {
  source       = "../../modules/dns/record"
  zone_id      = data.terraform_remote_state.shared.outputs.zone_id
  name         = "api.landfalls.ai"
  ipv4_address = module.app_instance.public_ip
}

# ---- Budget Action: stop prod's instance AND database at 100% of the shared $200 budget ----

module "budget_action" {
  source          = "../../modules/budget/action"
  environment     = "prod"
  budget_name     = data.terraform_remote_state.shared.outputs.budget_name
  sns_topic_arn   = data.terraform_remote_state.shared.outputs.sns_topic_arn
  ec2_instance_id = module.app_instance.instance_id
  rds_instance_id = module.database.instance_id
  manage_rds      = true

  # specs/20261010-cost-guardrails. envs/dev already says MANUAL (feature 092, FR-016) and its
  # comment is the full reasoning; this block did not, so it fell back to the module default of
  # AUTOMATIC. That default is right for an environment nobody depends on and wrong for one that
  # serves customers: crossing the shared ceiling would stop the instance AND the database with
  # no human involved. prod is written but unapplied today, so this changes nothing live; it
  # makes sure applying prod can never create that mechanism.
  approval_model = "MANUAL"
}
