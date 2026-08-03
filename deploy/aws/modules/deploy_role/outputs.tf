output "role_arn" {
  description = "Set as the AWS_$${ENVIRONMENT}_DEPLOY_ROLE_ARN GitHub Actions repo variable."
  value       = aws_iam_role.deploy.arn
}
