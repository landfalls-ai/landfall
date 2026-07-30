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
