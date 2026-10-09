# voice-egress.tf — IAM for the LiveKit Egress worker's S3 write access
# (2026-09-20, specs/20260919-voice-passive-presence). The Egress container
# mixes every voice-room participant's audio server-side and uploads the
# result straight to the SAME artifacts bucket `S3ObjectStore` already writes
# to — but unlike core-api, it can't use the instance's own IAM role
# directly: LiveKit's `S3Upload` output config is a generic S3-compatible
# client (accessKey/secret, optionally `assumeRoleArn`), not the AWS SDK
# credential chain. Same pattern as `telemetry_readonly` in iam.tf: a
# narrowly-scoped role trusted ONLY by this environment's own instance role,
# assumed via STS with zero long-lived/stored keys.

data "aws_iam_policy_document" "egress_s3_trust" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]
    principals {
      type        = "AWS"
      identifiers = [aws_iam_role.instance.arn]
    }
  }
}

resource "aws_iam_role" "egress_s3" {
  name               = "landfall-${var.environment}-egress-s3"
  assume_role_policy = data.aws_iam_policy_document.egress_s3_trust.json

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

# Write-only, and scoped to exactly the voice-recording key prefix
# (`libs/voice/src/recording.ts`'s `recordingOutputKey`:
# tenants/{tenantId}/incidents/{incidentId}/recordings/{recordingId}/mixdown{ext}) —
# tighter than `artifacts_s3`'s own grant (which core-api needs read/delete/list
# on for the rest of the artifacts feature): Egress only ever writes ONE new
# object per recording, never reads, lists, or deletes anything.
data "aws_iam_policy_document" "egress_s3_write" {
  statement {
    sid    = "WriteVoiceRecordingsOnly"
    effect = "Allow"
    actions = [
      "s3:PutObject",
    ]
    resources = [
      "${aws_s3_bucket.artifacts.arn}/tenants/*/incidents/*/recordings/*",
    ]
  }
}

resource "aws_iam_role_policy" "egress_s3_write" {
  name   = "egress-s3-write-scoped"
  role   = aws_iam_role.egress_s3.id
  policy = data.aws_iam_policy_document.egress_s3_write.json
}

# The instance role's ONLY new STS grant: assume the egress-s3 role, nothing
# else — mirrors `assume_telemetry_readonly` immediately below it in iam.tf.
data "aws_iam_policy_document" "assume_egress_s3" {
  statement {
    effect    = "Allow"
    actions   = ["sts:AssumeRole"]
    resources = [aws_iam_role.egress_s3.arn]
  }
}

resource "aws_iam_role_policy" "assume_egress_s3" {
  name   = "sts-assume-egress-s3"
  role   = aws_iam_role.instance.id
  policy = data.aws_iam_policy_document.assume_egress_s3.json
}
