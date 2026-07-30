# Plain A record pointing at a stable IPv4 address — used for the API subdomains, which point at
# the app instance's Elastic IP (allocated in the app_instance module so it survives stop/start,
# e.g. from the Budget Action circuit breaker — research.md Decision 8). CloudFront-backed
# records (the static sites) use an ALIAS record instead, created directly in the static_site
# module, since that's a different record shape tied to a CloudFront distribution's own hosted
# zone, not a plain IP.

resource "aws_route53_record" "this" {
  zone_id = var.zone_id
  name    = var.name
  type    = "A"
  ttl     = var.ttl
  records = [var.ipv4_address]
}
