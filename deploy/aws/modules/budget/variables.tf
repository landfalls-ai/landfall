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
  description = "Email address for budget alerts and Budget Action notifications. AWS requires manual confirmation of the SNS subscription on first apply (tasks.md T036)."
  type        = string
}
