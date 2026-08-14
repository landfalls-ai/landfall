output "forwarder_arn" {
  description = "The Datadog Forwarder Lambda's ARN — the destination every subscription filter points at."
  value       = module.forwarder.datadog_forwarder_arn
}

output "forwarder_function_name" {
  description = "For `aws logs tail /aws/lambda/<this> --follow` when checking whether delivery is actually working."
  value       = local.function_name
}

output "forwarder_role_arn" {
  description = "The Forwarder Lambda's execution role — the identity granted ssm:GetParameter on the API key parameter."
  value       = module.forwarder.datadog_forwarder_role_arn
}

output "subscribed_log_groups" {
  description = "Exactly which log groups are shipping to Datadog. Should equal modules/logging's log_group_names — that equality is the point of passing that output through verbatim."
  value       = sort([for f in aws_cloudwatch_log_subscription_filter.to_datadog : f.log_group_name])
}
