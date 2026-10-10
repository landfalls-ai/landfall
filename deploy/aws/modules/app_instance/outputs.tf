output "instance_id" {
  value = aws_instance.app.id
}

output "public_ip" {
  description = "The stable Elastic IP — point DNS records at this, not the raw instance IP."
  value       = aws_eip.app.public_ip
}

output "instance_role_arn" {
  value = aws_iam_role.instance.arn
}

output "telemetry_readonly_role_arn" {
  description = "Feature 079: the read-only role the landfall org's AWS integration assumes (paste into the integrations wizard as roleArn, authMode 'role', no keys)."
  value       = aws_iam_role.telemetry_readonly.arn
}

output "ecr_repository_arns" {
  description = "service name -> ECR repository ARN, for the deploy_role module's push permissions (avoids a second, drift-prone copy of the service list living outside images.tf's local.app_images)."
  value       = { for k, r in aws_ecr_repository.app : k => r.arn }
}

output "private_ip" {
  description = <<-EOT
    The VPC-internal address. Feature 044: the Keycloak instance's database is
    the Postgres container running HERE, reached over the VPC at this address on
    5432. This is the one-directional edge of that pairing — the app instance
    never consumes anything computed by modules/keycloak (see that module's
    `private_ip` variable for why).
  EOT
  value       = aws_instance.app.private_ip
}

# specs/20261010-cost-guardrails (review S8): the Bedrock model ids the app really invokes, so the AI spend
# alarms (modules/ai_guardrails) watch these and cannot drift from them when the model is switched.
output "bedrock_model_id" {
  description = "The Bedrock model or inference-profile id the app invokes (BEDROCK_MODEL_ID)."
  value       = var.bedrock_model_id
}

output "bedrock_embedding_model_id" {
  description = "The Bedrock embedding model id the app invokes (BEDROCK_EMBEDDING_MODEL_ID)."
  value       = var.bedrock_embedding_model_id
}
