# AI guardrails module: the infrastructure half of specs/20261010-cost-guardrails/.
#
# The application half (the usage ledger, the per-organization caps, the kill switch, the Bedrock
# fair-share limiter) is in apps/core-api/src/ai-guardrails. This module does three things for it:
#
#   1. Emits every limit as an SSM parameter value (output `ssm_values`), which the calling root
#      merges into module.secrets. A /landfall/<env>/<NAME> parameter becomes a NAME=value line in
#      the instance's .env when render-env.sh next runs (render-env.sh.tftpl), and every compose
#      service reads .env through env_file, so no compose or user_data template needs to change. That
#      matters: user_data.sh.tftpl is part of the instance's replace hash. Apply parameters one at a
#      time with -target on the specific parameter, diff the re-rendered .env, then restart with
#      deploy/aws/scripts/staged-service-rollout.sh. NEVER the redeploy_compose target: see
#      docs/runbooks/ai-guardrails.md, "Roll out a change safely".
#   2. Raises CloudWatch alarms on the Bedrock models the app invokes (throttles, invocations,
#      tokens), to a dedicated email-only topic.
#   3. Owns nothing account-wide. The monthly budget and the cost anomaly monitor are singletons and
#      live in modules/budget, instantiated once from envs/shared.
#
# Nothing here enables anything that costs money, and no parameter changes behaviour until the app
# image that reads it is deployed. Every default equals the app's own default.

locals {
  chat_model      = var.bedrock_chat_model_id
  embedding_model = var.bedrock_embedding_model_id
  name_prefix     = "landfall-${var.environment}-ai"

  # STARTING VALUES, chosen to stop abuse rather than to fit measured use (there is no usage data
  # until the ledger has run for a while). They equal the defaults in the app's config schema.
  default_limits = {
    global_calls_per_day             = 200
    diagnosis_runs_per_incident      = 3
    diagnosis_runs_per_org_per_day   = 20
    diagnosis_cooldown_seconds       = 120
    incidents_per_org_per_day        = 10
    chat_replies_per_org_per_day     = 200
    learning_passes_per_org_per_day  = 10
    architecture_ingests_per_org_day = 10
    embedding_calls_per_org_per_day  = 2000
    # Lowered from 40 and 120000 (review S7): the worst case of a run is (model calls) x (input tokens per
    # call), and 25 x 60000 is a bounded 1.5M input tokens. See the arithmetic in the runbook.
    agent_max_model_calls  = 25
    agent_max_tool_calls   = 60
    agent_max_input_tokens = 60000
    # The shared Haiku 4.5 quota was about 10 requests a minute on 2026-10-04 (model.mjs). 8 leaves
    # headroom for the embedding client and the retries the SDK makes on its own.
    bedrock_rpm_budget  = 8
    bedrock_org_rpm_max = 6
    # Longer than one 60 second window, so a single full window is always waited out (review M2).
    bedrock_rpm_max_wait_ms = 70000
    artifacts_max_per_org   = 200
    # 500 MiB.
    artifacts_max_bytes_per_org = 524288000
    # Widgets are timeline events, not rows, so the cap is on BUILDS in a rolling 24 hours: each
    # build runs sandbox compute and (for the model-chosen ones) model tokens.
    widget_builds_per_org_per_day = 100
    invites_max_per_org_per_day   = 20
    orgs_max_per_user             = 2
    signup_max_per_ip_per_day     = 20
    signup_max_per_email_per_hour = 5
  }
  limits = merge(local.default_limits, var.limits)

  # Every value is a string: SSM parameters are strings. An empty value is dropped by the secrets
  # module (SSM refuses an empty parameter), which is exactly "unset" for the app.
  ssm_values = {
    AI_ENABLED                         = tostring(var.ai_enabled)
    AI_REQUIRE_VERIFIED_EMAIL_SINCE    = var.ai_require_verified_email_since
    AI_GLOBAL_CALLS_PER_DAY            = tostring(local.limits.global_calls_per_day)
    AI_DIAGNOSIS_RUNS_PER_INCIDENT     = tostring(local.limits.diagnosis_runs_per_incident)
    AI_DIAGNOSIS_RUNS_PER_ORG_PER_DAY  = tostring(local.limits.diagnosis_runs_per_org_per_day)
    AI_DIAGNOSIS_COOLDOWN_SECONDS      = tostring(local.limits.diagnosis_cooldown_seconds)
    AI_INCIDENTS_PER_ORG_PER_DAY       = tostring(local.limits.incidents_per_org_per_day)
    AI_CHAT_REPLIES_PER_ORG_PER_DAY    = tostring(local.limits.chat_replies_per_org_per_day)
    AI_LEARNING_PASSES_PER_ORG_PER_DAY = tostring(local.limits.learning_passes_per_org_per_day)
    AI_ARCH_INGESTS_PER_ORG_PER_DAY    = tostring(local.limits.architecture_ingests_per_org_day)
    AI_EMBEDDING_CALLS_PER_ORG_PER_DAY = tostring(local.limits.embedding_calls_per_org_per_day)
    AI_AGENT_MAX_MODEL_CALLS           = tostring(local.limits.agent_max_model_calls)
    AI_AGENT_MAX_TOOL_CALLS            = tostring(local.limits.agent_max_tool_calls)
    AI_AGENT_MAX_INPUT_TOKENS          = tostring(local.limits.agent_max_input_tokens)
    AI_BEDROCK_RPM_BUDGET              = tostring(local.limits.bedrock_rpm_budget)
    AI_BEDROCK_ORG_RPM_MAX             = tostring(local.limits.bedrock_org_rpm_max)
    AI_BEDROCK_RPM_MAX_WAIT_MS         = tostring(local.limits.bedrock_rpm_max_wait_ms)
    ARTIFACTS_MAX_PER_ORG              = tostring(local.limits.artifacts_max_per_org)
    ARTIFACTS_MAX_BYTES_PER_ORG        = tostring(local.limits.artifacts_max_bytes_per_org)
    WIDGET_BUILDS_PER_ORG_PER_DAY      = tostring(local.limits.widget_builds_per_org_per_day)
    INVITES_MAX_PER_ORG_PER_DAY        = tostring(local.limits.invites_max_per_org_per_day)
    ORGS_MAX_PER_USER                  = tostring(local.limits.orgs_max_per_user)
    SIGNUP_MAX_PER_IP_PER_DAY          = tostring(local.limits.signup_max_per_ip_per_day)
    SIGNUP_MAX_PER_EMAIL_PER_HOUR      = tostring(local.limits.signup_max_per_email_per_hour)
    SIGNUP_BLOCKED_EMAIL_DOMAINS       = var.signup_blocked_email_domains
    TURNSTILE_SECRET_KEY               = var.turnstile_secret_key
    AI_PRICE_TABLE_JSON                = var.ai_price_table_json
  }
}

