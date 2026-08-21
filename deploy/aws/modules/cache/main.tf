# Cache module. Single-node ElastiCache (Valkey) — mirrors modules/database's own
# no-HA-for-a-disposable-environment stance (`multi_az = false` there, `num_cache_clusters = 1`
# here). This module only ever creates the ElastiCache side; the containerized-Valkey side lives
# entirely in the app_instance module's docker-compose template — there is nothing for this
# module to do when use_managed_cache = false, so it emits zero resources (count = 0 throughout),
# same shape as modules/database.
#
# aws_elasticache_replication_group, NOT the simpler aws_elasticache_cluster — confirmed via
# `terraform validate` against this repo's pinned provider (hashicorp/aws ~> 6.0, resolved
# 6.61.0): aws_elasticache_cluster's `engine` argument schema only accepts
# ["memcached", "redis"], not "valkey" — Valkey is only exposed through the replication-group
# resource, even for a single node with no automatic failover (num_cache_clusters = 1 here).
#
# `num_cache_clusters = 1` deliberately forgoes automatic failover / a read replica: this
# workload (rate-limiter counters, ephemeral session cache) has never had either — the container
# it replaces is a single unauthenticated, unencrypted-in-transit instance. Moving to
# `num_cache_clusters > 1` + `automatic_failover_enabled` would be a real hardening upgrade worth
# doing deliberately later, not a side effect of this swap; for now this is a like-for-like
# parity move (same durability posture, different network address).

resource "aws_elasticache_subnet_group" "this" {
  count      = var.use_managed_cache ? 1 : 0
  name       = "landfall-${var.environment}-cache-subnets"
  subnet_ids = var.private_subnet_ids

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

resource "aws_elasticache_replication_group" "this" {
  count = var.use_managed_cache ? 1 : 0

  replication_group_id = "landfall-${var.environment}"
  # Plain ASCII only: the em dash this originally used tripped ElastiCache's description
  # validation ("must not contain non-printable control characters" — a misleading message for
  # what's actually a non-ASCII-character rejection), found live on the first real apply attempt.
  description = "Landfall ${var.environment} - single-node Valkey (rate limiter / cache)"

  engine         = "valkey" # matches the valkey/valkey:8-alpine container it replaces
  engine_version = var.engine_version
  node_type      = var.node_type
  port           = 6379

  num_cache_clusters = 1 # single node, no automatic failover — see file header

  subnet_group_name  = aws_elasticache_subnet_group.this[0].name
  security_group_ids = [var.cache_security_group_id]

  apply_immediately = true # dev is explicitly disposable — no maintenance-window wait needed

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}
