# Shared root — singleton resources only (research.md: DNS zone, budget guardrail, CloudTrail).
# Apply this FIRST, before envs/dev and envs/prod (they read its outputs via terraform_remote_state).

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      project   = "landfall"
      managedBy = "terraform"
      root      = "shared"
    }
  }
}

module "dns" {
  source      = "../../modules/dns"
  domain_name = var.domain_name
}

module "budget" {
  source      = "../../modules/budget"
  alert_email = var.alert_email
}

module "audit" {
  source = "../../modules/audit"
}

# Feature 039: twice-daily (07:00 / 19:00 Asia/Jerusalem) AWS cost report email.
module "cost_report" {
  source      = "../../modules/cost_report"
  domain_name = var.domain_name
  zone_id     = module.dns.zone_id
  to_email    = var.alert_email
}

# Feature 040: route landfalls.ai's mail to Google Workspace (the domain had zero
# MX records — jhonny@landfalls.ai wasn't actually receivable anywhere — so the
# 039 cost-report email had nowhere to land). Single simplified MX record per
# Google's current setup guidance (replaces the older 5-record ASPMX.L.GOOGLE.COM
# set). SPF authorizes both Google Workspace's own outbound mail AND the SES
# identity 039 sends the cost report from, so mail from either doesn't get
# spam-flagged for lacking SPF alignment.
resource "aws_route53_record" "google_workspace_mx" {
  zone_id = module.dns.zone_id
  name    = var.domain_name
  type    = "MX"
  ttl     = 3600
  records = ["1 SMTP.GOOGLE.COM."]
}

resource "aws_route53_record" "spf" {
  zone_id = module.dns.zone_id
  name    = var.domain_name
  type    = "TXT"
  ttl     = 3600
  records = ["v=spf1 include:_spf.google.com include:amazonses.com ~all"]
}
