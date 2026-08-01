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

  # Feature 040 (T046) — force SHA-256 message signatures so the ingest endpoint
  # can reject the deprecated SignatureVersion 1 (RSA-SHA1) outright.
  #
  # ⚠️ MUST BE APPLIED BEFORE aws_sns_topic_subscription.landfall_https BELOW.
  # SNS's very first delivery to a new HTTPS subscriber is the
  # SubscriptionConfirmation. If the subscription is created while the topic is
  # still on version 1, that confirmation is rejected by the endpoint and the
  # subscription NEVER confirms — a silent, confusing failure. See
  # specs/040-self-monitoring-alerts/quickstart.md §1 step 2.
  signature_version = 2

  # Feature 040 (T048) — log every FAILED HTTPS delivery to CloudWatch Logs, in
  # a place that is OUTSIDE Landfall and survives Landfall's death. This is half
  # of US3's honest answer to the self-monitoring paradox: when SNS cannot reach
  # us, SNS itself still knows (research.md Decision 12.2).
  #
  # SUCCESS feedback is deliberately left OFF (no *_success_feedback_role_arn,
  # sample rate 0): it would be pure volume against feature 039's ingest budget
  # with no diagnostic value whatsoever.
  #
  # `http_*` is the correct family here — SNS names delivery-status attributes by
  # SUBSCRIBER PROTOCOL, and Landfall subscribes over https. (There is no
  # `sns_failure_feedback_role_arn`; the email subscription produces no delivery
  # feedback at all, which is itself part of why the email channel is treated as
  # unverifiable-by-Landfall in contracts/coverage-api.md §2.)
  http_failure_feedback_role_arn = aws_iam_role.sns_feedback.arn

  tags = {
    project = "landfall"
  }
}

resource "aws_sns_topic_subscription" "budget_alerts_email" {
  topic_arn = aws_sns_topic.budget_alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
  # AWS requires the recipient to click a confirmation link — tasks.md T036 tracks this manual step.

  # Feature 040 (T047) — FR-010: this email subscription is the ONE alerting
  # channel that does not depend on Landfall being alive. It is what the operator
  # still receives when the platform is down, stopped by the Budget Action, or
  # unreachable — precisely the situations self-monitoring cannot cover itself.
  #
  # `prevent_destroy` makes removing it a deliberate, two-step act (edit this
  # block first) rather than something a refactor can do by accident. Never
  # remove it "because the app handles alerts now": the whole point is that when
  # the app does not, this still does.
  lifecycle {
    prevent_destroy = true
  }
}

# ---- Feature 040 (T048): the role SNS assumes to write delivery-status logs ----

data "aws_iam_policy_document" "sns_feedback_assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["sns.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "sns_feedback" {
  name               = "${var.budget_name}-sns-feedback"
  assume_role_policy = data.aws_iam_policy_document.sns_feedback_assume.json

  tags = {
    project = "landfall"
  }
}

data "aws_iam_policy_document" "sns_feedback" {
  statement {
    sid    = "WriteSnsDeliveryStatusLogs"
    effect = "Allow"
    actions = [
      "logs:CreateLogGroup",
      "logs:CreateLogStream",
      "logs:PutLogEvents",
      "logs:PutRetentionPolicy",
    ]
    # SNS owns the naming of these groups (sns/<region>/<account>/<topic>/Failure)
    # and creates them itself on first failure, so this cannot be narrowed to a
    # Terraform-managed group the way modules/logging's grant is.
    resources = ["arn:aws:logs:*:*:log-group:sns/*"]
  }
}

resource "aws_iam_role_policy" "sns_feedback" {
  name   = "sns-delivery-status-logs"
  role   = aws_iam_role.sns_feedback.id
  policy = data.aws_iam_policy_document.sns_feedback.json
}

# ---- Feature 040 (T049): the GAP channel — a SEPARATE topic, email only ----
#
# THE SEPARATION IS WHAT MAKES THIS LOOP-FREE, and it is not stylistic.
#
# If the delivery-failure alarm published to `budget_alerts`, then a failure to
# deliver to Landfall would fire an alarm that publishes to the very topic that
# is failing to deliver — forever. With a second topic that has NO HTTPS
# subscriber, that cycle is STRUCTURALLY IMPOSSIBLE rather than merely
# discouraged. It also means `landfall-sns-delivery-failure` can never reach the
# ingest endpoint, which is why contracts/alarm-allowlist.md §4 lists it as
# excluded "by construction, not by policy".
#
# Cost: one extra SNS topic. $0.

