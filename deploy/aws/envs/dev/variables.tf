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
      * a `t3.micro` Keycloak instance in the public subnet, reachable ONLY from
        the app instance's security group (deploy/aws/modules/keycloak);
      * two security groups pairing it with the app instance;
      * Caddy's `/auth/*` route on api-dev.landfalls.ai pointed at it;
      * Postgres published on the app instance's PRIVATE address for it to use;
      * the KEYCLOAK_* configuration core-api needs for the personnel branch.

    ⚠️ Flipping this to true REPLACES the app instance — enabling
    `expose_postgres_port` changes the rendered `user_data`. Read the
    "Keycloak for Landfall staff" runbook in deploy/aws/README.md before
    applying; there is a required one-time database bootstrap step in it.

    ⚠️ It also adds a SECOND billable public IPv4 address (~$3.60/month since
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
