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

# Private by default. Feature 025's original posture ("no presigned URL, no
# public object") was amended by 20260825-service-extraction-roadmap US5 for
# the UPLOAD direction only: member-gated, single-use presigned PUTs land
# under the `pending/` prefix and become visible only after server-side
# verification copies them to a canonical key. Reads are still always proxied
# through the API; nothing is ever public (the access block below is
# unchanged — presigned requests are authenticated, not public).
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


# 20260825-service-extraction-roadmap US5 (PR #2008 review, blocking finding 3):
# a grant whose upload is never finalized leaves bytes under `pending/` with no
# other cleanup path — this rule is the reaper. One day is generous against the
# grant's own 5-minute TTL; finalized artifacts live at canonical keys and are
# untouched by this filter.
resource "aws_s3_bucket_lifecycle_configuration" "artifacts" {
  bucket = aws_s3_bucket.artifacts.id

  rule {
    id     = "expire-abandoned-pending-uploads"
    status = "Enabled"

    filter {
      prefix = "pending/"
    }

    expiration {
      days = 1
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}
