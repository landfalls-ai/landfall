output "zone_id" {
  value = aws_route53_zone.this.zone_id
}

output "name_servers" {
  description = "Delegate the domain to these nameservers at the registrar (quickstart.md — one-time manual step, Terraform cannot do this part)."
  value       = aws_route53_zone.this.name_servers
}
