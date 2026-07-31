variable "environment" {
  description = "Environment name (dev | prod) — parameters are namespaced /landfall/{environment}/{name}."
  type        = string
}

variable "secrets" {
  description = <<-EOT
    Map of secret name -> value to store as SSM SecureString parameters. Values are marked
    sensitive so they never print in plan/apply output; per research.md Decision 6, they still
    end up in Terraform state (SSM Parameter Store's Terraform resource has no write-only mode),
    so state itself MUST be treated as sensitive (encrypted S3 backend + restricted IAM — see
    deploy/aws/bootstrap and each root's backend.tf).
  EOT
  type        = map(string)
  sensitive   = true
}

variable "generated_values" {
  description = <<-EOT
    Map of secret name -> value for Terraform-generated values (DATABASE_URL, REDIS_URL, NATS_URL,
    OPENFGA_API_URL, and KEYCLOAK_URL when applicable) that reference other modules' outputs rather
    than being hand-supplied via tfvars. Kept as a separate map only for documentation clarity at
    the call site — stored identically to `secrets`.
  EOT
  type        = map(string)
  sensitive   = true
  default     = {}
}
