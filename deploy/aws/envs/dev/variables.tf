variable "aws_region" {
  type    = string
  default = "us-east-1"
}

variable "state_bucket_name" {
  description = "Must match deploy/aws/bootstrap's state_bucket_name — used to read envs/shared's outputs."
  type        = string
  default     = "landfall-terraform-state-692539599137"
}

# ---- Operator-supplied secrets (deploy/env.deploy.example lists the same values for Path A) ----

variable "auth_session_secret" {
  description = "openssl rand -hex 32"
  type        = string
  sensitive   = true
}

variable "smtp_host" {
  type = string
}

variable "smtp_port" {
  type    = string
  default = "587"
}

variable "smtp_user" {
  type      = string
  sensitive = true
  default   = ""
}

variable "smtp_password" {
  type      = string
  sensitive = true
  default   = ""
}

variable "stripe_secret_key" {
  type      = string
  sensitive = true
}

variable "stripe_webhook_secret" {
  type      = string
  sensitive = true
}

variable "sandbox_worker_aws_access_key_id" {
  description = "Sandbox-worker's own scoped AWS credentials — deliberately NOT the instance role (least privilege, data-model.md's Managed Secret table)."
  type        = string
  sensitive   = true
}

variable "sandbox_worker_aws_secret_access_key" {
  type      = string
  sensitive = true
}
