# Cost report module (PR #138) — twice-daily AWS cost email (Cost Explorer -> Lambda -> SES),
# fired by EventBridge Scheduler at 07:00 and 19:00 Asia/Jerusalem (DST-safe: EventBridge
# Scheduler's schedule_expression_timezone handles the twice-yearly Israel DST shift itself,
# unlike a fixed-UTC cron which would drift by an hour half the year). Instantiated once, in
# deploy/aws/envs/shared/, alongside the (also account-wide) $200 budget guardrail.
#
# Feature 039 (specs/039-budget-observability-logs/) extended this module with the "Log volume
# (month-to-date)" section below — see the cloudwatch_metrics IAM statement and
# var.log_group_prefixes. This comment used to say "feature 039" itself, before 039 existed as a
# real spec; retagged to PR #138 so there's only one 039 in this codebase (research.md preamble,
# task T036).

# ---------------------------------------------------------------------------
# SES: verify the domain so any @<domain_name> address can send. Verifying the
# whole domain (rather than a single address) also means the recipient address
# counts as a verified identity for SES sandbox-mode sending, since it's under
# the same verified domain — no separate recipient verification/production
# access request needed for this single-recipient use case.
# ---------------------------------------------------------------------------

resource "aws_ses_domain_identity" "this" {
  domain = var.domain_name
}

resource "aws_route53_record" "ses_verification" {
  zone_id = var.zone_id
  name    = "_amazonses.${var.domain_name}"
  type    = "TXT"
  ttl     = 600
  records = [aws_ses_domain_identity.this.verification_token]
}

resource "aws_ses_domain_identity_verification" "this" {
  domain = aws_ses_domain_identity.this.id

  depends_on = [aws_route53_record.ses_verification]
}

resource "aws_ses_domain_dkim" "this" {
  domain = aws_ses_domain_identity.this.domain
}

resource "aws_route53_record" "dkim" {
  count   = 3
  zone_id = var.zone_id
  name    = "${aws_ses_domain_dkim.this.dkim_tokens[count.index]}._domainkey.${var.domain_name}"
  type    = "CNAME"
  ttl     = 600
  records = ["${aws_ses_domain_dkim.this.dkim_tokens[count.index]}.dkim.amazonses.com"]
}

# ---------------------------------------------------------------------------
# Lambda: builds its own deployment package (npm install --production, then
# zip) the same way images.tf builds container images elsewhere in this repo
# — a null_resource triggered by a hash of package.json, so it only re-runs
# when the dependency list actually changes.
# ---------------------------------------------------------------------------

resource "null_resource" "npm_install" {
  triggers = {
    package_json_hash = filesha256("${path.module}/lambda/package.json")
  }

  provisioner "local-exec" {
    command     = "npm install --production --no-audit --no-fund"
    working_dir = "${path.module}/lambda"
  }
}

data "archive_file" "lambda_zip" {
  type        = "zip"
  source_dir  = "${path.module}/lambda"
  output_path = "${path.module}/lambda.zip"
  excludes    = ["package-lock.json"]

  depends_on = [null_resource.npm_install]
}

resource "aws_iam_role" "lambda" {
  name = "landfall-cost-report-lambda"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "lambda_basic_execution" {
  role       = aws_iam_role.lambda.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# Least-privilege: read-only Cost Explorer + read-only CloudWatch metrics + send-only SES,
# nothing else.
resource "aws_iam_role_policy" "lambda_cost_and_email" {
  name = "cost-explorer-and-ses"
  role = aws_iam_role.lambda.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["ce:GetCostAndUsage"]
        Resource = "*" # Cost Explorer's API does not support resource-level scoping
      },
      {
        # Feature 039's "Log volume" section. GetMetricData is the action
        # contracts/module-interface.md names explicitly. ListMetrics is ALSO required and is a
        # deviation from that contract's stated single-action list, discovered while implementing:
        # AWS/Logs' IncomingBytes metric has no server-side "log group name starts with" filter,
        # so the only way to sum a whole environment's ingest from a PREFIX (rather than an
        # explicit list of group names) is to enumerate every reporting log group via
        # ListMetrics and filter client-side. Both actions are read-only and, like
        # ce:GetCostAndUsage above, neither CloudWatch API supports resource-level scoping for
        # these action shapes.
        Effect   = "Allow"
        Action   = ["cloudwatch:GetMetricData", "cloudwatch:ListMetrics"]
        Resource = "*"
      },
      {
        Effect   = "Allow"
        Action   = ["ses:SendEmail"]
        Resource = "*"
        Condition = {
          StringEquals = {
            "ses:FromAddress" = var.from_email
          }
        }
      }
    ]
  })
}

resource "aws_lambda_function" "cost_report" {
  function_name = "landfall-cost-report"
  role          = aws_iam_role.lambda.arn
  handler       = "index.handler"
  runtime       = "nodejs20.x"
  timeout       = 30
  memory_size   = 128

  filename         = data.archive_file.lambda_zip.output_path
  source_code_hash = data.archive_file.lambda_zip.output_base64sha256

  environment {
    variables = {
      FROM_EMAIL         = var.from_email
      TO_EMAIL           = var.to_email
      BUDGET_LIMIT_USD   = tostring(var.budget_limit_usd)
      LOG_GROUP_PREFIXES = join(",", var.log_group_prefixes) # feature 039
    }
  }

  depends_on = [aws_iam_role_policy_attachment.lambda_basic_execution]
}

resource "aws_cloudwatch_log_group" "lambda" {
  name              = "/aws/lambda/${aws_lambda_function.cost_report.function_name}"
  retention_in_days = 30
}

# ---------------------------------------------------------------------------
# EventBridge Scheduler: two fixed times, timezone-aware (DST-safe).
# ---------------------------------------------------------------------------

resource "aws_iam_role" "scheduler" {
  name = "landfall-cost-report-scheduler"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "scheduler.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "scheduler_invoke_lambda" {
  name = "invoke-cost-report-lambda"
  role = aws_iam_role.scheduler.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "lambda:InvokeFunction"
      Resource = aws_lambda_function.cost_report.arn
    }]
  })
}

resource "aws_scheduler_schedule" "morning" {
  name       = "landfall-cost-report-morning"
  group_name = "default"

  flexible_time_window {
    mode = "OFF"
  }

  schedule_expression          = "cron(0 7 * * ? *)"
  schedule_expression_timezone = "Asia/Jerusalem"

  target {
    arn      = aws_lambda_function.cost_report.arn
    role_arn = aws_iam_role.scheduler.arn
  }
}

resource "aws_scheduler_schedule" "evening" {
  name       = "landfall-cost-report-evening"
  group_name = "default"

  flexible_time_window {
    mode = "OFF"
  }

  schedule_expression          = "cron(0 19 * * ? *)"
  schedule_expression_timezone = "Asia/Jerusalem"

  target {
    arn      = aws_lambda_function.cost_report.arn
    role_arn = aws_iam_role.scheduler.arn
  }
}
