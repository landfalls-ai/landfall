variable "environment" {
  type = string
}

variable "budget_name" {
  description = "The shared budget's name (budget module's output, from envs/shared)."
  type        = string
}

variable "sns_topic_arn" {
  description = "Where to notify when this action executes (same topic the budget alerts use)."
  type        = string
}

variable "ec2_instance_id" {
  description = "This environment's app instance ID to stop at 100% spend."
  type        = string
}

variable "rds_instance_id" {
  description = "This environment's RDS instance ID to stop at 100% spend, or null (dev has no RDS)."
  type        = string
  default     = null
}

# A plain `rds_instance_id == null` check looks equivalent but isn't: in prod, rds_instance_id is
# module.database.instance_id, an attribute of an RDS instance that doesn't exist yet at plan
# time, so Terraform can't resolve the comparison until apply and every for_each/count derived
# from it becomes "invalid — depends on values that cannot be determined until apply." This flag
# is a plain boolean literal the caller already knows at plan time (dev passes false, prod passes
# true), so the RDS branch's shape is always knowable up front.
variable "manage_rds" {
  description = "Whether this environment has an RDS instance to stop (statically known — see comment above)."
  type        = bool
  default     = false
}

variable "approval_model" {
  description = <<-EOT
    Feature 092, FR-016. "AUTOMATIC" stops compute the moment the threshold is
    crossed, with no human involved. "MANUAL" still fires and still notifies,
    but the stop does not execute until a human approves it in the Budgets
    console.

    Default stays AUTOMATIC, which is right for an environment nobody depends
    on: an unattended evaluation box that quietly stops is exactly the intended
    protection.

    It is the WRONG default the moment an environment serves customers. Feature
    092 put `app./api./docs.landfalls.ai` in front of this environment and the
    operator promoted it to production (spec Q2), which turned this breaker from
    a cost guard into an unattended production-outage mechanism: spend crosses a
    line, compute stops, every customer's CLI and war room goes dark, and the
    first anyone knows is the outage.

    Raising the dollar ceiling was considered and rejected as a fix: it moves
    the cliff without removing it, so the breaker could still silently stop
    production, just later. FR-016 says it must not be ABLE to. MANUAL keeps the
    whole cost guardrail (the alert, the threshold, the prepared action) and
    removes only the part that acts without a human.
  EOT
  type        = string
  default     = "AUTOMATIC"

  validation {
    condition     = contains(["AUTOMATIC", "MANUAL"], var.approval_model)
    error_message = "approval_model must be AUTOMATIC or MANUAL."
  }
}
