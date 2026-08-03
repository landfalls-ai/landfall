output "provider_arn" {
  description = "ARN of the GitHub Actions OIDC provider — referenced by every per-environment deploy_role's trust policy."
  value       = aws_iam_openid_connect_provider.github.arn
}
