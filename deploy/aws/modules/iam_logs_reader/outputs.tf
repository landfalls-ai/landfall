output "policy_arn" {
  description = "ARN of the landfall-logs-reader policy — attach to a human/SSO IAM principal (quickstart.md); not attached to anything by Terraform."
  value       = aws_iam_policy.logs_reader.arn
}
