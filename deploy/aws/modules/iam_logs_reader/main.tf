# Read-only CloudWatch Logs access, account-global (FR-003 / SC-006) — instantiated ONCE, in
# envs/shared/, alongside the other account-wide singletons (dns/budget/audit/cost_report). An
# IAM policy is an account-global resource; instantiating this per environment would collide on
# the policy name.
#
# Created but attached to NOTHING: there is no human IAM user/role in this account's Terraform
# state to attach it to (research.md Decision 5; contracts/module-interface.md). Attaching it to
# an actual engineer/SSO role is a documented one-line operator step (quickstart.md).

data "aws_iam_policy_document" "logs_read_only" {
  statement {
    sid    = "LandfallLogsReadOnly"
    effect = "Allow"
    actions = [
      "logs:StartQuery",
      "logs:GetQueryResults",
      "logs:GetLogEvents",
      "logs:FilterLogEvents",
    ]
    resources = [
      "arn:aws:logs:*:*:log-group:/landfall/*",
    ]
  }

  # logs:DescribeLogGroups and logs:StopQuery don't support resource-level scoping to a
  # log-group ARN — AWS requires Resource: "*" for these two actions specifically (they operate
  # account/region-wide by API design, not per-group). Still read-only: no Put*, no Delete*, no
  # PutRetentionPolicy anywhere in this policy, so a reader can never extend retention and
  # thereby create storage cost.
  statement {
    sid    = "LandfallLogsDescribeAndStopQuery"
    effect = "Allow"
    actions = [
      "logs:DescribeLogGroups",
      "logs:DescribeLogStreams",
      "logs:StopQuery",
    ]
    resources = ["*"]
  }
}

resource "aws_iam_policy" "logs_reader" {
  name        = var.policy_name
  description = "Read-only CloudWatch Logs access to every /landfall/* log group (FR-003, SC-006). No Put*/Delete*/PutRetentionPolicy anywhere."
  policy      = data.aws_iam_policy_document.logs_read_only.json

  tags = {
    project = "landfall"
  }
}
