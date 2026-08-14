# datadog_logs — ship this environment's CloudWatch log groups to Datadog.
#
# Feature 039 gave every service its own Terraform-owned log group under /landfall/{env}/. This
# module puts Datadog's own Forwarder Lambda in front of those groups so the same logs are also
# queryable in Datadog, which is what makes the `datadog` source in
# libs/signals/src/plugins/datadog/ point at real telemetry for this organization rather than at a
# mock.
#
#   /landfall/{env}/<service>  --(subscription filter)-->  DatadogForwarder-{env}  -->  Datadog
#
# Nothing here REPLACES CloudWatch: the log groups, their retention, and feature 039's daily
# ingest alarm are all untouched, and switching this module off returns the account to exactly the
# state it was in before. Datadog is an additional reader, not a new system of record.
#
# ---- What this module deliberately does not do ----
#
# It does not create the Datadog AWS metrics/resource integration (the `DatadogIntegrationRole`
# IAM role + `datadog_integration_aws_account`). That is a genuinely separate thing: it needs the
# `datadog` Terraform provider and therefore a Datadog *application* key in Terraform state, it
# attaches the account-wide AWS-managed `SecurityAudit` policy, and — with `include_all` regions —
# it bills per polled resource across every region. None of that is required to ship logs, which
# is what this module is for. Datadog's console generates that config on demand under
# Integrations -> AWS -> "Terraform"; add it as its own module if and when metrics are wanted, and
# cost it separately against the deployment's budget cap first.

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  function_name    = "DatadogForwarder-${var.environment}"
  collect_trail    = var.cloudtrail_bucket_name != ""
  trail_bucket_arn = local.collect_trail ? "arn:aws:s3:::${var.cloudtrail_bucket_name}" : ""

  # CloudWatch Logs group ARNs are "…:log-group:<name>:*" — the trailing ":*" is part of the ARN
  # the Logs service presents when it invokes a destination, so aws_lambda_permission.source_arn
  # must carry it too or the invoke is denied at delivery time (silently, from Terraform's point
  # of view: the apply succeeds and no log line ever arrives).
  log_group_arns = {
    for name in var.log_group_names :
    name => "arn:aws:logs:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:log-group:${name}:*"
  }

}

# Datadog's own published Forwarder module. Adopted rather than rebuilt (Constitution Principle I):
# the Lambda carries Datadog's log parsing, tag enrichment, retry and scrubbing behaviour, and
# hand-rolling a shipper would be re-implementing a vendor wire format we do not own.
#
# The API key is passed BY REFERENCE (dd_api_key_ssm_parameter_name), never by value: the module
# grants the Lambda's own role ssm:GetParameter on exactly that parameter and the function reads it
# at runtime. So no Datadog credential enters Terraform state, and this module needs no `datadog`
# provider at all. The module rejects being handed both a literal `dd_api_key` and a reference, so
# there is no second, weaker path left open.
#
# ---- Version note ----
#
# This module requires AWS provider >= 6.21 (and Terraform >= 1.9), which is why this repo's
# provider pin moved from ~> 5.0 to ~> 6.0. Every published version of the Datadog module requires
# 6.x — including its own 1.0.0, despite a decoy `v1.0.0` git tag whose content allows 5.x; the
# registry package is built from the un-prefixed `1.0.0` tag. There was no version of this module
# that worked under the old pin.
module "forwarder" {
  source  = "DataDog/log-lambda-forwarder-datadog/aws"
  version = "~> 2.0"

  function_name = local.function_name
  dd_site       = var.dd_site

  dd_api_key_ssm_parameter_name = var.dd_api_key_ssm_parameter_name

  memory_size = var.forwarder_memory_size

  # Scope the Forwarder's s3:GetObject grant to the CloudTrail bucket only. The module's own default
  # is ["*"] — every bucket in the account — which is far more than reading one trail requires.
  dd_s3_log_bucket_arns = local.collect_trail ? ["${local.trail_bucket_arn}/*"] : []

  # dev is disposable; the module's own default here is 90 days. Left explicit for the same reason
  # modules/logging declares retention on every group it creates — an unnoticed long retention is
  # this deployment's largest silent-cost risk, and the Forwarder's own log group is not exempt just
  # because Datadog wrote it.
  log_retention_in_days = var.forwarder_log_retention_days

  tags = var.tags
}

# One permission per log group rather than a single wildcard: the grant then names exactly which
# groups may invoke the Forwarder, so adding a group to modules/logging cannot silently widen what
# can reach Datadog — it has to show up as a new resource in the plan.
resource "aws_lambda_permission" "allow_cloudwatch_logs" {
  for_each = local.log_group_arns

  statement_id  = "AllowExecutionFrom-${replace(trimprefix(each.key, "/"), "/", "-")}"
  action        = "lambda:InvokeFunction"
  function_name = module.forwarder.datadog_forwarder_function_name
  principal     = "logs.amazonaws.com"
  source_arn    = each.value
}

resource "aws_cloudwatch_log_subscription_filter" "to_datadog" {
  for_each = toset(var.log_group_names)

  name            = "datadog-${var.environment}"
  log_group_name  = each.key
  destination_arn = module.forwarder.datadog_forwarder_arn
  filter_pattern  = var.filter_pattern

  # CloudWatch Logs validates the destination is invokable at PUT time, so the permission has to
  # exist first. for_each keys match, so this is a per-group edge, not a whole-module barrier.
  depends_on = [aws_lambda_permission.allow_cloudwatch_logs]
}

# ---- CloudTrail (S3-delivered, so a different shape from everything above) ----

resource "aws_lambda_permission" "allow_cloudtrail_bucket" {
  count = local.collect_trail ? 1 : 0

  statement_id  = "AllowExecutionFromCloudTrailBucket"
  action        = "lambda:InvokeFunction"
  function_name = module.forwarder.datadog_forwarder_function_name
  principal     = "s3.amazonaws.com"
  source_arn    = local.trail_bucket_arn
}

# NOTE: aws_s3_bucket_notification is AUTHORITATIVE for the bucket — applying it replaces every
# notification configuration the bucket has, it does not merge. That is safe here only because the
# CloudTrail bucket (modules/audit, owned by envs/shared) declares no notification of its own. If
# one is ever added there, these two will silently overwrite each other on alternate applies.
resource "aws_s3_bucket_notification" "trail_to_forwarder" {
  count = local.collect_trail ? 1 : 0

  bucket = var.cloudtrail_bucket_name

  lambda_function {
    lambda_function_arn = module.forwarder.datadog_forwarder_arn
    events              = ["s3:ObjectCreated:*"]
  }

  # S3 verifies it can invoke the target when the configuration is PUT, so the permission must
  # already exist or the apply fails with a misleading "unable to validate the following
  # destination configurations".
  depends_on = [aws_lambda_permission.allow_cloudtrail_bucket]
}
