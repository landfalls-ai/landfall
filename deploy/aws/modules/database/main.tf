# Database module — research.md Decision 5: RDS in prod (durable, real user data), containerized
# Postgres in dev (disposable, matches local dev exactly, saves ~$12/mo). This module only ever
# creates the RDS side; the containerized-Postgres side lives entirely in the app_instance
# module's docker-compose template — there is nothing for this module to do when
# use_managed_db = false, so it emits zero resources (count = 0 throughout).

resource "aws_db_subnet_group" "this" {
  count      = var.use_managed_db ? 1 : 0
  name       = "landfall-${var.environment}-db-subnets"
  subnet_ids = var.private_subnet_ids

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

resource "aws_db_instance" "this" {
  count      = var.use_managed_db ? 1 : 0
  identifier = "landfall-${var.environment}"

  engine         = "postgres"
  engine_version = "16"
  instance_class = var.instance_class

  allocated_storage     = var.allocated_storage_gb
  max_allocated_storage = var.allocated_storage_gb * 2 # modest autoscaling headroom, still small
  storage_type          = "gp3"
  storage_encrypted     = true # research.md Decision 10 — default AWS-managed KMS key, no extra cost

  db_name  = var.db_name
  username = var.master_username
  password = var.master_password

  db_subnet_group_name   = aws_db_subnet_group.this[0].name
  vpc_security_group_ids = [var.database_security_group_id]
  publicly_accessible    = false # private subnet only — research.md Decision 2/FR-008

  multi_az                  = false # single instance, no HA — FR-012
  backup_retention_period   = var.backup_retention_days
  skip_final_snapshot       = false
  final_snapshot_identifier = "landfall-${var.environment}-final"
  deletion_protection       = false # this environment is explicitly torn-down-able — SC-004/FR-006

  # pgvector + citext are enabled via `CREATE EXTENSION` post-apply (quickstart.md manual step),
  # not a Terraform-managed parameter group — RDS Postgres 16 supports both extensions natively.

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}
