# The stale-lab stopper: every 15 minutes, stop the lab instance when it has run longer than max_hours
# since its last start (unless its landfall:keep-until tag says later), or when it has idled.
data "archive_file" "stopper" {
  type        = "zip"
  source_file = "${path.module}/lambda/stopper.py"
  output_path = "${path.module}/lambda/stopper.zip"
}

resource "aws_iam_role" "stopper" {
  name = "${var.name}-stopper"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy" "stopper" {
  name = "stop-the-lab"
  role = aws_iam_role.stopper.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["ec2:DescribeInstances", "cloudwatch:GetMetricStatistics"], Resource = "*" },
      {
        Effect    = "Allow"
        Action    = "ec2:StopInstances"
        Resource  = "arn:aws:ec2:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:instance/*"
        Condition = { StringEquals = { "aws:ResourceTag/landfall:demo-lab" = "true" } }
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.stopper.arn}:*"
      },
    ]
  })
}

resource "aws_cloudwatch_log_group" "stopper" {
  name              = "/aws/lambda/${var.name}-stopper"
  retention_in_days = 14
}

resource "aws_lambda_function" "stopper" {
  function_name    = "${var.name}-stopper"
  role             = aws_iam_role.stopper.arn
  runtime          = "python3.13"
  handler          = "stopper.handler"
  filename         = data.archive_file.stopper.output_path
  source_code_hash = data.archive_file.stopper.output_base64sha256
  timeout          = 30
  architectures    = ["arm64"]
  environment {
    variables = {
      MAX_HOURS    = tostring(var.max_hours)
      IDLE_MINUTES = tostring(var.idle_minutes)
    }
  }
  depends_on = [aws_cloudwatch_log_group.stopper]
}

resource "aws_cloudwatch_event_rule" "stopper" {
  name                = "${var.name}-stopper"
  schedule_expression = "rate(15 minutes)"
}

resource "aws_cloudwatch_event_target" "stopper" {
  rule = aws_cloudwatch_event_rule.stopper.name
  arn  = aws_lambda_function.stopper.arn
}

resource "aws_lambda_permission" "stopper" {
  statement_id  = "events"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.stopper.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.stopper.arn
}
