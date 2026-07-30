variable "aws_region" {
  type    = string
  default = "us-east-1"
}

variable "domain_name" {
  type    = string
  default = "landfalls.ai"
}

variable "alert_email" {
  description = "Where AWS Budgets alerts and Budget Action notifications go. AWS will send a confirmation email on first apply — it must be clicked (tasks.md T036)."
  type        = string
}
