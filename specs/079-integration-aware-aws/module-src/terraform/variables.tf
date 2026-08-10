variable "landfall_principal_arn" {
  description = "The Landfall platform principal allowed to assume this role — provided by Landfall (ask your Landfall contact or see your deployment's documentation)."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:iam::\\d{12}:(role|root)", var.landfall_principal_arn))
    error_message = "landfall_principal_arn must be an IAM role ARN (or account root ARN) provided by Landfall."
  }
}

variable "external_id" {
  description = "The external id Landfall must present to assume this role (confused-deputy protection). Generate a hard-to-guess value yourself (e.g. `openssl rand -hex 16`) and enter the SAME value here and on the Landfall connection. Required — there is deliberately no default."
  type        = string

  validation {
    condition     = length(var.external_id) >= 8
    error_message = "external_id must be at least 8 characters — use the value the Landfall wizard generated."
  }
}

variable "role_name" {
  description = "Name of the role to create in your account."
  type        = string
  default     = "landfall-readonly"
}
