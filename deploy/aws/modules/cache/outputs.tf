output "endpoint" {
  description = "ElastiCache primary endpoint address (host only, no port), or null when use_managed_cache = false."
  value       = var.use_managed_cache ? aws_elasticache_replication_group.this[0].primary_endpoint_address : null
}

output "port" {
  description = "ElastiCache port, or null when use_managed_cache = false."
  value       = var.use_managed_cache ? aws_elasticache_replication_group.this[0].port : null
}

output "cluster_id" {
  description = "ElastiCache replication group identifier, or null when use_managed_cache = false."
  value       = var.use_managed_cache ? aws_elasticache_replication_group.this[0].id : null
}

output "redis_url" {
  description = <<-EOT
    Full REDIS_URL, only when use_managed_cache = true. Null otherwise — the caller falls back to
    the containerized address (redis://redis:6379) itself, exactly as modules/database's
    database_url does for the containerized-Postgres case.

    No credentials in this URL: the container it replaces has none either (network-isolation-only
    posture, same as this module's own header comment) — see that comment for why moving to an
    AUTH token is a deliberate future hardening step, not implied by this swap.
  EOT
  value = var.use_managed_cache ? (
    "redis://${aws_elasticache_replication_group.this[0].primary_endpoint_address}:${aws_elasticache_replication_group.this[0].port}"
  ) : null
}
