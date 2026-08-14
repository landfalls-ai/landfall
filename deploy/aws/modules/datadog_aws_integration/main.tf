# datadog_aws_integration — register this AWS account with Datadog so it polls CloudWatch metrics
# and attributes forwarded logs to the account they came from.
#
# This is the METRICS half. Log shipping is modules/datadog_logs and works entirely without this;
# the two are wired together only by `forwarder_lambda_arns`, which tells Datadog "logs arriving
# from this Lambda belong to this AWS account".
#
# Datadog reads through an assumed IAM role, never a stored key: Datadog's own account
# (464622532012) is trusted to assume `DatadogIntegrationRole-{env}`, gated on an external ID that
# DATADOG generates. That last part is load-bearing and is why the resource comes first in the
# dependency order below — an external ID chosen by us would defeat the confused-deputy protection
# the external ID exists to provide.
#
# No cycle, despite appearances: the Datadog resource is configured with the role's NAME (a plain
# string), while the role's trust policy consumes the external ID the resource generated. Nothing
# needs the role's ARN before it exists.

locals {
  role_name = "DatadogIntegrationRole-${var.environment}"

  # Datadog's own AWS account. A published, fixed principal — not a value to parameterize, since a
  # wrong value here would mean trusting somebody else's account to read this one.
  datadog_aws_principal = "arn:aws:iam::464622532012:root"
}

resource "datadog_integration_aws_account" "this" {
  aws_account_id = var.aws_account_id
  aws_partition  = "aws"
  account_tags   = concat(["env:${var.environment}"], var.account_tags)

  aws_regions {
    include_only = var.regions
  }

  auth_config {
    aws_auth_config_role {
      role_name = local.role_name
      # external_id deliberately omitted — Datadog generates it. See the header.
    }
  }

  metrics_config {
    namespace_filters {
      include_only = var.metric_namespaces
    }
  }

  # Registers the Forwarder so logs it ships are attributed to this AWS account. `sources` is left
  # empty on purpose: autosubscription would have Datadog attach itself to AWS service log groups
  # on its own initiative, which is exactly the "something started billing and nobody chose it"
  # failure this deployment's budget cap exists to prevent. modules/datadog_logs subscribes an
  # explicit, reviewed list instead.
  logs_config {
    lambda_forwarder {
      lambdas = var.forwarder_lambda_arns
      sources = []
    }
  }

  resources_config {
    cloud_security_posture_management_collection = var.enable_cloud_security
    extended_collection                          = var.enable_cloud_security
  }

  traces_config {
    xray_services {
    }
  }
}

data "aws_iam_policy_document" "assume_role" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "AWS"
      identifiers = [local.datadog_aws_principal]
    }

    condition {
      test     = "StringEquals"
      variable = "sts:ExternalId"
      values   = [datadog_integration_aws_account.this.auth_config.aws_auth_config_role.external_id]
    }
  }
}

# The exact read permission set Datadog needs, taken from Datadog rather than hand-maintained — a
# hand-written list silently rots into either "metrics stopped appearing" or an over-broad grant.
data "datadog_integration_aws_iam_permissions" "this" {}

# IAM caps a managed policy at 6144 characters, and Datadog's permission list is comfortably larger,
# so it is split across several policies. Chunking is by cumulative serialized length rather than a
# fixed count, so it stays correct as Datadog's list grows.
locals {
  all_permissions   = data.datadog_integration_aws_iam_permissions.this.iam_permissions
  target_chunk_size = 5900

  permission_sizes = [for perm in local.all_permissions : length(perm) + 3]
  cumulative_sizes = [
    for i in range(length(local.permission_sizes)) :
    sum(slice(local.permission_sizes, 0, i + 1))
  ]
  chunk_assignments = [for size in local.cumulative_sizes : floor(size / local.target_chunk_size)]
  permission_chunks = [
    for chunk in distinct(local.chunk_assignments) : [
      for i, perm in local.all_permissions : perm if local.chunk_assignments[i] == chunk
    ]
  ]
}

data "aws_iam_policy_document" "read" {
  count = length(local.permission_chunks)

  statement {
    actions   = local.permission_chunks[count.index]
    resources = ["*"]
  }
}

resource "aws_iam_policy" "read" {
  count = length(local.permission_chunks)

  name   = "${local.role_name}-${count.index + 1}"
  policy = data.aws_iam_policy_document.read[count.index].json
}

resource "aws_iam_role" "this" {
  name               = local.role_name
  description        = "Read-only role Datadog assumes to poll CloudWatch for the ${var.environment} environment."
  assume_role_policy = data.aws_iam_policy_document.assume_role.json
}

resource "aws_iam_role_policy_attachment" "read" {
  count = length(local.permission_chunks)

  role       = aws_iam_role.this.name
  policy_arn = aws_iam_policy.read[count.index].arn
}

# Datadog's setup also attaches the AWS-managed SecurityAudit policy. It is deliberately NOT
# attached here: it is an account-wide read of security configuration that only the Cloud Security
# product consumes, and that product is off (var.enable_cloud_security). Metrics collection does
# not need it. Turn it on together with that product, not before.
