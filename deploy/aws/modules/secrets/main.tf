# Secrets module — research.md Decision 6: SSM Parameter Store SecureString, not Secrets Manager
# ($0.40/secret/month there vs $0 here with the default AWS-managed KMS key).

locals {
  # SSM's PutParameter rejects empty-string values outright — drop any secret that's genuinely
  # unset (e.g. optional SMTP auth; MagicLinkService already expects unauthenticated SMTP to be a
  # real, supported case) rather than failing the whole apply over an optional value.
  #
  # This filter only ever looks at var.secrets (caller-supplied, always known at plan time —
  # tfvars, never a not-yet-created resource's attribute), never at var.generated_values. In prod,
  # generated_values includes things like DATABASE_URL built from module.database.endpoint, which
  # is unknown until the RDS instance is actually created; filtering THOSE by value would make the
  # whole for_each key set "cannot be determined until apply." generated_values is populated by
  # this module's callers, not end users, so by construction none of its entries are ever
  # intentionally empty — they don't need (and must not get) the emptiness filter.
  non_empty_provided_secrets = { for k, v in var.secrets : k => v if v != "" }
  all_secrets                = merge(local.non_empty_provided_secrets, var.generated_values)
  path_prefix                = "/landfall/${var.environment}"
}

resource "aws_ssm_parameter" "this" {
  # for_each can't take a sensitive value directly (Terraform would have to expose it as a
  # resource instance key) — nonsensitive() here only strips the taint from the PARAMETER NAMES
  # (never actually confidential, and no more revealing than "this optional secret was unset");
  # the VALUE below stays fully sensitive via the map lookup.
  for_each = nonsensitive(toset(keys(local.all_secrets)))

  name  = "${local.path_prefix}/${each.key}"
  type  = "SecureString"
  value = local.all_secrets[each.key]
  # Default AWS-managed key (alias/aws/ssm) — no separate KMS key to create/pay for/manage.

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

# Least-privilege read policy: only GetParameter(s) on this environment's own namespace, nothing
# else. Attached to the app_instance module's IAM role, not a standalone resource — this module
# only hands back the policy document JSON (FR-011).
data "aws_iam_policy_document" "read_only" {
  statement {
    sid    = "ReadLandfall${title(var.environment)}Parameters"
    effect = "Allow"
    actions = [
      "ssm:GetParameter",
      "ssm:GetParameters",
      "ssm:GetParametersByPath",
    ]
    # GetParametersByPath checks IAM authorization against the resource ARN built from
    # its own --path argument verbatim (no wildcard) — a policy granting only the
    # ".../path/*" form doesn't match that literal "...path" ARN and the call is denied.
    # Grant both: the path itself (for GetParametersByPath) and everything under it (for
    # per-parameter GetParameter/GetParameters calls).
    resources = [
      "arn:aws:ssm:*:*:parameter${local.path_prefix}",
      "arn:aws:ssm:*:*:parameter${local.path_prefix}/*",
    ]
  }

  # SecureString decryption uses the default aws/ssm key; the read-only role also needs kms:Decrypt
  # scoped to that alias, or GetParameter with WithDecryption fails.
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
