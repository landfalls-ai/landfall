variable "domain_name" {
  description = "Domain to verify in SES for sending (e.g. landfalls.ai)."
  type        = string
}

variable "zone_id" {
  description = "Route 53 hosted zone id to write SES verification/DKIM records into."
  type        = string
}

variable "from_email" {
  description = "Sender address for the cost report email. Must be @<domain_name> (SES domain identity covers any address at the verified domain)."
  type        = string
  default     = "cost-reports@landfalls.ai"
}

variable "to_email" {
  description = "Recipient address for the cost report email."
  type        = string
}

variable "budget_limit_usd" {
  description = "Budget ceiling used to compute the percentage shown in the report (informational only — does not enforce anything itself; see the budget module for the actual guardrail)."
  type        = number
  default     = 200
}

variable "log_group_prefixes" {
  description = <<-EOT
    Feature 039 — environment log-group prefixes to sum AWS/Logs IncomingBytes across for the
    "Log volume (month-to-date)" report section, e.g. ["/landfall/dev", "/landfall/prod"].
    Surfaced to the Lambda as the comma-joined LOG_GROUP_PREFIXES env var. Empty list disables
    the section (renders "no LOG_GROUP_PREFIXES configured") rather than erroring.
  EOT
  type        = list(string)
  default     = []
}
