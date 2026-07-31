output "log_group_prefix" {
  description = "/landfall/{environment} — app_instance renders each container's awslogs-group as this prefix plus /<service>."
  value       = "/landfall/${var.environment}"
}

output "log_group_names" {
  description = "Every log group name this module created, for verification tooling and the alarm's own metric-math expression."
  value       = [for g in aws_cloudwatch_log_group.this : g.name]
}

# Write-side, least-privilege IAM policy document — attach to app_instance's instance role in
# place of its current broad `cloudwatch` policy. Mirrors how modules/secrets already exports
# read_only_policy_json for the same module to attach (an established pattern here, not a new
# one).
#
# Deliberately does NOT mention cloudwatch:PutMetricData: that grant is app_instance's own
# pre-existing 035 statement and stays there untouched (operator decision 2026-07-31 — research.md
# Decision 5, contracts/module-interface.md M2). This module's policy is additive to that, not a
# replacement for the whole cloudwatch-write statement's intent — only its log-write half.
data "aws_iam_policy_document" "write" {
  statement {
    sid    = "WriteLandfall${title(var.environment)}LogStreams"
    effect = "Allow"
    actions = [
      "logs:CreateLogStream",
      "logs:PutLogEvents",
    ]
    # No logs:CreateLogGroup (M2) — Terraform owns every group (Decision 2); a missing group is a
    # loud driver-side failure, not something the instance can silently paper over by creating one.
    resources = [
      "arn:aws:logs:*:*:log-group:/landfall/${var.environment}/*:log-stream:*",
    ]
  }

  statement {
    sid    = "DescribeLandfall${title(var.environment)}LogStreams"
    effect = "Allow"
    actions = [
      "logs:DescribeLogStreams",
    ]
    resources = [
      "arn:aws:logs:*:*:log-group:/landfall/${var.environment}/*",
    ]
  }
}

output "write_policy_json" {
  description = "IAM policy document (JSON) scoped to log-group:/landfall/{environment}/* only (M1) — attach to app_instance's instance role in place of its current broad cloudwatch policy."
  value       = data.aws_iam_policy_document.write.json
}
