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
    Specific Claude model/inference-profile ARN(s) the diagnosis agent may invoke —
    research.md Decision 13. Never a wildcard resource.

    anthropic.claude-3-5-sonnet-20241022-v2:0 (the original default) has since been
    retired by AWS. Its replacement is us.anthropic.claude-haiku-4-5-20251001-v1:0 —
    Haiku, deliberately: this runs on every demo-org creation and every manual
    re-diagnose in a budget-capped evaluation environment (035's $200 cap), so cheap
    and fast is the right default, not Sonnet/Opus. It's invoked via a cross-region
    INFERENCE PROFILE, not a plain on-demand model id ("Invocation of model ID ...
    with on-demand throughput isn't supported" — newer Claude models on Bedrock
    require this). Per AWS's own guidance for cross-region inference profiles, the
    caller needs bedrock:InvokeModel* on BOTH the inference profile ARN itself AND
    the underlying foundation-model ARN in each region the profile fans out to
    (confirmed via `aws bedrock get-inference-profile` for this exact profile:
    us-east-1, us-east-2, us-west-2) — omitting the foundation-model ARNs denies the
    call even with the profile ARN granted.

    The inference-profile ARN below is account-scoped (inference profiles are a
    per-account resource, unlike the AWS-owned foundation-model ARNs) — this
    default assumes the single-AWS-account topology this project actually uses
    for both dev and prod (confirmed via `aws sts get-caller-identity`). A
    variable default can't reference `data.aws_caller_identity` (defaults must
    be static), so if this project ever moves to a genuinely separate AWS
    account per environment, that environment's `main.tf` must override this
    variable with its own account's inference-profile ARN.
  EOT
  type        = list(string)
  default = [
    "arn:aws:bedrock:us-east-1:692539599137:inference-profile/us.anthropic.claude-haiku-4-5-20251001-v1:0",
    "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0",
    "arn:aws:bedrock:us-east-2::foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0",
    "arn:aws:bedrock:us-west-2::foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0",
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
