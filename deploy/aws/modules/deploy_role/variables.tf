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

# This account has GitHub's OIDC subject-claim customization enabled (an org/enterprise-level
# opt-in, not something this Terraform controls), so the token's `sub` claim is NOT the commonly-
# documented `repo:OWNER/REPO:ref:REF` — it's `repo:OWNER@OWNER_ID/REPO@REPO_ID:ref:REF`. Confirmed
# by decoding a real token from a live workflow run (a trust policy built from the plain-name
# format was silently refused: "Not authorized to perform sts:AssumeRoleWithWebIdentity", with no
# indication of which claim didn't match). The IDs are stable identifiers GitHub assigns once, at
# creation — unlike the name, they survive a repo rename or ownership transfer, which is the whole
# reason this customization exists; get them with `gh api repos/OWNER/REPO --jq .id` and
# `gh api users/OWNER --jq .id` (or from a decoded token, as here).
variable "github_owner_id" {
  description = "GitHub's numeric id for github_repo's owner (e.g. 6555558 for pickjonathan) — this account's OIDC subject customization embeds it as OWNER@OWNER_ID."
  type        = string
}

variable "github_repository_id" {
  description = "GitHub's numeric id for github_repo (e.g. 1307951356 for pickjonathan/landfall) — this account's OIDC subject customization embeds it as REPO@REPO_ID."
  type        = string
}

variable "deploy_ref" {
  description = "The exact GitHub ref that may assume this role, e.g. \"refs/heads/dev\" (a branch push) or \"refs/tags/v1\" (a tag push) — matched against the OIDC token's `sub` claim. Only a push of this EXACT ref can trigger a deploy; no other branch, tag, or PR can."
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

variable "docs_bucket_arn" {
  description = "module.static_site_docs.bucket_arn — scopes the S3 sync permissions for the public docs site."
  type        = string
}

variable "docs_cloudfront_distribution_id" {
  description = "module.static_site_docs.distribution_id — scopes cloudfront:CreateInvalidation for the public docs site."
  type        = string
}

variable "edge_bucket_arn" {
  description = <<-EOT
    module.static_site_edge_dl.bucket_arn — scopes the S3 sync permissions for
    the Landfall Edge download/update origin (edge-dl.landfalls.ai): the signed
    .pkg, the MDM ManifestURL plist, the version manifest, the Sparkle appcast
    and both .mobileconfig profiles. Empty string ⇒ no permissions granted, so
    an environment that has not created the bucket grants nothing.
  EOT
  type        = string
  default     = ""
}

variable "edge_cloudfront_distribution_id" {
  description = "module.static_site_edge_dl.distribution_id — scopes cloudfront:CreateInvalidation for the Edge download origin. Empty string ⇒ no permission granted."
  type        = string
  default     = ""
}

variable "marketing_bucket_arn" {
  description = <<-EOT
    The public marketing site's bucket ARN — scopes the S3 sync permissions for
    the apex (landfalls.ai) site. Unlike web/docs this is passed as a LITERAL
    from envs/dev rather than a module output: the bucket + distribution belong
    to envs/prod's static_site_marketing, but the only pipeline that deploys
    anything today is the dev one, so the dev deploy role is the one that needs
    write access. Empty string ⇒ no marketing permissions granted.
  EOT
  type        = string
  default     = ""
}

variable "marketing_cloudfront_distribution_id" {
  description = "The marketing site's CloudFront distribution id — scopes cloudfront:CreateInvalidation for the apex site. Empty string ⇒ no permission granted."
  type        = string
  default     = ""
}
