# Spend guards added by specs/20261010-cost-guardrails/ (Layer 5). Both resources are account-wide
# singletons, so they live in this module, which is instantiated once from envs/shared.
#
# The existing `aws_budgets_budget.combined` in main.tf is NOT changed. It is a one-time credit
# ceiling (time_unit ANNUALLY, see its own comment) and it is the budget the per-environment Budget
# Actions in ./action point at by name. Changing its time unit would change what the stop-compute
# action fires on, and the AWS provider may replace the budget (and so its actions) when the unit
# changes. A second budget is additive and cannot disturb the circuit breaker.

# ---- A recurring monthly budget: notify only, no action ----
#
# The annual ceiling answers "have we spent the credit"; it says nothing about a bad month. This
# one resets every month and only notifies (no action, so it can never stop production). 50, 80 and
# 100 percent of actual spend, plus a forecast alert at 100 percent, which fires before the money
# is gone rather than after.
#
# The default is a PLACEHOLDER, not a measurement: no monthly spend baseline was available when
# this was written. The operator should set monthly_limit_usd from the cost report. 0 removes it.

resource "aws_budgets_budget" "monthly" {
  count = var.monthly_limit_usd > 0 ? 1 : 0

  name         = "${var.budget_name}-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_limit_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  # Same reasoning as the combined budget: without this block AWS defaults IncludeCredit to true
  # and credits hide real consumption, so no notification could fire.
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

  notification {
    comparison_operator       = "GREATER_THAN"
    threshold                 = 100
    threshold_type            = "PERCENTAGE"
    notification_type         = "FORECASTED"
    subscriber_sns_topic_arns = [aws_sns_topic.budget_alerts.arn]
  }
}

# ---- Cost Anomaly Detection ----
#
# A budget needs a number chosen in advance. An anomaly monitor learns each service's normal
# daily spend and flags a departure from it, which is the right tool for "something started
# calling Bedrock in a loop". It watches every AWS service, so Anthropic models on Bedrock (which
# are billed under their own service names, for example "Claude Haiku 4.5 (Amazon Bedrock
# Edition)") are covered without naming them.
#
# DAILY email summary rather than an immediate SNS alert: an immediate subscriber needs an SNS
# topic policy that lets the Cost Explorer service publish, which is one more thing to get wrong
# for no gain at this scale. The existing twice-daily cost report (modules/cost_report) is the
# other daily spend notification, and it already lists spend by service.

resource "aws_ce_anomaly_monitor" "services" {
  name              = "landfall-service-anomalies"
  monitor_type      = "DIMENSIONAL"
  monitor_dimension = "SERVICE"
}

resource "aws_ce_anomaly_subscription" "daily" {
  name             = "landfall-anomalies-daily"
  frequency        = "DAILY"
  monitor_arn_list = [aws_ce_anomaly_monitor.services.arn]

  subscriber {
    type    = "EMAIL"
    address = var.alert_email
  }

  threshold_expression {
    dimension {
      key           = "ANOMALY_TOTAL_IMPACT_ABSOLUTE"
      match_options = ["GREATER_THAN_OR_EQUAL"]
      values        = [tostring(var.anomaly_threshold_usd)]
    }
  }
}
