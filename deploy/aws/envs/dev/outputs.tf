output "app_url" {
  value = "https://app.landfalls.ai"
}

output "api_url" {
  value = "https://api-dev.landfalls.ai"
}

output "instance_id" {
  value = module.app_instance.instance_id
}

# Feature 079: paste into the landfall org's AWS connection (authMode 'role',
# no keys) per docs/integrations/aws-landfall-org-onboarding.md.
output "telemetry_readonly_role_arn" {
  value = module.app_instance.telemetry_readonly_role_arn
}

# GitHub Actions -> AWS deploy pipeline (.github/workflows/deploy-aws-dev.yml). Set as the
# AWS_DEV_DEPLOY_ROLE_ARN repo variable: `gh variable set AWS_DEV_DEPLOY_ROLE_ARN --body "$(terraform output -raw deploy_role_arn)"`.
output "deploy_role_arn" {
  value = module.deploy_role.role_arn
}

output "cloudfront_distribution_id" {
  description = "For the AWS_DEV_CLOUDFRONT_DISTRIBUTION_ID repo variable."
  value       = module.static_site_web.distribution_id
}

output "docs_url" {
  value = module.static_site_docs.url
}

output "docs_cloudfront_distribution_id" {
  description = "For the DEV_DOCS_CLOUDFRONT_DISTRIBUTION_ID repo variable."
  value       = module.static_site_docs.distribution_id
}

# Feature 038 — non-sensitive; read at static-site BUILD time as
# VITE_POSTHOG_KEY/VITE_POSTHOG_HOST (deploy/aws/README.md's static-site step).
output "posthog_project_key" {
  value = var.posthog_project_key
}

output "posthog_host" {
  value = var.posthog_host
}

# ---- Feature 044 (null when deploy_keycloak_instance = false) ----

output "keycloak_issuer_url" {
  description = "The realm issuer personnel tokens carry. Must match KEYCLOAK_URL + /realms/ + KEYCLOAK_REALM."
  value       = one(module.keycloak[*].issuer_url)
}

output "keycloak_instance_id" {
  description = "For `aws ssm start-session --target ...` — there is no SSH."
  value       = one(module.keycloak[*].instance_id)
}

# ---- Datadog log forwarding (null when enable_datadog = false) ----

output "datadog_forwarder_function_name" {
  description = "For `aws logs tail /aws/lambda/<this> --follow` when checking whether delivery is actually reaching Datadog."
  value       = one(module.datadog_logs[*].forwarder_function_name)
}

output "datadog_subscribed_log_groups" {
  description = "Exactly which CloudWatch log groups ship to Datadog. Should equal module.logging's own group list."
  value       = one(module.datadog_logs[*].subscribed_log_groups)
}
