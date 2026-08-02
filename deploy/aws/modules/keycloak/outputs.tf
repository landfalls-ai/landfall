output "instance_id" {
  value = aws_instance.keycloak.id
}

output "private_ip" {
  description = <<-EOT
    Echoes `var.private_ip` back. It is a fixed input rather than a computed
    attribute on purpose — see that variable's documentation — so the app
    instance's Caddyfile can name this upstream WITHOUT a module dependency that
    would close a cycle. Consume this output for outputs/diagnostics; use the
    variable itself where a dependency would be a problem.
  EOT
  value       = aws_instance.keycloak.private_ip
}

output "upstream" {
  description = "host:port for the app instance's Caddy reverse_proxy directive."
  value       = "${aws_instance.keycloak.private_ip}:8080"
}

output "issuer_url" {
  description = <<-EOT
    The realm issuer as Keycloak will stamp it into tokens. Must equal what
    `keycloakVerifyInput(KEYCLOAK_URL, KEYCLOAK_REALM)` reconstructs in
    libs/auth/src/token-verifier.ts, or every personnel token is refused with
    "unrecognized token issuer".
  EOT
  # `keycloak_hostname` already carries the /auth path segment — Keycloak 26 derives its
  # issuer from a full-URL KC_HOSTNAME, overriding the image's KC_HTTP_RELATIVE_PATH, so
  # the caller must pass it with /auth included. Appending /auth again here reported
  # `.../auth/auth/realms/landfall`, which is not what Keycloak stamps.
  value       = "${var.keycloak_hostname}/realms/${var.keycloak_realm}"
}

output "instance_role_arn" {
  value = aws_iam_role.keycloak.arn
}
