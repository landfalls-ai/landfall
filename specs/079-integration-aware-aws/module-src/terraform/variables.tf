variable "landfall_principal_arn" {
  description = "The Landfall platform principal allowed to assume this role. Shown in the Landfall integrations wizard when you choose role-based access."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:iam::\\d{12}:(role|root)", var.landfall_principal_arn))
    error_message = "landfall_principal_arn must be an IAM role ARN (or account root ARN) — copy it from the Landfall integrations wizard."
  }
}

variable "external_id" {
  description = "The external id Landfall must present to assume this role (confused-deputy protection). Generate one in the Landfall integrations wizard and paste the same value in both places. Required — there is deliberately no default."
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