resource "aws_sns_topic" "selfmon_gap_alerts" {
  name              = "landfall-selfmon-gap-alerts"
  signature_version = 2

  tags = {
    project = "landfall"
    purpose = "self-monitoring-gap-channel"
  }
}

resource "aws_sns_topic_subscription" "selfmon_gap_alerts_email" {
  topic_arn = aws_sns_topic.selfmon_gap_alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email

  # Same reasoning as budget_alerts_email: this is the channel that reports that
  # the OTHER channel failed. Removing it would leave the failure silent.
  lifecycle {
    prevent_destroy = true
  }
}

# The log group SNS writes HTTPS delivery failures to. Declared here with an
# EXPLICIT retention so it cannot be auto-created with "Never Expire" (feature
# 039's single largest silent-cost lesson).
resource "aws_cloudwatch_log_group" "sns_failure" {
  name              = "sns/${var.aws_region}/${data.aws_caller_identity.current.account_id}/${aws_sns_topic.budget_alerts.name}/Failure"
  retention_in_days = 14

  tags = {
    project = "landfall"
    purpose = "sns-delivery-failure"
  }
}

data "aws_caller_identity" "current" {}

resource "aws_cloudwatch_log_metric_filter" "sns_delivery_failure" {
  name           = "landfall-sns-delivery-failure"
  log_group_name = aws_cloudwatch_log_group.sns_failure.name
  # Any entry at all in a FAILURE-only log group is, by definition, a failure.
  pattern = ""

  metric_transformation {
    name          = "SnsDeliveryFailures"
    namespace     = "Landfall/SelfMonitoring"
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_metric_alarm" "sns_delivery_failure" {
  alarm_name        = "landfall-sns-delivery-failure"
  alarm_description = "SNS could not deliver an alert to Landfall's ingest endpoint. This means an alarm fired during a window Landfall was unable to record (feature 040 FR-011). Publishes ONLY to landfall-selfmon-gap-alerts, which has no HTTPS subscriber — see modules/budget/main.tf for why that separation is load-bearing."

  comparison_operator = "GreaterThanOrEqualToThreshold"
  evaluation_periods  = 1
  threshold           = 1
  period              = 300
  statistic           = "Sum"
  metric_name         = aws_cloudwatch_log_metric_filter.sns_delivery_failure.metric_transformation[0].name
  namespace           = aws_cloudwatch_log_metric_filter.sns_delivery_failure.metric_transformation[0].namespace
  treat_missing_data  = "notBreaching"

  # ONLY the gap topic. Never aws_sns_topic.budget_alerts — that would be the
  # loop this whole arrangement exists to make impossible.
  alarm_actions = [aws_sns_topic.selfmon_gap_alerts.arn]
}

# ---- Feature 040 (T050): the HTTPS delivery path to Landfall ----

resource "aws_sns_topic_subscription" "landfall_https" {
  count = var.enable_self_monitoring ? 1 : 0

  topic_arn = aws_sns_topic.budget_alerts.arn
  protocol  = "https"
  endpoint  = var.selfmon_endpoint_url

  # The APPLICATION performs the handshake (signature-verified, topic-ARN-pinned,
  # SubscribeURL host-checked — contracts/sns-ingest.md §8). This flag only tells
  # Terraform not to block waiting for a confirmation it cannot perform itself;
  # it does not weaken anything, because the endpoint confirms only what it has
  # cryptographically verified.
  endpoint_auto_confirms = true

  # ⚠️ Depends on signature_version = 2 having already been APPLIED to the topic.
  # Terraform's implicit dependency on aws_sns_topic.budget_alerts covers the
  # ordering within a single apply; quickstart.md §1 step 2 covers the case where
  # the topic already exists at version 1.
}

resource "aws_budgets_budget" "combined" {
  name         = var.budget_name
  budget_type  = "COST"
  limit_amount = tostring(var.limit_usd)
  limit_unit   = "USD"
  time_unit    = "ANNUALLY" # covers the whole bounded evaluation window (resolved FR-006); no
  # monthly reset — the $200 is a one-time ceiling, not a recurring budget

  # Without this block AWS applies its own default of IncludeCredit = true, which subtracts
  # promotional credits before comparing spend to the limit. Everything downstream — the three
  # notifications AND the Budget Action in modules/budget/action — reads that one number, so
  # while credits cover the bill it is $0.00 and none of them can fire. See variables.tf.
  cost_types {
    include_credit = var.include_credit
  }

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
