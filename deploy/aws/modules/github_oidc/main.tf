# GitHub Actions OIDC federation — account-wide singleton (IAM allows only one OIDC provider per
# unique issuer URL per account), instantiated ONCE from envs/shared/, alongside the other
# account-wide singletons (dns/budget/audit/iam_logs_reader). GitHub mints a short-lived signed
# token per workflow run; this is what lets AWS trust it and hand back temporary credentials for
# one narrowly-scoped role (modules/deploy_role) — no AWS access keys stored as a GitHub secret,
# nothing long-lived to leak or rotate.

data "tls_certificate" "github" {
  url = "https://token.actions.githubusercontent.com"
}

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
  # AWS now trusts any OIDC provider whose certificate chains to a CA already in AWS's public
  # trust store (GitHub's does), so this thumbprint is no longer load-bearing for validation — the
  # API still requires a syntactically valid one, so it's still derived for real rather than
  # hardcoded to a value that could silently go stale.
  thumbprint_list = [data.tls_certificate.github.certificates[0].sha1_fingerprint]

  tags = {
    project = "landfall"
  }
}
