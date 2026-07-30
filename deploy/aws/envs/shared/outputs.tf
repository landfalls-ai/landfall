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

output "cloudtrail_arn" {
  value = module.audit.trail_arn
}
