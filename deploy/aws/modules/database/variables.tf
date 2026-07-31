variable "environment" {
  type = string
}

variable "use_managed_db" {
  description = <<-EOT
    true creates an RDS instance (prod); false emits no RDS resource at all, leaving Postgres to
    run as a container on the app instance instead (dev) — research.md Decision 5.
  EOT
  type        = bool
}

variable "private_subnet_ids" {
  description = "Private subnet IDs (>= 2, different AZs) from the network module — required by RDS subnet groups even for single-AZ."
  type        = list(string)
}

variable "database_security_group_id" {
  type = string
}

variable "instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "allocated_storage_gb" {
  type    = number
  default = 20
}

variable "db_name" {
  type    = string
  default = "landfall"
}

variable "master_username" {
  type    = string
  default = "landfall"
}

variable "master_password" {
  description = "Master password for the RDS instance. Pass from the secrets module's generated values, not a literal in tfvars."
  type        = string
  sensitive   = true
  default     = ""
}

variable "backup_retention_days" {
  type    = number
  default = 7
}
