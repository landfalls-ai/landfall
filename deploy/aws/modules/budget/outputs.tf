output "budget_name" {
  value = aws_budgets_budget.combined.name
}

output "sns_topic_arn" {
  value = aws_sns_topic.budget_alerts.arn
}

output "gap_alerts_topic_arn" {
  description = "Feature 040: the SEPARATE, email-only topic the SNS delivery-failure alarm publishes to. It deliberately has no HTTPS subscriber, which is what makes the failure loop structurally impossible — never add one."
  value       = aws_sns_topic.selfmon_gap_alerts.arn
}
