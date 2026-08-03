variable "environment" {
  description = "e.g. \"dev\" or \"prod\" — used only in the role's name."
  type        = string
}

variable "github_oidc_provider_arn" {
  description = "ARN of the account's GitHub Actions OIDC provider (modules/github_oidc, instantiated once from envs/shared)."
  type        = string
}

variable "github_repo" {
  description = "owner/repo, e.g. \"pickjonathan/landfall\"."
  type        = string
}

variable "deploy_ref" {
  description = "The exact GitHub ref that may assume this role, e.g. \"refs/tags/dev\" — matched against the OIDC token's `sub` claim (repo:OWNER/REPO:ref:REF). Only a push of this EXACT ref can trigger a deploy; no other branch, tag, or PR can."
  type        = string
}

variable "aws_region" {
  type = string
}

variable "instance_id" {
  description = "The app EC2 instance's id (module.app_instance.instance_id) — scopes ssm:SendCommand."
  type        = string
}

variable "cloudfront_distribution_id" {
  description = "module.static_site_web.distribution_id — scopes cloudfront:CreateInvalidation."
  type        = string
}

variable "ecr_repository_arns" {
  description = "ARNs of the app's ECR repositories (values(module.app_instance.ecr_repository_arns)) — scopes the ECR push permissions."
  type        = list(string)
}

variable "web_bucket_arn" {
  description = "module.static_site_web.bucket_arn — scopes the S3 sync permissions."
  type        = string
}
