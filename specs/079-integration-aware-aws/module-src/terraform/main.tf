# landfall-aws-onboarding — the read-only role Landfall assumes to investigate
# incidents with your telemetry (https://docs.landfalls.ai/integrations/aws).
#
# Deliberately ~40 self-contained lines with zero registry dependencies, because
# you are trusting this role with account-wide READ: audit it in one screen.
#
# What it creates, and nothing else:
#   * one IAM role with the AWS-managed ReadOnlyAccess policy attached
#   * a trust policy allowing ONLY the Landfall platform principal you pass in,
#     and only when it presents YOUR external id (confused-deputy protection)
#
# Revocation is deleting the role. Landfall holds no key of yours at any point:
# it assumes this role at read time and receives short-lived credentials.

terraform {
  required_version = ">= 1.5"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 5.0"
    }
  }
}

data "aws_iam_policy_document" "trust" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]
    principals {
      type        = "AWS"
      identifiers = [var.landfall_principal_arn]
    }
    condition {
      test     = "StringEquals"
      variable = "sts:ExternalId"
      values   = [var.external_id]
    }
  }
}

resource "aws_iam_role" "landfall_readonly" {
  name               = var.role_name
  assume_role_policy = data.aws_iam_policy_document.trust.json
  tags = {
    managed-by = "landfall-aws-onboarding"
  }
}

resource "aws_iam_role_policy_attachment" "readonly" {
  role       = aws_iam_role.landfall_readonly.name
  policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}