# ---- Alert topic: email only, deliberately outside Landfall ----

resource "aws_sns_topic" "ai_spend" {
  name              = "${local.name_prefix}-spend-alerts"
  signature_version = 2

  tags = {
    environment = var.environment
    project     = "landfall"
    purpose     = "ai-spend-guardrails"
  }
}

resource "aws_sns_topic_subscription" "ai_spend_email" {
  topic_arn = aws_sns_topic.ai_spend.arn
  protocol  = "email"
  endpoint  = var.alert_email
  # AWS requires the recipient to click a confirmation link on first apply.
}

# ---- Alarms on the chat model ----
#
# AWS/Bedrock publishes per-model metrics in the region the call is made in. For a cross-region
# inference profile the ModelId dimension is expected to be the profile id (the value the app
# passes as BEDROCK_MODEL_ID), but this was not verified against a live account (no AWS access in
# the session that wrote this). If an alarm shows INSUFFICIENT_DATA while the app is busy, the
# dimension value is wrong: read the real one with
#   aws cloudwatch list-metrics --namespace AWS/Bedrock --metric-name Invocations
# and set bedrock_chat_model_id to match. treat_missing_data = notBreaching keeps a wrong
# dimension from raising a false alarm, at the cost of it also never raising a true one.

resource "aws_cloudwatch_metric_alarm" "chat_throttles" {
  alarm_name          = "${local.name_prefix}-chat-throttles"
  alarm_description   = "Bedrock throttled the chat model repeatedly. The shared per-minute quota is the only hard ceiling and every tenant draws on it, so one heavy organization can starve the rest. Check the per-organization usage report (docs/runbooks/ai-guardrails.md) and consider disabling the organization's AI."
  namespace           = "AWS/Bedrock"
  metric_name         = "InvocationThrottles"
  dimensions          = { ModelId = local.chat_model }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = var.throttle_alarm_threshold
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.ai_spend.arn]
  ok_actions          = [aws_sns_topic.ai_spend.arn]

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

