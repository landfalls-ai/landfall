variable "environment" {
  type = string
}

variable "repo_root" {
  description = "Absolute path to the monorepo root — the Dockerfiles' build context (deploy/docker/*.Dockerfile all COPY the whole workspace, per their own header comments)."
  type        = string
}

variable "instance_type" {
  description = "dev: t4g.small. prod: t4g.medium (Keycloak's JVM needs the headroom — research.md Decision 1)."
  type        = string
}

variable "deploy_keycloak" {
  description = "false for dev, true for prod — research.md Decision 0."
  type        = bool
}

variable "containerized_db" {
  description = "true when this environment has no RDS and Postgres runs as a container instead (dev) — research.md Decision 5."
  type        = bool
}

variable "subnet_id" {
  type = string
}

variable "security_group_id" {
  type = string
}

variable "secrets_read_policy_json" {
  description = "IAM policy document (JSON) from the secrets module, scoped to this environment's SSM namespace."
  type        = string
}

variable "bedrock_model_arns" {
  description = <<-EOT
    Specific Bedrock model/inference-profile ARN(s) the diagnosis agent may invoke —
    research.md Decision 13. Never a wildcard resource.

    Switched from us.anthropic.claude-haiku-4-5-20251001-v1:0 to Nova Lite
    (amazon.nova-lite-v1:0) — same "cheap and fast is the right default" reasoning
    (this runs on every demo-org creation and every manual re-diagnose in a
    budget-capped evaluation environment, 035's $200 cap), but ~17-30x cheaper than
    Haiku with its own separate Bedrock quota bucket, since extended thinking isn't
    a requirement for this workload. Confirmed via `aws bedrock list-foundation-models`
    that Nova Lite supports ON_DEMAND directly (unlike the newer Claude models this
    project used before, it needs no cross-region inference profile) — a single
    foundation-model ARN in this account's region is sufficient.
  EOT
  type        = list(string)
  default = [
    "arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-lite-v1:0",
  ]
}

variable "aws_region" {
  type    = string
  default = "us-east-1"
}

variable "api_domain" {
  description = "e.g. \"api.landfalls.ai\" (prod) or \"api-dev.landfalls.ai\" (dev)."
  type        = string
}

variable "sandbox_domain" {
  description = <<-EOT
    Public hostname for the hosted, first-run-guided-demo LocalStack instance
    (feature 036), e.g. "sandbox-dev.landfalls.ai". Empty string disables the
    localstack container + Caddy route entirely (no sandbox in this environment).
  EOT
  type        = string
  default     = ""
}

variable "keycloak_hostname" {
  description = "Only used when deploy_keycloak = true — the hostname Keycloak issues tokens under."
  type        = string
  default     = ""
}

variable "acme_email" {
  description = <<-EOT
    Contact email for the TLS certificate issuer's ACME account. Also used by Caddy to
    auto-fetch ZeroSSL EAB credentials (no manual API key needed) — see Caddyfile.tftpl's
    global options block for why ZeroSSL is the issuer instead of Let's Encrypt's default.
  EOT
  type        = string
  default     = "jhonny@landfalls.ai"
}

# ---- Feature 039: centralized log collection (contracts/module-interface.md) ----

variable "log_group_prefix" {
  description = <<-EOT
    From module.logging.log_group_prefix (e.g. "/landfall/dev"). Passed into the
    docker-compose.yml.tftpl templatefile() call so each service renders its own
    awslogs-group as this prefix plus "/<service>".
  EOT
  type        = string
}

variable "logs_write_policy_json" {
  description = <<-EOT
    From module.logging.write_policy_json — IAM policy document (JSON) scoped to this
    environment's own /landfall/{environment}/* log groups. Attached in iam.tf in place of the
    previous inline cloudwatch-write policy document's log-write statements. Does NOT include
    cloudwatch:PutMetricData; that grant stays on app_instance's own pre-existing 035 statement
    (research.md Decision 5, human decision 2026-07-31 — do not fold that grant into this one).
  EOT
  type        = string
}
