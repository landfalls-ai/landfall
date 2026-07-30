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
