# Least-privilege instance role for the Keycloak box. Exactly three grants, mirroring
# modules/app_instance/iam.tf's structure:
#
#   1. SSM Session Manager core — the ONLY administrative access path. There is no SSH key pair
#      and no port 22 in the security group (035 research.md Decision 9).
#   2. ECR read — so `docker pull` of the pre-built Keycloak image works.
#   3. Read THIS INSTANCE'S OWN SSM namespace (/landfall-keycloak/{environment}/*) and nothing
#      else. Notably NOT /landfall/{environment}/*: that namespace holds the session secret, the
#      Stripe keys and the application database URL, and this instance has no business reading
#      any of it.
#
# There is deliberately no Bedrock grant, no CloudWatch Logs grant (this instance uses Docker's
# default json-file driver — see main.tf's header) and no cloudwatch:PutMetricData.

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

resource "aws_iam_role" "keycloak" {
  name               = "landfall-${var.environment}-keycloak-instance"
  assume_role_policy = data.aws_iam_policy_document.assume_role.json

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

# ---- 1. SSM Session Manager (no SSH) ----
resource "aws_iam_role_policy_attachment" "ssm_session_manager" {
  role       = aws_iam_role.keycloak.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

# ---- 2. ECR pull ----
resource "aws_iam_role_policy_attachment" "ecr_read" {
  role       = aws_iam_role.keycloak.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonEC2ContainerRegistryReadOnly"
}

# ---- 3. Read only this instance's own parameter namespace ----
data "aws_iam_policy_document" "ssm_read" {
  statement {
    sid    = "ReadKeycloak${title(var.environment)}Parameters"
    effect = "Allow"
    actions = [
      "ssm:GetParameter",
      "ssm:GetParameters",
      "ssm:GetParametersByPath",
    ]
    # Both forms, for the same reason modules/secrets documents: GetParametersByPath authorizes
    # against the literal path ARN, per-parameter reads against the wildcard form.
    resources = [
      "arn:aws:ssm:*:*:parameter${local.ssm_prefix}",
      "arn:aws:ssm:*:*:parameter${local.ssm_prefix}/*",
    ]
  }

  # SecureString decryption uses the default aws/ssm key.
  statement {
    sid    = "DecryptDefaultSsmKey"
    effect = "Allow"
    actions = [
      "kms:Decrypt",
    ]
    resources = ["*"]
    condition {
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["ssm.*.amazonaws.com"]
    }
  }
}

resource "aws_iam_role_policy" "ssm_read" {
  name   = "keycloak-ssm-parameter-read"
  role   = aws_iam_role.keycloak.id
  policy = data.aws_iam_policy_document.ssm_read.json
}

resource "aws_iam_instance_profile" "keycloak" {
  name = "landfall-${var.environment}-keycloak-instance"
  role = aws_iam_role.keycloak.name
}
