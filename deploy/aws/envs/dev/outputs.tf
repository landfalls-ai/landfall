output "app_url" {
  value = "https://dev.landfalls.ai"
}

output "api_url" {
  value = "https://api-dev.landfalls.ai"
}

output "instance_id" {
  value = module.app_instance.instance_id
}

# Feature 038 — non-sensitive; read at static-site BUILD time as
# VITE_POSTHOG_KEY/VITE_POSTHOG_HOST (deploy/aws/README.md's static-site step).
output "posthog_project_key" {
  value = var.posthog_project_key
}

output "posthog_host" {
  value = var.posthog_host
}

# ---- Feature 044 (null when deploy_keycloak_instance = false) ----

output "keycloak_issuer_url" {
  description = "The realm issuer personnel tokens carry. Must match KEYCLOAK_URL + /realms/ + KEYCLOAK_REALM."
  value       = one(module.keycloak[*].issuer_url)
}

output "keycloak_instance_id" {
  description = "For `aws ssm start-session --target ...` — there is no SSH."
  value       = one(module.keycloak[*].instance_id)
}
