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
