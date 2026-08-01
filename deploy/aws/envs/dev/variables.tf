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

# ---- Feature 038: usage analytics ----

variable "analytics_id_salt" {
  description = "openssl rand -hex 32 — feature 038's analytics pseudonym salt. Optional (empty string = ANALYTICS_ID_SALT stays unset and GET /me omits analyticsId); once set, treat as PERMANENT (038 research.md Decision 5/quickstart.md)."
  type        = string
  sensitive   = true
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
  default     = ""
}
