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

# 20260822-124217-grafana — REAL DEFECT FOUND AND FIXED LIVE, not anticipated by this feature's own
# plan. The original single-alarm design (`dynamic "metric_query"` over var.services feeding one
# `SUM(METRICS())` expression) hit CloudWatch's real, confirmed-live cap of 10 RAW metrics per
# math expression the moment Grafana became the 11th service (core-api, sandbox-worker, openfga,
# caddy, nats, otel-collector, prometheus, alertmanager, loki, promtail were already sitting at
# exactly 10, zero headroom): "Error: updating CloudWatch Metric Alarm ... ValidationError: Too
# many metrics in alarm, maximum is 10". A `SEARCH()`-based expression was tried next (would have
# discovered every `/landfall/${environment}/*` log group dynamically, needing no per-service list
# at all) and ALSO confirmed live to be rejected: "ValidationError: SEARCH is not supported on
# Metric Alarms" — a real, non-obvious AWS restriction (SEARCH works in dashboards and in metric
# math used elsewhere, just not as an alarm's own metric source). Fixed by chunking `var.services`
# into groups of at most 10 and combining one partial-sum alarm per chunk under a single
# `aws_cloudwatch_composite_alarm` — the pattern AWS itself documents for scaling a metric-math
# alarm past the per-expression metric cap. This needs zero further Terraform change up to 100
# services (10 chunks); a 101st service is this same problem one level up, not sooner.
locals {
  daily_ingest_service_chunks = chunklist(var.services, 10)
}

# One partial-sum alarm per chunk of <=10 services — never read alone (hence no alarm_actions of
# its own); the composite alarm below is what operators/SNS actually see.
resource "aws_cloudwatch_metric_alarm" "daily_ingest_partial" {
  count = length(local.daily_ingest_service_chunks)

  alarm_name          = "landfall-${var.environment}-log-ingest-daily-partial-${count.index}"
  alarm_description   = "Partial daily CloudWatch Logs ingest sum (services chunk ${count.index}) — feeds the composite landfall-${var.environment}-log-ingest-daily alarm; not meant to be read or alerted on alone."
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 1
  # Proportional to this chunk's share of all services (not the flat full threshold), so an ingest
  # total evenly spread across every service still trips at roughly the same combined total the
  # original single-alarm design would have. Documented, accepted bias: an ingest spike
  # concentrated in ONE service within a chunk trips its chunk earlier than the true combined-total
  # threshold would — a false-positive-leaning approximation, not a silent under-detection risk,
  # which is the right side to err on for a notification-only alarm (FR-005) with no throttling
  # consequence.
  threshold          = var.daily_ingest_alarm_bytes * length(local.daily_ingest_service_chunks[count.index]) / length(var.services)
  treat_missing_data = "notBreaching"

  dynamic "metric_query" {
    for_each = local.daily_ingest_service_chunks[count.index]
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
    label       = "Partial daily ingest bytes (chunk ${count.index}) — ${var.environment}"
    return_data = true
  }
}

# The alarm operators/SNS actually see — fires the moment ANY chunk's partial sum exceeds ITS
# proportional threshold, which combined approximates "total daily ingest across every
# /landfall/${environment}/* group exceeded its budget" (research.md Decision 6). AWS/Logs is an
# AWS-PROVIDED metric — no custom-metric charge — and composite alarms carry their own small,
# separate always-free allowance from ordinary metric alarms.
resource "aws_cloudwatch_composite_alarm" "daily_ingest" {
  alarm_name        = "landfall-${var.environment}-log-ingest-daily"
  alarm_description = "Daily CloudWatch Logs ingest across all /landfall/${var.environment}/* groups exceeded ${var.daily_ingest_alarm_bytes} bytes (composite over ${length(local.daily_ingest_service_chunks)} partial-sum alarms — see this module's own comment for why a single metric-math alarm can no longer express this past 10 services). Notification-only — nothing throttles or disables collection (FR-005). See deploy/aws/README.md's Logs runbook for the response ladder."
  alarm_actions     = [var.sns_topic_arn]
  alarm_rule = join(" OR ", [
    for a in aws_cloudwatch_metric_alarm.daily_ingest_partial : "ALARM(\"${a.alarm_name}\")"
  ])
}
