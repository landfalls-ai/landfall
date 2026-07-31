# Logging module — research.md Decisions 2, 3/4, 6. One CloudWatch log group per service in this
# environment, plus one daily volume-spike alarm. Terraform is the ONLY thing that ever creates a
# log group here (see docker-compose.yml.tftpl's `awslogs-create-group: "false"`).
#
# Explicit retention is load-bearing, not cosmetic: a log group auto-created by the awslogs
# driver (awslogs-create-group: "true") defaults to retention = Never Expire. That single default,
# unnoticed, is this feature's single largest silent-cost risk — it would quietly convert "5GB of
# free storage" into a permanently growing bill. Declaring every group here with an explicit
# retention_in_days makes that outcome structurally unreachable (contracts/log-groups.md G2/M3).

resource "aws_cloudwatch_log_group" "this" {
  for_each = toset(var.services)

  name              = "/landfall/${var.environment}/${each.key}"
  retention_in_days = lookup(var.retention_days, each.key, var.retention_days["default"])

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

# One alarm per environment, summing AWS/Logs' IncomingBytes across every group this environment
# owns via metric-math (research.md Decision 6). AWS/Logs is an AWS-PROVIDED metric — no
# custom-metric charge — and this is alarm 1 of 2 this feature creates, well inside the always-free
# allowance of 10.
resource "aws_cloudwatch_metric_alarm" "daily_ingest" {
  alarm_name          = "landfall-${var.environment}-log-ingest-daily"
  alarm_description   = "Daily CloudWatch Logs ingest across all /landfall/${var.environment}/* groups exceeded ${var.daily_ingest_alarm_bytes} bytes. Notification-only — nothing throttles or disables collection (FR-005). See deploy/aws/README.md's Logs runbook for the response ladder."
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 1
  threshold           = var.daily_ingest_alarm_bytes
  # A quiet day (zero ingest, e.g. before the first deploy) must not alarm.
  treat_missing_data = "notBreaching"
  alarm_actions      = [var.sns_topic_arn]

  # One sub-query per log group (return_data = false — these only feed the SUM expression below),
  # keyed by the dynamic block's own list index so the id is stable and unique per service.
  dynamic "metric_query" {
    for_each = var.services
    content {
      id = "m${metric_query.key}"
      metric {
        metric_name = "IncomingBytes"
        namespace   = "AWS/Logs"
        period      = 86400 # 1 day — this is a daily volume signal, not a real-time one
        stat        = "Sum"
        dimensions = {
          LogGroupName = aws_cloudwatch_log_group.this[metric_query.value].name
        }
      }
      return_data = false
    }
  }

  metric_query {
    id          = "total"
    expression  = "SUM(METRICS())"
    label       = "Total daily ingest bytes across ${var.environment}"
    return_data = true
  }
}
