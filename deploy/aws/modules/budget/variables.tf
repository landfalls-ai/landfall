variable "budget_name" {
  type    = string
  default = "landfall-combined"
}

variable "limit_usd" {
  description = "The $200 one-time credit ceiling (research.md Decision 8 / FR-006)."
  type        = number
  default     = 200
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
