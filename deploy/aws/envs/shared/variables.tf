variable "aws_region" {
  type    = string
  default = "us-east-1"
}

variable "domain_name" {
  type    = string
  default = "landfalls.ai"
}

variable "alert_email" {
  description = "Where AWS Budgets alerts and Budget Action notifications go. AWS will send a confirmation email on first apply — it must be clicked (tasks.md T036). Feature 040 FR-010: also the Landfall-INDEPENDENT alerting channel, and the gap channel's recipient."
  type        = string
}

variable "enable_self_monitoring" {
  description = "Feature 040: create the HTTPS subscription delivering alarms to Landfall's ingest endpoint. Keep false until quickstart.md §1 steps 1-5 are complete and the rejection battery has been run against the live endpoint."
  type        = bool
  default     = false
}

variable "selfmon_endpoint_url" {
  description = "Feature 040: the ingest endpoint, e.g. https://api-dev.landfalls.ai/triggers/aws-sns. Only used when enable_self_monitoring is true."
  type        = string
  default     = ""
}