resource "aws_cloudwatch_metric_alarm" "chat_invocations" {
  alarm_name          = "${local.name_prefix}-chat-invocations-per-hour"
  alarm_description   = "The chat model was invoked unusually often this hour: the shared quota is close to saturated for a full hour."
  namespace           = "AWS/Bedrock"
  metric_name         = "Invocations"
  dimensions          = { ModelId = local.chat_model }
  statistic           = "Sum"
  period              = 3600
  evaluation_periods  = 1
  threshold           = var.invocations_per_hour_alarm_threshold
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.ai_spend.arn]
  ok_actions          = [aws_sns_topic.ai_spend.arn]

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

# Input plus output tokens, as one metric-math alarm. CloudWatch evaluates the expression only
# for periods in which both inputs have data, which is fine for a tripwire.
resource "aws_cloudwatch_metric_alarm" "chat_tokens" {
  alarm_name          = "${local.name_prefix}-chat-tokens-per-hour"
  alarm_description   = "The chat model processed an unusual number of tokens this hour. This is the closest CloudWatch signal to spend: Bedrock bills by token."
  evaluation_periods  = 1
  threshold           = var.tokens_per_hour_alarm_threshold
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.ai_spend.arn]
  ok_actions          = [aws_sns_topic.ai_spend.arn]

  metric_query {
    id = "in"
    metric {
      namespace   = "AWS/Bedrock"
      metric_name = "InputTokenCount"
      dimensions  = { ModelId = local.chat_model }
      period      = 3600
      stat        = "Sum"
    }
  }

  metric_query {
    id = "out"
    metric {
      namespace   = "AWS/Bedrock"
      metric_name = "OutputTokenCount"
      dimensions  = { ModelId = local.chat_model }
      period      = 3600
      stat        = "Sum"
    }
  }

  metric_query {
    id          = "total"
    expression  = "in + out"
    label       = "Tokens per hour"
    return_data = true
  }

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

# ---- The guard failing open must be audible (review S1) ----
#
# When the AI guard itself breaks (the ledger database errors, a migration did not run), investigations and
# chat replies still go ahead, because an outage of incident handling is worse than a missed cap. That makes
# the failure silent: every limit has stopped working and nothing says so. The app therefore writes a stable
# marker on every such event (apps/core-api/src/ai-guardrails/ai-guardrails.service.ts: FAIL_OPEN_MARKER and
# BOOT_CHECK_MARKER), and these count it. Any occurrence in five minutes raises the alarm.

resource "aws_cloudwatch_log_metric_filter" "guard_failures" {
  for_each = toset(var.app_log_groups)

  name           = "${local.name_prefix}-guard-failures"
  log_group_name = each.value
  pattern        = "?AI_GUARDRAIL_FAIL_OPEN ?AI_GUARDRAIL_BOOT_CHECK_FAILED"

  metric_transformation {
    name          = "GuardFailures"
    namespace     = "Landfall/AiGuardrails"
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_metric_alarm" "guard_failures" {
  count = length(var.app_log_groups) > 0 ? 1 : 0

  alarm_name          = "${local.name_prefix}-guard-failing-open"
  alarm_description   = "The AI guard failed open or found its usage ledger unusable, so the per-organization and global AI caps are NOT being enforced. Check the core-api logs for AI_GUARDRAIL_FAIL_OPEN or AI_GUARDRAIL_BOOT_CHECK_FAILED, and that migration 0074 ran and the app role can read and write ai_usage_events. See docs/runbooks/ai-guardrails.md."
  namespace           = "Landfall/AiGuardrails"
  metric_name         = "GuardFailures"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.ai_spend.arn]
  ok_actions          = [aws_sns_topic.ai_spend.arn]

  tags = {
    environment = var.environment
    project     = "landfall"
  }

  depends_on = [aws_cloudwatch_log_metric_filter.guard_failures]
}

resource "aws_cloudwatch_metric_alarm" "embedding_invocations" {
  alarm_name          = "${local.name_prefix}-embedding-invocations-per-hour"
  alarm_description   = "The embedding model was invoked unusually often this hour. Every organization-memory write and every memory lookup embeds text, so a loop in either shows up here first."
  namespace           = "AWS/Bedrock"
  metric_name         = "Invocations"
  dimensions          = { ModelId = local.embedding_model }
  statistic           = "Sum"
  period              = 3600
  evaluation_periods  = 1
  threshold           = var.embedding_invocations_per_hour_alarm_threshold
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.ai_spend.arn]
  ok_actions          = [aws_sns_topic.ai_spend.arn]

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}
