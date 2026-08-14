output "role_name" {
  description = "The IAM role Datadog assumes to poll CloudWatch."
  value       = aws_iam_role.this.name
}

output "role_arn" {
  description = "For confirming in the Datadog console that the ARN it shows matches the role Terraform actually created."
  value       = aws_iam_role.this.arn
}

output "external_id" {
  description = "The Datadog-generated external ID gating the assume-role. Sensitive: together with the role ARN it is what authorizes a third party to read this account."
  value       = datadog_integration_aws_account.this.auth_config.aws_auth_config_role.external_id
  sensitive   = true
}

output "collected_regions" {
  description = "Regions Datadog polls — verify this is not accidentally every region, which is the usual source of a surprise bill."
  value       = var.regions
}

output "collected_namespaces" {
  description = "CloudWatch namespaces collected."
  value       = var.metric_namespaces
}
