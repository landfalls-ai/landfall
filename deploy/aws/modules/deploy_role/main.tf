# The IAM role a GitHub Actions workflow assumes (via OIDC, modules/github_oidc) to redeploy ONE
# environment. Deliberately narrow — this is NOT terraform-apply-equivalent access (no ec2:*, no
# iam:*, no Terraform state bucket): it can push a new image, roll it out over SSM, and sync the
# web SPA to S3/CloudFront. Anything that changes actual infrastructure (a new resource, an IAM
# change, a database change) stays a human-run `terraform apply`, unchanged from today.
#
# Reusable per environment — instantiated from envs/dev/main.tf now, envs/prod/main.tf later with
# its own `environment`/`deploy_ref`/resource ARNs.

data "aws_caller_identity" "current" {}

locals {
  # See variables.tf's github_owner_id/github_repository_id comment for why this isn't the
  # commonly-documented "repo:OWNER/REPO:ref:REF" shape.
  github_repo_parts = split("/", var.github_repo)
  github_sub        = "repo:${local.github_repo_parts[0]}@${var.github_owner_id}/${local.github_repo_parts[1]}@${var.github_repository_id}:ref:${var.deploy_ref}"
}

data "aws_iam_policy_document" "trust" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [var.github_oidc_provider_arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    # Only a push of the EXACT ref (e.g. "refs/heads/dev") can assume this role — no PR branch, no
    # fork, no other branch or tag. StringLike (not StringEquals) only because that's the
    # documented AWS condition operator for this claim; the value itself carries no wildcard.
    condition {
      test     = "StringLike"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [local.github_sub]
    }
  }
}

resource "aws_iam_role" "deploy" {
  name               = "landfall-${var.environment}-gha-deploy"
  assume_role_policy = data.aws_iam_policy_document.trust.json

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

data "aws_iam_policy_document" "deploy" {
  statement {
    sid       = "EcrAuth"
    effect    = "Allow"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"] # API requirement — this action doesn't support resource-level scoping
  }

  statement {
    sid    = "EcrPush"
    effect = "Allow"
    actions = [
      "ecr:BatchCheckLayerAvailability",
      "ecr:InitiateLayerUpload",
      "ecr:UploadLayerPart",
      "ecr:CompleteLayerUpload",
      "ecr:PutImage",
      "ecr:BatchGetImage",
    ]
    resources = var.ecr_repository_arns
  }

  statement {
    sid    = "SsmSendCommand"
    effect = "Allow"
    actions = [
      "ssm:SendCommand",
    ]
    resources = [
      "arn:aws:ec2:${var.aws_region}:${data.aws_caller_identity.current.account_id}:instance/${var.instance_id}",
      "arn:aws:ssm:${var.aws_region}::document/AWS-RunShellScript", # AWS-owned document — empty account segment
    ]
  }

  # ssm:GetCommandInvocation and ssm:DescribeInstanceInformation do not support resource-level
  # permissions at all (AWS API limitation) — Resource: "*" is the only valid form for either.
  statement {
    sid    = "SsmReadCommandStatus"
    effect = "Allow"
    actions = [
      "ssm:GetCommandInvocation",
      "ssm:DescribeInstanceInformation",
    ]
    resources = ["*"]
  }

  statement {
    sid       = "S3SyncWebSite"
    effect    = "Allow"
    actions   = ["s3:PutObject", "s3:DeleteObject", "s3:ListBucket"]
    resources = [var.web_bucket_arn, "${var.web_bucket_arn}/*"]
  }

  statement {
    sid       = "CloudFrontInvalidate"
    effect    = "Allow"
    actions   = ["cloudfront:CreateInvalidation"]
    resources = ["arn:aws:cloudfront::${data.aws_caller_identity.current.account_id}:distribution/${var.cloudfront_distribution_id}"]
  }

  # Public docs site (apps/docs) — same shape as the web-site statements above, a separate
  # S3 bucket + CloudFront distribution via the same reusable static_site module.
  statement {
    sid       = "S3SyncDocsSite"
    effect    = "Allow"
    actions   = ["s3:PutObject", "s3:DeleteObject", "s3:ListBucket"]
    resources = [var.docs_bucket_arn, "${var.docs_bucket_arn}/*"]
  }

  statement {
    sid       = "CloudFrontInvalidateDocs"
    effect    = "Allow"
    actions   = ["cloudfront:CreateInvalidation"]
    resources = ["arn:aws:cloudfront::${data.aws_caller_identity.current.account_id}:distribution/${var.docs_cloudfront_distribution_id}"]
  }

  # Landfall Edge's download/update origin (edge-dl.landfalls.ai) — the signed
  # .pkg, the MDM ManifestURL plist, the version manifest, the Sparkle appcast
  # and both .mobileconfig profiles. Same shape as docs, but CONDITIONAL, so an
  # environment that has not instantiated static_site_edge_dl grants nothing
  # rather than producing a policy naming an empty ARN.
  #
  # ⚠️ THIS GRANT SHIPS IN THE SAME CHANGE AS THE BUCKET, ON PURPOSE. CLAUDE.md
  # records that the marketing site shipped gated behind MARKETING_DEPLOY_ENABLED
  # until this exact grant was applied — a publish pipeline that cannot publish,
  # discovered after the fact.
  dynamic "statement" {
    for_each = var.edge_bucket_arn == "" ? [] : [var.edge_bucket_arn]
    content {
      sid       = "S3SyncEdgeDownloads"
      effect    = "Allow"
      actions   = ["s3:PutObject", "s3:DeleteObject", "s3:ListBucket"]
      resources = [statement.value, "${statement.value}/*"]
    }
  }

  dynamic "statement" {
    for_each = var.edge_cloudfront_distribution_id == "" ? [] : [var.edge_cloudfront_distribution_id]
    content {
      sid       = "CloudFrontInvalidateEdgeDownloads"
      effect    = "Allow"
      actions   = ["cloudfront:CreateInvalidation"]
      resources = ["arn:aws:cloudfront::${data.aws_caller_identity.current.account_id}:distribution/${statement.value}"]
    }
  }

  # Public marketing site (apps/marketing) at the apex — same shape again, but
  # conditional: the bucket/distribution are cross-env literals (see the
  # variable's own comment), and an env that doesn't pass them grants nothing.
  dynamic "statement" {
    for_each = var.marketing_bucket_arn == "" ? [] : [var.marketing_bucket_arn]
    content {
      sid       = "S3SyncMarketingSite"
      effect    = "Allow"
      actions   = ["s3:PutObject", "s3:DeleteObject", "s3:ListBucket"]
      resources = [statement.value, "${statement.value}/*"]
    }
  }

  dynamic "statement" {
    for_each = var.marketing_cloudfront_distribution_id == "" ? [] : [var.marketing_cloudfront_distribution_id]
    content {
      sid       = "CloudFrontInvalidateMarketing"
      effect    = "Allow"
      actions   = ["cloudfront:CreateInvalidation"]
      resources = ["arn:aws:cloudfront::${data.aws_caller_identity.current.account_id}:distribution/${statement.value}"]
    }
  }
}

resource "aws_iam_role_policy" "deploy" {
  name   = "deploy"
  role   = aws_iam_role.deploy.id
  policy = data.aws_iam_policy_document.deploy.json
}
