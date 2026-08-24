output "vpc_id" {
  value = aws_vpc.main.id
}

output "public_subnet_id" {
  value = aws_subnet.public.id
}

output "private_subnet_ids" {
  value = aws_subnet.private[*].id
}

output "app_instance_security_group_id" {
  value = aws_security_group.app_instance.id
}

output "database_security_group_id" {
  value = aws_security_group.database.id
}

output "cache_security_group_id" {
  value = aws_security_group.cache.id
}

# ---- Feature 044 (null / empty when enable_keycloak_instance is false) ----

output "keycloak_security_group_id" {
  description = "Attach to the standalone Keycloak instance. Null when the instance is disabled."
  value       = one(aws_security_group.keycloak[*].id)
}

output "app_extra_security_group_ids" {
  description = <<-EOT
    Additional security groups to attach to the APP instance
    (module.app_instance's `extra_security_group_ids`). Empty list when the
    standalone Keycloak is disabled, so the app instance's group set is
    unchanged.
  EOT
  value = concat(
    aws_security_group.keycloak_db_access[*].id,
    # 20260825 US7: the scrape-access group rides the same attachment path.
    aws_security_group.observability_scrape[*].id,
  )
}

# ---- 20260825-service-extraction-roadmap US7 (null when disabled) ----

output "observability_security_group_id" {
  description = "Attach to the standalone observability instance. Null when disabled."
  value       = one(aws_security_group.observability[*].id)
}

output "public_subnet_cidr" {
  description = "Used to place the Keycloak instance at a fixed private address inside it."
  value       = aws_subnet.public.cidr_block
}
