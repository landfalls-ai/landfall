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
  aws_region  = var.aws_region

  # Feature 040 — the HTTPS subscription that delivers alarms to Landfall's own
  # ingest endpoint. DEFAULT FALSE. Follow the enablement order in
  # specs/040-self-monitoring-alerts/quickstart.md §1 exactly: everything else
  # here (signature_version = 2, the failure-feedback role, the separate gap
  # topic) must be applied FIRST, and the endpoint must be proven to reject
  # forgeries, before this is flipped.
  enable_self_monitoring = var.enable_self_monitoring
  selfmon_endpoint_url   = var.selfmon_endpoint_url

  # specs/20261010-cost-guardrails: a recurring monthly budget (notify only) and a Cost Anomaly
  # Detection monitor, both added beside the unchanged one-time credit ceiling. See
  # modules/budget/spend-guards.tf.
  monthly_limit_usd     = var.monthly_limit_usd
  anomaly_threshold_usd = var.anomaly_threshold_usd
  # Safe by default: neither of these creates a monitor, so apply cannot hit AWS's one SERVICE monitor limit.
  existing_anomaly_monitor_arn = var.existing_anomaly_monitor_arn
  create_anomaly_monitor       = var.create_anomaly_monitor
}

module "audit" {
  source = "../../modules/audit"
}

# Cost report (PR #138): twice-daily (07:00 / 19:00 Asia/Jerusalem) AWS cost report email. Also
# carries feature 039's "Log volume (month-to-date)" section — see log_group_prefixes below.
module "cost_report" {
  source             = "../../modules/cost_report"
  domain_name        = var.domain_name
  zone_id            = module.dns.zone_id
  to_email           = var.alert_email
  log_group_prefixes = ["/landfall/dev", "/landfall/prod"]
}

# Feature 039 — read-only, account-global CloudWatch Logs access (FR-003, SC-006). Created but
# attached to nothing; there is no human IAM principal in this account's Terraform state. See
# specs/039-budget-observability-logs/quickstart.md for the one-line operator attach step.
module "iam_logs_reader" {
  source = "../../modules/iam_logs_reader"
}

# GitHub Actions OIDC federation — account-wide singleton (IAM allows only one OIDC provider per
# unique issuer URL per account). envs/dev's (and later envs/prod's) deploy_role module trusts
# this provider's ARN via the existing terraform_remote_state read.
module "github_oidc" {
  source = "../../modules/github_oidc"
}

# DNS/MX follow-up (PR #138): route landfalls.ai's mail to Google Workspace (the domain had zero
# MX records — jhonny@landfalls.ai wasn't actually receivable anywhere — so the
# cost-report email above had nowhere to land). Single simplified MX record per
# Google's current setup guidance (replaces the older 5-record ASPMX.L.GOOGLE.COM
# set). SPF authorizes both Google Workspace's own outbound mail AND the SES
# identity the cost report sends from, so mail from either doesn't get
# spam-flagged for lacking SPF alignment.
#
# (These comments used to say "Feature 039" / "Feature 040" — both predate and are unrelated to
# specs/039-budget-observability-logs/, which is the AUTHORITATIVE "039" in this codebase. Retagged
# here and in modules/cost_report/ so one repo doesn't contain two different 039s — research.md's
# preamble and task T036.)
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
