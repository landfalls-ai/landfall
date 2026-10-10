variable "aws_region" {
  type    = string
  default = "us-east-1"
}

variable "state_bucket_name" {
  type    = string
  default = "landfall-terraform-state-692539599137"
}

# ---- Operator-supplied secrets ----

variable "auth_session_secret" {
  type      = string
  sensitive = true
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
  type      = string
  sensitive = true
}

variable "sandbox_worker_aws_secret_access_key" {
  type      = string
  sensitive = true
}

# ---- Prod-only: Keycloak (research.md Decision 0) ----

variable "keycloak_client_secret" {
  description = "Must match the landfall-core client in deploy/docker/keycloak/landfall-realm.json (quickstart.md's manual import step)."
  type        = string
  sensitive   = true
}

variable "keycloak_realm" {
  type    = string
  default = "landfall"
}

variable "keycloak_client_id" {
  type    = string
  default = "landfall-core"
}

# ---- Feature 038: usage analytics ----

variable "analytics_id_salt" {
  description = "openssl rand -hex 32 — feature 038's analytics pseudonym salt. Optional (empty string = ANALYTICS_ID_SALT stays unset and GET /me omits analyticsId); once set, treat as PERMANENT (038 research.md Decision 5/quickstart.md)."
  type        = string
  sensitive   = true
  default     = ""
}

variable "posthog_project_key" {
  description = "PostHog Cloud project API key (phc_...) — inherently public (write-only ingestion key), deliberately NOT in the secrets map (038 research.md Decision 7). Baked into both SPA bundles at BUILD time as VITE_POSTHOG_KEY."
  type        = string
  default     = ""
}

variable "posthog_host" {
  description = "PostHog Cloud API host — non-sensitive. Default is the EU region, which 038 research.md Decision 1 specifies. NOTE: `dev` is deliberately overridden to https://us.i.posthog.com in its (gitignored) terraform.tfvars, because the operator's existing account is US Cloud — a recorded, reversible deviation that puts a GDPR Chapter V transfer assessment in scope for the FR-016 launch review."
  type        = string
  default     = "https://eu.i.posthog.com"
}

# ---- Feature 040: self-monitoring ----
# WRITTEN BUT UNAPPLIED, like the rest of envs/prod (see deploy/aws/README.md).

variable "selfmon_org_slug" {
  description = "Slug of the operator's Landfall organization that OWNS every self-monitoring incident (feature 040). Empty ⇒ the ingest endpoint fails CLOSED with 503 rather than falling open."
  type        = string
  default     = ""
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
