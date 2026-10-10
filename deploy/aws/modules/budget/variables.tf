variable "budget_name" {
  type    = string
  default = "landfall-combined"
}

variable "limit_usd" {
  description = "The $200 one-time credit ceiling (research.md Decision 8 / FR-006)."
  type        = number
  default     = 200
}

variable "include_credit" {
  description = <<-DESC
    Whether promotional credits COUNT AGAINST the budget (AWS `CostTypes.IncludeCredit`).

    `false` (the default) means the budget tracks GROSS usage — what the account would
    owe with no credits applied.

    This is not a cosmetic setting; it decides whether the Budget Action can ever fire.
    AWS defaults it to `true`, which subtracts credits before comparing to the limit. With
    credits covering the whole bill, `ActualSpend` reports $0.00 no matter how much is
    actually consumed — as it did here, reading $0.00 against ~$0.72/month of real usage.
    The 50/80/100% notifications and the auto-stop action at 100% all read that same
    number, so the circuit breaker sits armed against a meter pinned at zero, and the
    ceiling that is supposed to be enforced quietly is not.

    Under the reading that the $200 IS the credit, tracking gross usage is exactly right:
    consuming the credit is the thing being budgeted. Under the reading that $200 is a
    ceiling ON TOP of credits, this fires early — a conservative false alarm, and the
    variable is here so that case can be flipped back deliberately rather than inherited
    from an AWS default nobody chose.
  DESC
  type        = bool
  default     = false
}

variable "alert_email" {
  description = "Email address for budget alerts and Budget Action notifications. AWS requires manual confirmation of the SNS subscription on first apply (tasks.md T036). Feature 040 FR-010: this is the ONE channel that does not depend on Landfall being alive — see the prevent_destroy block in main.tf."
  type        = string
}

variable "aws_region" {
  description = "Region the alerts topic lives in. Only used to name the SNS delivery-status log group (feature 040)."
  type        = string
  default     = "us-east-1"
}

# ---- Feature 040 (T050) ----

variable "enable_self_monitoring" {
  description = <<-EOT
    Creates the HTTPS subscription that delivers CloudWatch alarms to Landfall's
    own ingest endpoint (feature 040). DEFAULT FALSE, and the enablement order in
    specs/040-self-monitoring-alerts/quickstart.md §1 is load-bearing: ship the
    code with SELFMON_ENABLED=false, apply signature_version = 2, resolve the
    OTel-noise prerequisite, turn the endpoint on, VERIFY IT REJECTS EVERYTHING,
    and only then set this to true. Pointing a real topic at an unverified
    endpoint is the one step that cannot be undone quietly.
  EOT
  type        = bool
  default     = false
}

variable "selfmon_endpoint_url" {
  description = "Full https URL of the ingest endpoint, e.g. https://api-dev.landfalls.ai/triggers/aws-sns. Required when enable_self_monitoring is true. Deliberately carries NO secret in the URL — SNS cannot set request headers, and a URL token would be written in plaintext into Caddy's access logs, SNS's subscription attributes and delivery-status records (contracts/sns-ingest.md §0)."
  type        = string
  default     = ""

  validation {
    condition     = var.selfmon_endpoint_url == "" || startswith(var.selfmon_endpoint_url, "https://")
    error_message = "selfmon_endpoint_url must be an https:// URL — SNS delivery over plaintext http would expose alert contents in transit."
  }
}

# ---- specs/20261010-cost-guardrails: spend guards (see spend-guards.tf) ----

variable "monthly_limit_usd" {
  description = <<-DESC
    Limit of the recurring MONTHLY budget (notify only, never an action). A PLACEHOLDER: there was
    no monthly spend baseline when it was added, so read the cost report and set a number that is
    comfortably above a normal month. 0 removes the budget.
  DESC
  type        = number
  default     = 100
}

variable "anomaly_threshold_usd" {
  description = "Cost Anomaly Detection emails a daily summary of anomalies whose total impact is at least this many USD."
  type        = number
  default     = 20
}

variable "existing_anomaly_monitor_arn" {
  description = <<-DESC
    ARN of a Cost Anomaly Detection monitor that already exists in the account, to attach the daily
    subscription to. AWS allows one dimensional SERVICE monitor per account and the default one
    ("Default-Services-Monitor") usually exists already, so this is the safe way to turn the feature on.
    Find it with:
      aws ce get-anomaly-monitors --query 'AnomalyMonitors[?MonitorType==`DIMENSIONAL`].[MonitorArn,MonitorName,MonitorDimension]' --output table
    Empty (the default) attaches nothing.
  DESC
  type        = string
  default     = ""
}

variable "create_anomaly_monitor" {
  description = "Create a SERVICE anomaly monitor here. Only true for an account that has NONE: a second dimensional SERVICE monitor fails the apply. Ignored when existing_anomaly_monitor_arn is set. Default false: with neither set, no monitor and no subscription are created."
  type        = bool
  default     = false
}
