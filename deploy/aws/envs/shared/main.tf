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
