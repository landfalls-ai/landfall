# Logging module inputs — contracts/module-interface.md `modules/logging`.

variable "environment" {
  description = "dev | prod. Forms the log group prefix /landfall/{environment}/ (contracts/log-groups.md §1)."
  type        = string
}

variable "services" {
  description = <<-EOT
    Docker-compose service keys that get their own CloudWatch log group, one
    aws_cloudwatch_log_group per entry (research.md Decision 2). dev:
    ["core-api","gateway","billing","sandbox-worker","openfga","postgres","caddy","nats","redis"];
    prod: same minus "postgres", plus "keycloak".
  EOT
  type        = list(string)

  validation {
    # FR-001 excludes the feature-036 public demo sandbox from collection — it is a deliberately
    # public, unauthenticated, attacker-reachable endpoint (research.md Decision 7), so wiring it
    # to a metered service would be a real cost risk. This validation block makes that exclusion
    # impossible to undo by accident rather than merely documented (contracts/log-groups.md G4).
    condition     = !contains(var.services, "localstack")
    error_message = "\"localstack\" must never be collected — it is the feature-036 public demo sandbox and its volume is attacker-controlled (FR-001, research.md Decision 7)."
  }
}

variable "retention_days" {
  description = <<-EOT
    Service -> retention in days, with a required "default" key applied to any service not
    listed explicitly. Two-tier split per research.md Decision 4: dev
    {default=7, caddy=3, nats=3, redis=3}; prod {default=14, caddy=7, nats=7, redis=7}. Every
    group gets an EXPLICIT retention_in_days — this is the feature's single largest cost
    control (main.tf's comment explains why).
  EOT
  type        = map(number)
  default     = { default = 7 }
}

variable "daily_ingest_alarm_bytes" {
  description = <<-EOT
    Daily AWS/Logs IncomingBytes alarm threshold, summed across this environment's log groups
    (research.md Decision 6). dev: 35651584 (34 MB); prod: 104857600 (100 MB).
  EOT
  type        = number
}

variable "sns_topic_arn" {
  description = <<-EOT
    035's EXISTING landfall-budget-alerts SNS topic ARN
    (data.terraform_remote_state.shared.outputs.sns_topic_arn) — the same output
    modules/budget/action already consumes. Reused, never recreated (FR-005). This module
    creates no SNS topic or subscription of its own (M4).
  EOT
  type        = string
}

variable "aws_region" {
  description = "Matches app_instance's convention."
  type        = string
  default     = "us-east-1"
}
