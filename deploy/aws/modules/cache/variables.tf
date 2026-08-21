variable "environment" {
  type = string
}

variable "use_managed_cache" {
  description = <<-EOT
    true creates an ElastiCache (Valkey) cluster; false emits no resource at all, leaving Redis to
    run as the `valkey/valkey:8-alpine` container on the app instance instead — same
    true/false-emits-nothing shape as modules/database's use_managed_db.
  EOT
  type        = bool
}

variable "private_subnet_ids" {
  description = "Private subnet IDs (>= 2, different AZs) from the network module — ElastiCache subnet groups have the same >=2-AZ requirement RDS subnet groups do, even for a single node."
  type        = list(string)
}

variable "cache_security_group_id" {
  type = string
}

variable "node_type" {
  description = "Smallest generally-available Graviton node — this is a rate-limiter/session-cache workload, not a primary data store (nothing here needs surviving a restart)."
  type        = string
  default     = "cache.t4g.micro"
}

# valkey/valkey:8-alpine is what's actually running today (docker-compose.yml.tftpl) — matching
# the engine here means the cutover changes only the network address the app connects to, not the
# command surface the client already relies on.
variable "engine_version" {
  type    = string
  default = "8.0"
}
