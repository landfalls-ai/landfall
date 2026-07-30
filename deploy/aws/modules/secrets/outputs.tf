output "parameter_arns" {
  description = "ARNs of every SSM parameter created — safe to output (not the values)."
  value       = [for p in aws_ssm_parameter.this : p.arn]
}

output "path_prefix" {
  value = local.path_prefix
}

output "read_only_policy_json" {
  description = "IAM policy document (JSON) granting read-only access to this environment's SSM namespace — attach to the app_instance module's instance role."
  value       = data.aws_iam_policy_document.read_only.json
}
