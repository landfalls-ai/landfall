variable "aws_region" {
  type    = string
  default = "us-east-1"
}

variable "state_bucket_name" {
  type    = string
  default = "landfall-terraform-state-692539599137"
}

# ---- Operator-supplied secrets ----

variable "auth_session_secret" {
  type      = string
  sensitive = true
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
  type      = string
  sensitive = true
}

variable "sandbox_worker_aws_secret_access_key" {
  type      = string
  sensitive = true
}

# ---- Prod-only: Keycloak (research.md Decision 0) ----

variable "keycloak_client_secret" {
  description = "Must match the landfall-core client in deploy/docker/keycloak/landfall-realm.json (quickstart.md's manual import step)."
  type        = string
  sensitive   = true
}

variable "keycloak_realm" {
  type    = string
  default = "landfall"
}

variable "keycloak_client_id" {
  type    = string
  default = "landfall-core"
}
