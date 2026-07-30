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
  description = "Specific Claude model ARN(s) the diagnosis agent may invoke — research.md Decision 13. Never a wildcard."
  type        = list(string)
  default = [
    "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-3-5-sonnet-20241022-v2:0",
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
