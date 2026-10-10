variable "aws_region" {
  type    = string
  default = "us-east-1"
}

variable "state_bucket_name" {
  description = "Must match deploy/aws/bootstrap's state_bucket_name — used to read envs/shared's outputs."
  type        = string
  default     = "landfall-terraform-state-692539599137"
}

# ---- Operator-supplied secrets (deploy/env.deploy.example lists the same values for Path A) ----

variable "auth_session_secret" {
  description = "openssl rand -hex 32"
  type        = string
  sensitive   = true
}

# Feature 042 — the hosted connector's OWN signing key. MUST NOT equal
# `auth_session_secret`: core-api refuses to boot when the gateway is enabled and
# the two match, because that would leave the connector credential and the
# platform session separated by their audience claim alone.
variable "mcp_token_secret" {
  description = "openssl rand -hex 32 — MUST differ from auth_session_secret"
  type        = string
  sensitive   = true
  default     = ""
}

# 20260824-otel-collector (US3, FR-008b) — the two-step bootstrap this variable's own comment on
# modules/app_instance/variables.tf describes: issue the secret via `POST
# /o/<slug>/triggers/alertmanager-secret` first (an operator/admin action, not something Terraform
# can do), THEN thread the raw value returned here, in a gitignored terraform.tfvars, for a second
# apply. Empty (the default) renders Alertmanager's webhook header with no value, which is safe —
# every organization's stored hash is NULL until issued, and a NULL hash never matches an empty
# string either, so deliveries are refused with the ordinary uniform 401 rather than accepted
# unauthenticated.
variable "alertmanager_webhook_secret" {
  type      = string
  sensitive = true
  default   = ""
}

variable "smtp_host" {
  type = string
}

variable "smtp_port" {
  type    = string
  default = "587"
}

variable "smtp_user" {
  type      = string
  sensitive = true
  default   = ""
}

variable "smtp_password" {
  type      = string
  sensitive = true
  default   = ""
}

variable "stripe_secret_key" {
  type      = string
  sensitive = true
}

variable "stripe_webhook_secret" {
  type      = string
  sensitive = true
}

# GitHub App credentials (specs/20260818-github-repo-integration). Real values
# were provisioned directly in SSM when the App was registered (a real GitHub
# App has to exist before Terraform can know its id/slug/webhook secret — a
# chicken-and-egg the other secrets above don't have), and this declaration
# was never backfilled — 2026-08-21, found because it left `terraform plan`
# wanting to DESTROY all four live parameters as "not in desired state" on an
# unrelated change. Declared now so Terraform's own state matches reality;
# values sourced from the real SSM parameters via `aws ssm get-parameter
# --with-decryption`, not rotated.
#
# Deliberately NO `default = ""` (review catch, 2026-08-21): unlike
# analytics_id_salt/product_analytics_key below — which are meant to stay
# Terraform-blind, an empty default there is the intended steady state, not a
# gap to fill — these four ARE meant to be Terraform-managed like every other
# secret in this file. A default of "" would make a missing tfvars entry
# silently strip them from `local.all_secrets` (see
# `modules/secrets/main.tf`'s `non_empty_provided_secrets` filter) and
# reintroduce the exact "wants to DESTROY the live parameter" bug this
# declaration exists to fix — matching `stripe_webhook_secret`'s pattern
# above (no default = a loud plan-time error instead of a silent regression),
# not `mcp_token_secret`'s.
variable "github_app_id" {
  type      = string
  sensitive = true
}

variable "github_app_private_key" {
  description = "PEM-encoded GitHub App private key."
  type        = string
  sensitive   = true
}

variable "github_app_webhook_secret" {
  type      = string
  sensitive = true
}

variable "github_app_slug" {
  type = string
}

variable "sandbox_worker_aws_access_key_id" {
  description = "Sandbox-worker's own scoped AWS credentials — deliberately NOT the instance role (least privilege, data-model.md's Managed Secret table)."
  type        = string
  sensitive   = true
}

variable "sandbox_worker_aws_secret_access_key" {
  type      = string
  sensitive = true
}

# ---- Feature 044: Keycloak for Landfall staff, on its own small instance ----

