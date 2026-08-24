# Observability instance IAM — least-privilege, mirroring modules/keycloak's shape:
#   1. SSM core (Session Manager + Run Command target) — the only admin path, no SSH.
#   2. Read exactly THIS instance's own /landfall-obs/{environment}/* parameters.
#   3. The SAME scoped CloudWatch-Logs write policy the app instance carries
#      (modules/logging's write_policy_json): the five services keep their existing
#      /landfall/{environment}/* groups — only the writing instance changed.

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

resource "aws_iam_role" "observability" {
  name               = "landfall-${var.environment}-observability"
  assume_role_policy = data.aws_iam_policy_document.assume_role.json

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

resource "aws_iam_role_policy_attachment" "ssm_core" {
  role       = aws_iam_role.observability.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

data "aws_iam_policy_document" "ssm_params" {
  statement {
    effect  = "Allow"
    actions = ["ssm:GetParameter", "ssm:GetParameters", "ssm:GetParametersByPath"]
    resources = [
      "arn:aws:ssm:*:*:parameter/landfall-obs/${var.environment}/*",
    ]
  }
}

resource "aws_iam_role_policy" "ssm_params" {
  name   = "ssm-params-read"
  role   = aws_iam_role.observability.id
  policy = data.aws_iam_policy_document.ssm_params.json
}

resource "aws_iam_role_policy" "logs_write" {
  name   = "logs-write-scoped"
  role   = aws_iam_role.observability.id
  policy = var.logs_write_policy_json
}

resource "aws_iam_instance_profile" "observability" {
  name = "landfall-${var.environment}-observability"
  role = aws_iam_role.observability.name
}
