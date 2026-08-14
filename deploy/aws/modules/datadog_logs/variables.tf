# datadog_logs module inputs.

variable "environment" {
  description = "dev | prod. Names the Forwarder function and its subscription filters so the two environments can never collide in one account."
  type        = string
}

variable "log_group_names" {
  description = <<-EOT
    The CloudWatch log groups to ship. Pass modules/logging's `log_group_names` output verbatim —
    that keeps this module's reach EXACTLY equal to the set of groups Terraform already owns, so a
    group that feature 039 deliberately excluded (notably the feature-036 public LocalStack sandbox,
    whose volume is attacker-controlled) cannot be swept in here by accident.

    Deliberately a list of names, not a wildcard: CloudWatch Logs has no wildcard subscription, and
    an explicit list is also what makes `terraform plan` show, group by group, what starts being
    billed to Datadog.
  EOT
  type        = list(string)
}

variable "dd_site" {
  description = <<-EOT
    The Datadog site the account lives on — this is the value chosen at signup and it CANNOT be
    changed later. Must match the `site` field of the same organization's Datadog connection in
    Landfall (libs/integrations/src/datadog-adapter.ts's SITES list), or telemetry lands in one
    Datadog org while the investigator agent reads another.
  EOT
  type        = string
  default     = "datadoghq.com"
}

variable "dd_api_key_ssm_parameter_name" {
  description = <<-EOT
    Full SSM parameter path holding the Datadog API key, e.g. /landfall/dev/DATADOG_API_KEY —
    written by modules/secrets as a SecureString, exactly like every other secret in this
    deployment.

    Passed to the Forwarder as a REFERENCE, never a value: the Lambda's own role is granted
    ssm:GetParameter on this one parameter and reads it at runtime, so the key never enters
    Terraform state. This is why the module needs no `datadog` provider and no sensitive variable.

    Must begin with "/" — the Forwarder module concatenates this straight onto "…:parameter" when
    it builds its IAM resource ARN, so a name without the leading slash produces a malformed ARN
    and the Lambda cannot read the key.
  EOT
  type        = string

  validation {
    condition     = startswith(var.dd_api_key_ssm_parameter_name, "/")
    error_message = "dd_api_key_ssm_parameter_name must be a full path beginning with \"/\" (e.g. /landfall/dev/DATADOG_API_KEY)."
  }
}

variable "forwarder_log_retention_days" {
  description = <<-EOT
    Retention on the Forwarder Lambda's OWN log group. The upstream module defaults this to 90
    days; we override it for the same reason modules/logging declares an explicit retention on
    every group it creates — an unnoticed long retention is this deployment's single largest
    silent-cost risk, and the Forwarder is not exempt just because Datadog wrote it.
  EOT
  type        = number
  default     = 7
}

variable "forwarder_memory_size" {
  description = "Forwarder Lambda memory (MB). Datadog's template defaults to 1024; 256 is ample for this deployment's ~2.8 GB/month (feature 039's own estimate) and costs proportionally less per invocation."
  type        = number
  default     = 256
}

variable "filter_pattern" {
  description = <<-EOT
    CloudWatch Logs subscription filter pattern. Empty string means "every event", which is the
    intent here — the investigator agent reasons over whatever was actually logged, and a filter
    applied at this layer would silently narrow what it can see.

    This is the one knob that reduces Datadog log volume (and therefore cost) without touching
    retention, so it is exposed rather than hardcoded.
  EOT
  type        = string
  default     = ""
}

variable "cloudtrail_bucket_name" {
  description = <<-EOT
    S3 bucket holding CloudTrail's log files (modules/audit's `log_bucket`). Set it and CloudTrail
    events flow to Datadog too; leave it empty and no S3 wiring is created at all.

    CloudTrail is a different delivery shape from the rest of this module: the trail writes objects
    to S3 rather than to a log group, so the Forwarder is driven by an S3 object-created
    notification instead of a subscription filter.
  EOT
  type        = string
  default     = ""
}

variable "tags" {
  description = "Extra tags for the Forwarder's own resources. The root module's `default_tags` already applies project/environment/managedBy, so this is usually left empty."
  type        = map(string)
  default     = {}
}
