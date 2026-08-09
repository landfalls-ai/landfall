output "landing_url" {
  value = "https://landfalls.ai"
}

output "app_url" {
  value = "https://app.landfalls.ai"
}

output "api_url" {
  value = "https://api.landfalls.ai"
}

output "instance_id" {
  value = module.app_instance.instance_id
}

# Feature 079: prod's own separate telemetry role (written-but-unapplied until
# prod itself is provisioned; never shared with dev — FR-017).
output "telemetry_readonly_role_arn" {
  value = module.app_instance.telemetry_readonly_role_arn
}

# Feature 038 — non-sensitive; read at static-site BUILD time as
# VITE_POSTHOG_KEY/VITE_POSTHOG_HOST for BOTH web and marketing
# (deploy/aws/README.md's static-site step).
output "posthog_project_key" {
  value = var.posthog_project_key
}

output "posthog_host" {
  value = var.posthog_host
}
