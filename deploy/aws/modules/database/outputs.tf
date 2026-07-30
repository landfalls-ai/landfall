output "endpoint" {
  description = "RDS endpoint (host:port), or null when use_managed_db = false — the app_instance module falls back to the containerized Postgres address in that case."
  value       = var.use_managed_db ? aws_db_instance.this[0].endpoint : null
}

output "instance_id" {
  description = "RDS instance identifier, or null when use_managed_db = false — used by the budget/action submodule's STOP_RDS_INSTANCES action (prod only)."
  value       = var.use_managed_db ? aws_db_instance.this[0].id : null
}

output "database_url" {
  description = "Full DATABASE_URL, only when use_managed_db = true. Null otherwise — the caller must construct the containerized-Postgres URL itself (it doesn't come from this module)."
  value       = var.use_managed_db ? "postgresql://${var.master_username}:${var.master_password}@${aws_db_instance.this[0].endpoint}/${var.db_name}" : null
  sensitive   = true
}
