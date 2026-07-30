# Budget module — research.md Decision 8. Instantiated ONCE, in deploy/aws/envs/shared/, since it
# tracks BOTH environments' spend combined (FR-006/FR-007 are a combined ceiling, not per-env).
#
# This module owns the $200 budget definition + the 50/80/100% notifications. The actual
# STOP-COMPUTE action (research.md Decision 8's circuit breaker) is a separate `budget/action`
# submodule, instantiated once PER environment from envs/dev and envs/prod — not here. Reason:
# the action needs each environment's own instance IDs, which don't exist yet when envs/shared is
# applied (envs/shared necessarily comes first, since dev/prod's DNS records need its zone
# output). Both per-environment actions reference this budget by name (a stable string, not a
# cross-state resource reference), so there's no circular dependency.

resource "aws_sns_topic" "budget_alerts" {
  name = "${var.budget_name}-alerts"

  tags = {
    project = "landfall"
  }
}

resource "aws_sns_topic_subscription" "budget_alerts_email" {
  topic_arn = aws_sns_topic.budget_alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
  # AWS requires the recipient to click a confirmation link — tasks.md T036 tracks this manual step.
}

resource "aws_budgets_budget" "combined" {
  name         = var.budget_name
  budget_type  = "COST"
  limit_amount = tostring(var.limit_usd)
  limit_unit   = "USD"
  time_unit    = "ANNUALLY" # covers the whole bounded evaluation window (resolved FR-006); no
                            # monthly reset — the $200 is a one-time ceiling, not a recurring budget

  dynamic "notification" {
    for_each = [50, 80, 100]
    content {
      comparison_operator       = "GREATER_THAN"
      threshold                 = notification.value
      threshold_type            = "PERCENTAGE"
      notification_type         = "ACTUAL"
      subscriber_sns_topic_arns = [aws_sns_topic.budget_alerts.arn]
    }
  }
}
