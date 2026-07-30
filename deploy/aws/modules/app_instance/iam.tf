# Least-privilege instance role — FR-011. Exactly four grants, no wildcards beyond what's
# genuinely required:
#   1. Read this environment's SSM parameter namespace (secrets module's policy).
#   2. AWS-managed SSM Session Manager core policy — the only administrative access path,
#      no SSH key pair exists for this instance (research.md Decision 9).
#   3. CloudWatch Logs/metrics write, for the instance's own operational visibility.
#   4. bedrock:InvokeModel*, scoped to the specific Claude model ARN(s) — research.md Decision 13.

data "aws_iam_policy_document" "assume_role" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "instance" {
  name               = "landfall-${var.environment}-app-instance"
  assume_role_policy = data.aws_iam_policy_document.assume_role.json

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

# ---- 1. SSM parameter read (from the secrets module) ----
resource "aws_iam_role_policy" "ssm_read" {
  name   = "ssm-parameter-read"
  role   = aws_iam_role.instance.id
  policy = var.secrets_read_policy_json
}

# ---- 2. SSM Session Manager (no SSH — research.md Decision 9) ----
resource "aws_iam_role_policy_attachment" "ssm_session_manager" {
  role       = aws_iam_role.instance.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

# ---- 3. CloudWatch Logs/metrics write ----
data "aws_iam_policy_document" "cloudwatch" {
  statement {
    sid    = "WriteOwnLogsAndMetrics"
    effect = "Allow"
    actions = [
      "logs:CreateLogGroup",
      "logs:CreateLogStream",
      "logs:PutLogEvents",
      "logs:DescribeLogStreams",
      "cloudwatch:PutMetricData",
    ]
    resources = ["*"] # CloudWatch Logs/metrics actions don't support fine-grained resource ARNs for this shape
  }
}

resource "aws_iam_role_policy" "cloudwatch" {
  name   = "cloudwatch-write"
  role   = aws_iam_role.instance.id
  policy = data.aws_iam_policy_document.cloudwatch.json
}

# ---- 4. Bedrock — scoped to specific model ARNs only, never bedrock:* / Resource "*" ----
data "aws_iam_policy_document" "bedrock" {
  statement {
    sid    = "InvokeDiagnosisAgentModelsOnly"
    effect = "Allow"
    actions = [
      "bedrock:InvokeModel",
      "bedrock:InvokeModelWithResponseStream",
    ]
    resources = var.bedrock_model_arns
  }
}

resource "aws_iam_role_policy" "bedrock" {
  name   = "bedrock-invoke-scoped"
  role   = aws_iam_role.instance.id
  policy = data.aws_iam_policy_document.bedrock.json
}

# ---- ECR pull (for docker compose pull on the instance itself) ----
resource "aws_iam_role_policy_attachment" "ecr_read" {
  role       = aws_iam_role.instance.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonEC2ContainerRegistryReadOnly"
}

# ---- 5. Read the rendered docker-compose.yml/Caddyfile (feature 036) ----
# A separate namespace/statement from grant 1 above (secrets_read_policy_json only covers
# /landfall/${environment}/*) — see main.tf's aws_ssm_parameter.docker_compose/caddyfile comment
# for why these live outside that path.
data "aws_iam_policy_document" "compose_read" {
  statement {
    sid    = "ReadRenderedComposeFiles"
    effect = "Allow"
    actions = [
      "ssm:GetParameter",
    ]
    resources = [
      "arn:aws:ssm:*:*:parameter/landfall-compose/${var.environment}/*",
    ]
  }
}

resource "aws_iam_role_policy" "compose_read" {
  name   = "ssm-compose-read"
  role   = aws_iam_role.instance.id
  policy = data.aws_iam_policy_document.compose_read.json
}

resource "aws_iam_instance_profile" "instance" {
  name = "landfall-${var.environment}-app-instance"
  role = aws_iam_role.instance.name
}
