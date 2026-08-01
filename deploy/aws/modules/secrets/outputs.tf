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

# Each parameter's SSM version, which increments whenever its VALUE changes. Consumers hash
# this to decide whether the instance needs to re-render its .env: `parameter_arns` alone only
# reveals parameters being added or removed, so a rotated secret — or a repointed DATABASE_URL —
# would look identical and the containers would keep running on stale values.
# Versions are not secret; they say a value changed, never what it is.
output "parameter_versions" {
  description = "Map of parameter name -> SSM version. Changes on every value update."
  value       = { for k, p in aws_ssm_parameter.this : k => p.version }
}
