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

variable "monthly_limit_usd" {
  description = "specs/20261010-cost-guardrails: limit of the recurring monthly budget (notify only). A placeholder until a monthly spend baseline exists; 0 removes the budget."
  type        = number
  default     = 100
}

variable "existing_anomaly_monitor_arn" {
  description = "specs/20261010-cost-guardrails: ARN of an existing Cost Anomaly Detection monitor to attach the daily subscription to (find it with `aws ce get-anomaly-monitors`). Empty attaches nothing."
  type        = string
  default     = ""
}

variable "create_anomaly_monitor" {
  description = "specs/20261010-cost-guardrails: create a SERVICE anomaly monitor. Only for an account with none (AWS allows one per account, and the default one usually exists). Default false."
  type        = bool
  default     = false
}

variable "anomaly_threshold_usd" {
  description = "specs/20261010-cost-guardrails: Cost Anomaly Detection emails a daily summary of anomalies with at least this total impact, in USD."
  type        = number
  default     = 20
}
