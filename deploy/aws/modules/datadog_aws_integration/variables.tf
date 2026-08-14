variable "environment" {
  description = "dev | prod. Names the IAM role so two environments in one account cannot collide."
  type        = string
}

variable "aws_account_id" {
  description = "The AWS account being registered with Datadog, without dashes."
  type        = string
}

variable "regions" {
  description = <<-EOT
    Regions Datadog polls CloudWatch in. Deliberately an explicit list rather than the resource's
    own `include_all` default: every polled region costs real money on BOTH sides (Datadog bills
    per resource, AWS bills GetMetricData calls), and this deployment runs in exactly one region.
    `include_all` on a single-region account is a bill for nothing.
  EOT
  type        = list(string)
  default     = ["us-east-1"]
}

variable "metric_namespaces" {
  description = <<-EOT
    CloudWatch namespaces to collect, as an include-only list. The resource's own default is an
    EXCLUDE list, i.e. "collect nearly everything" — the wrong default for a budget-capped
    evaluation account, since GetMetricData is charged per metric per poll.

    The default here is the set this deployment actually runs (035/039): one EC2 instance with EBS
    volumes, Lambda, S3, CloudFront in front of the static sites, and AWS/Logs, which is what
    feature 039's own ingest alarm reads.
  EOT
  type        = list(string)
  default = [
    "AWS/EC2",
    "AWS/EBS",
    "AWS/Lambda",
    "AWS/S3",
    "AWS/CloudFront",
    "AWS/Logs",
    "AWS/ApplicationELB",
  ]
}

variable "forwarder_lambda_arns" {
  description = "Forwarder Lambda ARNs to register with Datadog's AWS logs integration — pass modules/datadog_logs's `forwarder_arn`. Registration is what makes Datadog attribute forwarded logs to this AWS account."
  type        = list(string)
  default     = []
}

variable "account_tags" {
  description = "Tags applied to every metric collected from this account. `env:<environment>` is added automatically."
  type        = list(string)
  default     = []
}

variable "enable_cloud_security" {
  description = "Cloud Security Posture Management. A separately-billed Datadog product, off here on purpose — turning it on is a commercial decision, not a deployment detail."
  type        = bool
  default     = false
}
