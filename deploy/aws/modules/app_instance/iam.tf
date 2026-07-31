# Least-privilege instance role — FR-011. Exactly four grants, no wildcards beyond what's
# genuinely required:
#   1. Read this environment's SSM parameter namespace (secrets module's policy).
#   2. AWS-managed SSM Session Manager core policy — the only administrative access path,
#      no SSH key pair exists for this instance (research.md Decision 9).
#   3. CloudWatch — now TWO separate statements (feature 039 split what used to be one):
#        3a. Logs write, SCOPED to this environment's own /landfall/{environment}/* groups
#            (var.logs_write_policy_json, from modules/logging — research.md Decision 5). No
#            more logs:CreateLogGroup (Terraform owns every group) and no more Resource: "*".
#        3b. cloudwatch:PutMetricData on Resource: "*" — UNCHANGED from 035's original grant.
#            The agent implementing 039 proposed removing this (nothing calls it today); the
#            operator overruled that 2026-07-31 and kept it exactly as-is. See iam.tf below and
#            research.md Decision 5 for the full rationale and the accepted residual risk.
#   4. bedrock:InvokeModel*, scoped to the specific Claude model ARN(s) — research.md Decision 13.

data "aws_iam_policy_document" "assume_role" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "instance" {
  name               = "landfall-${var.environment}-app-instance"
  assume_role_policy = data.aws_iam_policy_document.assume_role.json

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

# ---- 1. SSM parameter read (from the secrets module) ----
resource "aws_iam_role_policy" "ssm_read" {
  name   = "ssm-parameter-read"
  role   = aws_iam_role.instance.id
  policy = var.secrets_read_policy_json
}

# ---- 2. SSM Session Manager (no SSH — research.md Decision 9) ----
resource "aws_iam_role_policy_attachment" "ssm_session_manager" {
  role       = aws_iam_role.instance.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

# ---- 3a. CloudWatch Logs write — SCOPED to this environment's own log groups (feature 039) ----
# Sourced from modules/logging's write_policy_json output (contracts/module-interface.md M1/M2):
# only logs:CreateLogStream/PutLogEvents/DescribeLogStreams on this environment's own
# /landfall/{environment}/* groups. No logs:CreateLogGroup — Terraform (modules/logging) owns
# every group with explicit retention; a missing group is now a loud driver-side failure rather
# than something the instance can silently paper over by creating a never-expiring one.
resource "aws_iam_role_policy" "logs_write" {
  name   = "logs-write-scoped"
  role   = aws_iam_role.instance.id
  policy = var.logs_write_policy_json
}

# ---- 3b. CloudWatch custom-metrics write — UNCHANGED 035 grant, deliberately left in place ----
# This used to be bundled into the same statement as the logs actions above. The agent
# implementing feature 039 proposed removing it entirely (nothing on the instance calls it: no
# CloudWatch agent is installed, no application code publishes metrics), which would have
# structurally enforced FR-010 ("no metrics collection"). The operator OVERRULED that 2026-07-31
# and chose not to edit working 035 infrastructure for a hypothetical — so this grant is
# byte-for-byte the same permission (Allow, Resource: "*") it always was, just split into its own
# statement so it can be preserved unedited while the logs statement above is narrowed
# independently. FR-010 is therefore enforced by intention/review, not by IAM (research.md
# Decision 5) — the twice-daily cost-report email and 035's Budget Action are the compensating
# controls if that ever changes silently.
data "aws_iam_policy_document" "cloudwatch_metrics" {
  statement {
    sid    = "WriteOwnMetrics"
    effect = "Allow"
    actions = [
      "cloudwatch:PutMetricData",
    ]
    resources = ["*"] # CloudWatch metrics actions don't support fine-grained resource ARNs for this shape
  }
}

resource "aws_iam_role_policy" "cloudwatch_metrics" {
  name   = "cloudwatch-metrics-write"
  role   = aws_iam_role.instance.id
  policy = data.aws_iam_policy_document.cloudwatch_metrics.json
}

# ---- 4. Bedrock — scoped to specific model ARNs only, never bedrock:* / Resource "*" ----
data "aws_iam_policy_document" "bedrock" {
  statement {
    sid    = "InvokeDiagnosisAgentModelsOnly"
    effect = "Allow"
    actions = [
      "bedrock:InvokeModel",
      "bedrock:InvokeModelWithResponseStream",
    ]
    resources = var.bedrock_model_arns
  }
}

resource "aws_iam_role_policy" "bedrock" {
  name   = "bedrock-invoke-scoped"
  role   = aws_iam_role.instance.id
  policy = data.aws_iam_policy_document.bedrock.json
}

# ---- ECR pull (for docker compose pull on the instance itself) ----
resource "aws_iam_role_policy_attachment" "ecr_read" {
  role       = aws_iam_role.instance.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonEC2ContainerRegistryReadOnly"
}

# ---- 5. Read the rendered docker-compose.yml/Caddyfile (feature 036) ----
# A separate namespace/statement from grant 1 above (secrets_read_policy_json only covers
# /landfall/${environment}/*) — see main.tf's aws_ssm_parameter.docker_compose/caddyfile comment
# for why these live outside that path.
data "aws_iam_policy_document" "compose_read" {
  statement {
    sid    = "ReadRenderedComposeFiles"
    effect = "Allow"
    actions = [
      "ssm:GetParameter",
    ]
    resources = [
      "arn:aws:ssm:*:*:parameter/landfall-compose/${var.environment}/*",
    ]
  }
}

resource "aws_iam_role_policy" "compose_read" {
  name   = "ssm-compose-read"
  role   = aws_iam_role.instance.id
  policy = data.aws_iam_policy_document.compose_read.json
}

# ---- 6. Read this environment's own CloudWatch ALARM state (feature 040) ----
#
# US3's reconciliation sweep asks CloudWatch what it believes happened and diffs
# that against what Landfall recorded, so an unrecorded window becomes visibly
# UNRECORDED rather than indistinguishable from a healthy one (FR-011).
#
# READ-ONLY and RESOURCE-SCOPED, following feature 039's scoped-policy pattern:
# only this environment's own `landfall-{environment}-*` alarms, never `*`. There
# is deliberately no cloudwatch:SetAlarmState — the sweep observes; it never
# changes an alarm, which would let the platform rewrite the very history it is
# using to audit itself.
#
# `Describe*` calls are free, so the 15-minute sweep costs nothing.
data "aws_iam_policy_document" "cloudwatch_alarms_read" {
  statement {
    sid    = "ReadLandfall${title(var.environment)}AlarmHistory"
    effect = "Allow"
    actions = [
      "cloudwatch:DescribeAlarmHistory",
      "cloudwatch:DescribeAlarms",
    ]
    resources = [
      "arn:aws:cloudwatch:*:*:alarm:landfall-${var.environment}-*",
    ]
  }
}

resource "aws_iam_role_policy" "cloudwatch_alarms_read" {
  name   = "cloudwatch-alarms-read-scoped"
  role   = aws_iam_role.instance.id
  policy = data.aws_iam_policy_document.cloudwatch_alarms_read.json
}

resource "aws_iam_instance_profile" "instance" {
  name = "landfall-${var.environment}-app-instance"
  role = aws_iam_role.instance.name
}
