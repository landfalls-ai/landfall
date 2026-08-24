output "instance_id" {
  value = aws_instance.observability.id
}

output "private_ip" {
  description = <<-EOT
    Echoes var.private_ip back (the keycloak module's fixed-input pattern):
    consume for diagnostics; the app instance names this address from the SAME
    env-level local the variable was fed from, deliberately without a module
    dependency (see the variable's own docs for the cycle this avoids).
  EOT
  value       = aws_instance.observability.private_ip
}

output "otlp_endpoint" {
  description = "OTLP/HTTP base URL for the app instance's OTEL_EXPORTER_OTLP_ENDPOINT."
  value       = "http://${aws_instance.observability.private_ip}:4318"
}

output "loki_push_url" {
  description = "Loki base URL for promtail on the app instance."
  value       = "http://${aws_instance.observability.private_ip}:3100"
}

output "instance_role_arn" {
  value = aws_iam_role.observability.arn
}
