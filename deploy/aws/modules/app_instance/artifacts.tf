# artifacts.tf — the S3 bucket backing `ObjectStore`/`S3ObjectStore` (feature
# 025, extended by 051). Feature 20260812-010632 (US3, T037): confirmed via a
# live incident (a process audit of incident #27) that this bucket has never
# existed on real AWS and the instance role has never had any `s3:` grant at
# all — every artifact upload on this deployment has failed with `AccessDenied`
# since the feature that added S3-backed artifacts shipped.
#
# "Terraform owns the resource, the app just uses it" — the SAME pattern
# `modules/logging` already established for CloudWatch Logs groups (see
# iam.tf's 3a comment): the bucket is provisioned here, and the app's own
# `S3ObjectStore.ensureBucket()` (apps/core-api/src/object-store/
# s3-object-store.ts, T035) now does a `HeadBucket` existence check on real
# AWS instead of attempting to create it — deliberately NO `s3:CreateBucket`
# grant below, mirroring `logs_write`'s deliberate absence of
# `logs:CreateLogGroup`.

resource "aws_s3_bucket" "artifacts" {
  bucket = "landfall-${var.environment}-artifacts"

  tags = {
    environment = var.environment
    feature     = "025-shared-artifacts"
  }
}

# Private by default — artifact bytes are proxied through the authenticated
# member-gated API (feature 025's own design: "bytes are proxied, never
# signed... no presigned URL, no public object, no bucket name in any
# response"), never served directly from the bucket.
resource "aws_s3_bucket_public_access_block" "artifacts" {
  bucket = aws_s3_bucket.artifacts.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "artifacts" {
  bucket = aws_s3_bucket.artifacts.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# ---- IAM: scoped read/write on THIS bucket only, never s3:CreateBucket ----
data "aws_iam_policy_document" "artifacts_s3" {
  statement {
    sid    = "ArtifactsBucketReadWrite"
    effect = "Allow"
    actions = [
      "s3:GetObject",
      "s3:PutObject",
      "s3:DeleteObject",
      "s3:ListBucket",
    ]
    resources = [
      aws_s3_bucket.artifacts.arn,
      "${aws_s3_bucket.artifacts.arn}/*",
    ]
  }
}

resource "aws_iam_role_policy" "artifacts_s3" {
  name   = "artifacts-s3-scoped"
  role   = aws_iam_role.instance.id
  policy = data.aws_iam_policy_document.artifacts_s3.json
}
