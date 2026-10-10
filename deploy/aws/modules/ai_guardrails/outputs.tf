output "ssm_values" {
  description = "NAME => value for every AI guardrail limit. Merge into module.secrets' `secrets` map: each becomes /landfall/<env>/NAME and, once render-env.sh re-renders the instance's .env, a NAME=value line in .env. Sensitive because it carries the Turnstile secret key."
  value       = local.ssm_values
  sensitive   = true
}

output "sns_topic_arn" {
  description = "The email-only topic the AI spend alarms publish to."
  value       = aws_sns_topic.ai_spend.arn
}
