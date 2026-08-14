# Per-environment Budget Action — the actual circuit breaker (research.md Decision 8). At 100% of
# the shared $200 budget it stops this environment's compute rather than only notifying.
# Instantiated once from envs/dev and once from envs/prod, each targeting only its own
# instance(s) — see budget/main.tf's header comment for why this isn't one combined action.
#
# WHETHER it stops without a human is now the caller's choice (var.approval_model, feature 092
# FR-016). An environment nobody depends on should keep stopping automatically. An environment
# serving customers must not: there, this is no longer a cost guard but an unattended
# production-outage mechanism, and it is set to MANUAL so the stop waits for a person.

data "aws_iam_policy_document" "budgets_assume_role" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["budgets.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "budget_action" {
  name               = "landfall-${var.environment}-budget-action"
  assume_role_policy = data.aws_iam_policy_document.budgets_assume_role.json

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

data "aws_iam_policy_document" "stop_compute" {
  statement {
    sid       = "StopThisEnvironmentsInstance"
    effect    = "Allow"
    actions   = ["ec2:StopInstances", "ec2:DescribeInstances"]
    resources = ["*"] # ec2:StopInstances doesn't support resource-level ARN restriction on this action shape
  }

  dynamic "statement" {
    for_each = var.manage_rds ? [1] : []
    content {
      sid       = "StopThisEnvironmentsDatabase"
      effect    = "Allow"
      actions   = ["rds:StopDBInstance", "rds:DescribeDBInstances"]
      resources = ["*"]
    }
  }
}

resource "aws_iam_role_policy" "stop_compute" {
  name   = "stop-compute"
  role   = aws_iam_role.budget_action.id
  policy = data.aws_iam_policy_document.stop_compute.json
}

resource "aws_budgets_budget_action" "stop_ec2" {
  budget_name        = var.budget_name
  action_type        = "RUN_SSM_DOCUMENTS"
  approval_model     = var.approval_model # feature 092 FR-016: MANUAL once customers depend on this environment
  notification_type  = "ACTUAL"
  execution_role_arn = aws_iam_role.budget_action.arn

  action_threshold {
    action_threshold_type  = "PERCENTAGE"
    action_threshold_value = 100
  }

  definition {
    ssm_action_definition {
      action_sub_type = "STOP_EC2_INSTANCES"
      instance_ids    = [var.ec2_instance_id]
      region          = data.aws_region.current.region
    }
  }

  subscriber {
    subscription_type = "SNS"
    address           = var.sns_topic_arn
  }
}

resource "aws_budgets_budget_action" "stop_rds" {
  count = var.manage_rds ? 1 : 0

  budget_name        = var.budget_name
  action_type        = "RUN_SSM_DOCUMENTS"
  approval_model     = var.approval_model
  notification_type  = "ACTUAL"
  execution_role_arn = aws_iam_role.budget_action.arn

  action_threshold {
    action_threshold_type  = "PERCENTAGE"
    action_threshold_value = 100
  }

  definition {
    ssm_action_definition {
      action_sub_type = "STOP_RDS_INSTANCES"
      instance_ids    = [var.rds_instance_id]
      region          = data.aws_region.current.region
    }
  }

  subscriber {
    subscription_type = "SNS"
    address           = var.sns_topic_arn
  }
}

data "aws_region" "current" {}