variable "deploy_keycloak_instance" {
  description = <<-EOT
    **Defaults to false, so applying this change creates nothing by itself.**

    When true, `dev` additionally gets:
      * a `t3.small` Keycloak instance in the public subnet, reachable ONLY from
        the app instance's security group (deploy/aws/modules/keycloak; the
        module defaults to the free-tier t3.micro — dev deliberately sizes up,
        see the module block's own comment);
      * its security group, plus a database-SG ingress admitting it to RDS
        (network module's `keycloak_uses_managed_db`) — since the 2026-08-21
        cutover Keycloak's database is a dedicated database ON RDS, not a
        container on the app instance;
      * Caddy's Keycloak paths on api-dev.landfalls.ai pointed at it;
      * the KEYCLOAK_* configuration core-api needs for the personnel branch.

    The app instance is NOT replaced on enablement any more: the original
    shape's `expose_postgres_port` user_data change is gone along with the
    Postgres container it exposed. Read the "Keycloak for Landfall staff"
    runbook in deploy/aws/README.md before applying; there is a required
    one-time database bootstrap step in it (now against RDS).

    ⚠️ It adds a SECOND billable public IPv4 address (~$3.60/month since
    February 2024). The Keycloak instance needs one for EGRESS only — this VPC
    has no NAT Gateway (035 research.md Decision 2), so a private-subnet
    instance could not pull its own container image.
  EOT
  type        = bool
  default     = false
}

variable "keycloak_realm" {
  description = "Realm imported from deploy/docker/keycloak/landfall-realm.json."
  type        = string
  default     = "landfall"
}

variable "keycloak_client_id" {
  description = "Must match a client in the imported realm."
  type        = string
  default     = "landfall-core"
}

variable "keycloak_client_secret" {
  description = <<-EOT
    Must match the `landfall-core` client in
    deploy/docker/keycloak/landfall-realm.json. Only read when
    deploy_keycloak_instance = true; the secrets module drops empty values, so
    leaving it unset keeps `dev`'s parameter set unchanged.
  EOT
  type        = string
  sensitive   = true
  default     = ""
}

# ---- Feature 038: usage analytics ----

variable "analytics_id_salt" {
  description = "openssl rand -hex 32 — feature 038's analytics pseudonym salt. Optional (empty string = ANALYTICS_ID_SALT stays unset and GET /me omits analyticsId); once set, treat as PERMANENT (038 research.md Decision 5/quickstart.md). NOTE (feature 102, 2026-08-11): dev's value was generated and written DIRECTLY to /landfall/dev/ANALYTICS_ID_SALT with the AWS CLI, never through Terraform, so the plaintext salt exists in no file anywhere. While this stays empty the secrets module drops the key and Terraform manages nothing at that path, leaving the live value untouched — which is the intended state, not drift to reconcile."
  type        = string
  sensitive   = true
  default     = ""
}

# ---- Feature 102: SERVER-SIDE product analytics ----
#
# Distinct from `posthog_project_key` above, which is a BUILD-time input baked
# into the SPA bundles. These two are RUNTIME values core-api reads to emit the
# events the browser cannot be trusted to report (sign-in outcomes, war-room
# activity folded from the timeline).
#
# Both were set directly with the AWS CLI on 2026-08-11 for the same reason as
# the salt: an empty variable here means the secrets module drops the key and
# Terraform leaves the live parameter alone. Populate these only if you want
# Terraform to own the values instead.

variable "product_analytics_key" {
  description = "PRODUCT_ANALYTICS_KEY — the same public, write-only PostHog ingestion key as `posthog_project_key`, read by core-api at RUNTIME rather than baked into a bundle. Empty = Terraform does not manage /landfall/dev/PRODUCT_ANALYTICS_KEY (set there by CLI 2026-08-11)."
  type        = string
  default     = ""
}

variable "product_analytics_host" {
  description = "PRODUCT_ANALYTICS_HOST — the ingestion host core-api posts to. Empty = Terraform does not manage /landfall/dev/PRODUCT_ANALYTICS_HOST (set there by CLI 2026-08-11 to https://us.i.posthog.com, matching the SPA bundles)."
  type        = string
  default     = ""
}

variable "posthog_project_key" {
  description = "PostHog Cloud project API key (phc_...) — inherently public (write-only ingestion key; cannot read/query/administer), deliberately NOT in the secrets map (038 research.md Decision 7). Baked into the SPA bundles at BUILD time as VITE_POSTHOG_KEY, not read here at runtime."
  type        = string
  default     = ""
}

variable "posthog_host" {
  description = "PostHog Cloud API host — non-sensitive. Default is the EU region, which 038 research.md Decision 1 specifies. NOTE: `dev` is deliberately overridden to https://us.i.posthog.com in its (gitignored) terraform.tfvars, because the operator's existing account is US Cloud — a recorded, reversible deviation that puts a GDPR Chapter V transfer assessment in scope for the FR-016 launch review."
  type        = string
  default     = "https://eu.i.posthog.com"
}

# ---- Feature 040: self-monitoring ----

variable "selfmon_org_slug" {
  description = "Slug of the operator's Landfall organization that OWNS every self-monitoring incident (feature 040). Empty ⇒ the ingest endpoint fails CLOSED with 503 rather than falling open. Not a secret; it rides in module.secrets only because that is 035's single delivery mechanism for container env."
  type        = string
  default     = "landfall"
}

# ---- Issue #306 / PR #352: dev-only passwordless service-login for the onboarding-ux-auditor
# routine. The code shipped default-off on purpose ("Deliberately not in this PR: Terraform/deploy
# wiring... flipping it on a live environment is a separate, explicit, documented step") — this is
# that step.

variable "dev_service_login_token" {
  description = "openssl rand -hex 32 — X-Service-Token the onboarding-ux-auditor routine presents to POST /auth/dev-service-session. Empty ⇒ generated (see random_password.dev_service_login_token in main.tf). Whatever value ends up live must also be set as the DEV_SERVICE_LOGIN_TOKEN env var on the routine's own claude.ai environment — Terraform has no reach into that side."
  type        = string
  sensitive   = true
  default     = ""
}

variable "dev_service_login_allowed_emails" {
  description = "Comma-separated allow-list for DEV_SERVICE_LOGIN_ALLOWED_EMAILS — the only accounts POST /auth/dev-service-session can mint a session for. Not a secret (mirrors magic_link_allowed_emails)."
  type        = string
  default     = "jhonny@landfalls.ai"
}

# ---- Datadog (deploy/aws/modules/datadog_logs + modules/datadog_aws_integration) ----
#
# Default OFF, the same posture as `deploy_keycloak_instance`: applying the commit that introduced
# this creates nothing. Enabling it is a deliberate, separately-costed step, because it starts
# billing this environment's log volume to a metered third party.

variable "enable_datadog" {
  description = "Turn on the whole Datadog integration for this environment: ship /landfall/dev/* log groups AND CloudTrail through Datadog's Forwarder Lambda, and register the AWS account so Datadog polls CloudWatch metrics. Enabling this starts billing this environment's telemetry to a metered third party, so it is a separately-costed operator decision."
  type        = bool
  default     = false

  # Fails the plan rather than deploying a Forwarder that cannot authenticate and drops every log
  # line silently. Cross-variable validation needs Terraform >= 1.9, which this root now requires
  # anyway — Datadog's forwarder module sets that same floor.
  validation {
    condition     = !var.enable_datadog || (var.datadog_api_key != "" && var.datadog_app_key != "")
    error_message = "enable_datadog = true requires BOTH datadog_api_key and datadog_app_key. The API key (Organization Settings -> API Keys) is what the Forwarder Lambda presents to ship logs; the application key (Organization Settings -> Application Keys) is what registers the AWS metrics integration. They are different objects and neither substitutes for the other."
  }
}

variable "datadog_api_key" {
  description = "Datadog API key (NOT an application key). Stored as the SecureString /landfall/infra/dev/DATADOG_API_KEY — deliberately outside /landfall/dev/*, which render-env.sh turns into core-api container env — and read at runtime by the Forwarder Lambda's own role."
  type        = string
  sensitive   = true
  default     = ""
}

variable "datadog_app_key" {
  description = "Datadog APPLICATION key, used only by the `datadog` provider to register the AWS metrics integration. Distinct from the API key: an application key belongs to a user and is what authorizes reads/writes through Datadog's API. Never stored in SSM and never reaches AWS — it lives in Terraform state only."
  type        = string
  sensitive   = true
  default     = ""
}

variable "datadog_site" {
  description = "The Datadog site this account lives on, fixed at signup and unchangeable afterwards. MUST match the `site` field on the same organization's Datadog connection in Landfall (libs/integrations/src/datadog-adapter.ts), or logs ship to one Datadog org while the investigator agent queries another."
  type        = string
  default     = "datadoghq.com"
}

# ---- specs/20261010-cost-guardrails: AI spend limits ----
# Every one has a default equal to the app's own default, so an existing tfvars file plans cleanly.
# The limits are STARTING VALUES; see modules/ai_guardrails and docs/runbooks/ai-guardrails.md.

variable "ai_spend_alert_email" {
  description = "Where the AI spend CloudWatch alarms go (a dedicated email-only topic). AWS sends a confirmation email on first apply that must be clicked."
  type        = string
  default     = "jhonny@landfalls.ai"
}

variable "ai_enabled" {
  description = "Global AI kill switch. false stops every model call and keeps incident intake working."
  type        = bool
  default     = true
}

variable "ai_require_verified_email_since" {
  description = "ISO-8601 instant. Accounts created at or after it need a verified email before any model call; earlier accounts are grandfathered. Empty turns the rule off. Set it only after the verification email flow is deployed."
  type        = string
  default     = ""
}

variable "ai_limits" {
  description = "Partial overrides of the per-organization caps (see modules/ai_guardrails default_limits for the keys)."
  type        = map(number)
  default     = {}
}

variable "signup_blocked_email_domains" {
  description = "Extra email domains refused at registration, comma separated."
  type        = string
  default     = ""
}

variable "turnstile_secret_key" {
  description = "Cloudflare Turnstile secret key. Empty leaves the check off. Set it only together with VITE_TURNSTILE_SITE_KEY in the web build."
  type        = string
  default     = ""
  sensitive   = true
}

variable "ai_price_table_json" {
  description = "Optional JSON override of the price table the AI usage report uses to estimate cost. Empty uses the built-in table."
  type        = string
  default     = ""
}

# 20261010-lab-observability: set true once envs/demo-lab has created the peering to the lab.
variable "enable_lab_peering" {
  type    = bool
  default = false
}
