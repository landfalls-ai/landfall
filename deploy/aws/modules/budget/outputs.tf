output "budget_name" {
  value = aws_budgets_budget.combined.name
}

output "sns_topic_arn" {
  value = aws_sns_topic.budget_alerts.arn
}
