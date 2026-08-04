output "zone_id" {
  value = module.dns.zone_id
}

output "name_servers" {
  value = module.dns.name_servers
}

output "budget_name" {
  value = module.budget.budget_name
}

output "sns_topic_arn" {
  value = module.budget.sns_topic_arn
}

output "gap_alerts_topic_arn" {
  description = "Feature 040: the email-only topic the SNS delivery-failure alarm publishes to. NEVER add an HTTPS subscriber — its lack of one is what makes the delivery-failure loop structurally impossible."
  value       = module.budget.gap_alerts_topic_arn
}

output "cloudtrail_arn" {
  value = module.audit.trail_arn
}

output "logs_reader_policy_arn" {
  description = "landfall-logs-reader — attach to an engineer's IAM user/role to grant read-only CloudWatch Logs access (feature 039, FR-003/SC-006). See quickstart.md."
  value       = module.iam_logs_reader.policy_arn
}

output "github_oidc_provider_arn" {
  description = "The account's GitHub Actions OIDC provider — every per-environment deploy_role's trust policy references this."
  value       = module.github_oidc.provider_arn
}
