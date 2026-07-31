variable "policy_name" {
  description = "Name of the read-only IAM policy this module creates."
  type        = string
  default     = "landfall-logs-reader"
}
