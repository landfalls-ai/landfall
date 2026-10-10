# Observability instance module — 20260825-service-extraction-roadmap US7 (design-review F18):
# the otel-collector / prometheus / alertmanager / loki / grafana stack, offloaded from the app
# instance to its own EC2. modules/keycloak (feature 044) is the precedent, applied again rather
# than re-litigated:
#
#   * WHY ITS OWN INSTANCE — the app instance is a t4g.small already carrying core-api + the
#     three extracted services + caddy + nats + openfga + sandbox-worker + promtail; the five
#     observability containers were the largest remaining co-tenants (~700-900 MB steady-state,
#     Prometheus + Loki dominating) and the operator directed the offload. Telemetry storage
#     dying must also never take incident response down with it, and vice versa.
#   * WHAT STAYS BEHIND — promtail: it discovers containers through the APP host's Docker
#     socket, so it runs where the containers it ships logs for run, and pushes to Loki here.
#   * POSTURE (unchanged from 035/044): no SSH, SSM Session Manager only; encrypted root;
#     IMDSv2 required; public IP for egress only (image pulls, SSM); ingress ONLY from the app
#     instance's SG (4318 OTLP push, 3100 promtail push) — nothing public routes here, exactly
#     as before the move (Grafana access = SSM port-forward).
#   * LOGS — the five services KEEP their module.logging groups (same names/retention/alarms);
#     only the writing instance changed, so iam.tf attaches the same scoped write policy.
#   * user_data_replace_on_change = true, like both siblings: ANY user_data edit replaces this
#     instance. All state here is derived (metrics/logs with 3d retention, reprovisionable
#     Grafana) — replacement is loud but cheap, by design.

data "aws_ami" "amazon_linux_arm" {
  most_recent = true
  owners      = ["amazon"]

  filter {
    name = "name"
    # STANDARD AL2023 arm64 — never the -minimal- variant, which ships without the SSM Agent
    # (the exact live failure the app instance's ami_id pin documents, 2026-08-07).
    values = ["al2023-ami-2023*-arm64"]
  }

  filter {
    name   = "architecture"
    values = ["arm64"]
  }

  filter {
    name   = "virtualization-type"
    values = ["hvm"]
  }
}

locals {
  ssm_prefix = "/landfall-obs/${var.environment}"

  strip = "/(?m)^[ \\t]*#.*\\n/"

  # Same comment-stripping every rendered file in app_instance gets, same reason (the 8192-char
  # Advanced-tier ceiling); the compose body is additionally gzipped, matching the app
  # instance's own parameter after the extraction pushed IT over the ceiling.
  docker_compose_rendered = replace(templatefile("${path.module}/templates/docker-compose.yml.tftpl", {
    aws_region       = var.aws_region
    log_group_prefix = var.log_group_prefix
    # Prometheus (9090) and Grafana (3000) publish on this private address only,
    # for core-api's own integration reads from the app instance (SG-gated).
    private_ip = var.private_ip
  }), local.strip, "")

  otel_collector_config_rendered = replace(templatefile("${path.module}/templates/otel-collector-config.yaml.tftpl", {}), local.strip, "")
  prometheus_config_rendered = replace(templatefile("${path.module}/templates/prometheus.yml.tftpl", {
    # Cross-instance scrape targets — the app instance publishes each service's direct
    # Prometheus exporter on its own host port (core-api 9464; worker/ingest/gateway
    # 9465-9467), SG-gated to this instance only.
    app_private_ip = var.app_private_ip
  }), local.strip, "")
  prometheus_rules_rendered = replace(templatefile("${path.module}/templates/prometheus-rules.yml.tftpl", {}), local.strip, "")
  alertmanager_config_rendered = replace(templatefile("${path.module}/templates/alertmanager.yml.tftpl", {
    api_origin                  = var.api_origin
    alertmanager_webhook_secret = var.alertmanager_webhook_secret
  }), local.strip, "")
  loki_config_rendered         = replace(templatefile("${path.module}/templates/loki-config.yaml.tftpl", {}), local.strip, "")
  loki_rules_rendered          = replace(templatefile("${path.module}/templates/loki-rules.yml.tftpl", {}), local.strip, "")
  grafana_datasources_rendered = replace(templatefile("${path.module}/templates/grafana-datasources.yaml.tftpl", {}), local.strip, "")
  grafana_alerting_rendered    = replace(templatefile("${path.module}/templates/grafana-alerting.yaml.tftpl", {}), local.strip, "")
  grafana_dashboards_rendered  = replace(templatefile("${path.module}/templates/grafana-dashboards.yaml.tftpl", {}), local.strip, "")
  # One source for the lab's dashboard, shared with its local rehearsal; minified to stay under the
  # SSM Advanced-tier ceiling.
  grafana_dashboard_lab_rendered = jsonencode(jsondecode(file("${path.module}/../../../../demos/lab/box/observability/grafana/dashboards/lab-aws.json")))

  user_data_rendered = templatefile("${path.module}/templates/user_data.sh.tftpl", {
    aws_region = var.aws_region
    ssm_prefix = local.ssm_prefix
  })

  config_files = {
    "docker-compose-yml"         = base64gzip(local.docker_compose_rendered)
    "otel-collector-config-yaml" = local.otel_collector_config_rendered
    "prometheus-yml"             = local.prometheus_config_rendered
    "prometheus-rules-yml"       = local.prometheus_rules_rendered
    "alertmanager-yml"           = local.alertmanager_config_rendered
    "loki-config-yaml"           = local.loki_config_rendered
    "loki-rules-yml"             = local.loki_rules_rendered
    "grafana-datasources-yaml"   = local.grafana_datasources_rendered
    "grafana-alerting-yaml"      = local.grafana_alerting_rendered
    # 20261010-lab-observability. The dashboard is base64 because SSM refuses a value containing
    # "{{" (Grafana's legendFormat uses it); the redeploy step decodes it. NOT fetched by user_data (editing it replaces the instance): the
    # redeploy step below carries them, and runs again whenever the instance is replaced.
    "grafana-dashboards-yaml"    = local.grafana_dashboards_rendered
    "grafana-dashboard-lab-json" = base64encode(local.grafana_dashboard_lab_rendered)
  }
}

# ---- Rendered config, in this instance's OWN SSM namespace ----
# Same separation rationale as /landfall-compose and /landfall-keycloak: this instance's IAM
# reads exactly this prefix; it has no business reading application secrets. Re-fetched by the
# redeploy provisioner below, so a config change rolls out in place — never an instance replace.
resource "aws_ssm_parameter" "config" {
  for_each = local.config_files

  name  = "${local.ssm_prefix}/${each.key}"
  type  = "String"
  tier  = "Advanced"
  value = each.value

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

# Grafana's admin credential — the only secret this instance holds.
resource "aws_ssm_parameter" "grafana_admin_password" {
  name  = "${local.ssm_prefix}/GRAFANA_ADMIN_PASSWORD"
  type  = "SecureString"
  value = var.grafana_admin_password

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

resource "aws_instance" "observability" {
  ami                    = data.aws_ami.amazon_linux_arm.id
  instance_type          = var.instance_type
  subnet_id              = var.subnet_id
  private_ip             = var.private_ip
  vpc_security_group_ids = [var.security_group_id]
  iam_instance_profile   = aws_iam_instance_profile.observability.name

  # Egress-only public IP (image pulls, SSM); ingress is governed entirely by the SG.
  associate_public_ip_address = true

  key_name = null # SSM Session Manager only

  root_block_device {
    volume_type = "gp3"
    volume_size = var.root_volume_size
    encrypted   = true
  }

  metadata_options {
    http_tokens   = "required"
    http_endpoint = "enabled"
  }

  user_data                   = local.user_data_rendered
  user_data_replace_on_change = true

  depends_on = [
    aws_ssm_parameter.config,
    aws_ssm_parameter.grafana_admin_password,
  ]

  tags = {
    Name        = "landfall-${var.environment}-observability"
    environment = var.environment
    project     = "landfall"
  }

  # The AMI is looked up as "most recent" at plan time, so every Amazon Linux
  # release would force a destroy-and-recreate of this instance on the next
  # apply (seen 2026-09-04: a targeted production plan wanted to replace the
  # Keycloak box, ami-0cb4805a67d37bd33 -> ami-0ac62d2d72afdce51). The lookup
  # still picks the newest image for a NEW instance; an existing one keeps the
  # image it booted from. Rotate deliberately with `terraform taint` or by
  # removing this block for one apply.
  lifecycle {
    ignore_changes = [ami]
  }
}

# ---- Steady-state config rollout, mirroring app_instance's redeploy_compose ----
resource "null_resource" "redeploy_compose" {
  triggers = {
    config_hash = sha256(jsonencode(local.config_files))
    instance_id = aws_instance.observability.id
  }

  provisioner "local-exec" {
    command = <<-EOT
      set -e
      COMMANDS=$(cat <<'JSON'
      ["set -e","cd /opt/landfall-obs","aws ssm get-parameter --name ${local.ssm_prefix}/docker-compose-yml --query Parameter.Value --output text --region ${var.aws_region} | base64 -d | gunzip > docker-compose.yml","for f in otel-collector-config-yaml:otel-collector-config.yaml prometheus-yml:prometheus.yml prometheus-rules-yml:prometheus-rules.yml alertmanager-yml:alertmanager.yml loki-config-yaml:loki-config.yaml loki-rules-yml:loki-rules.yml grafana-datasources-yaml:grafana-datasources.yaml grafana-alerting-yaml:grafana-alerting.yaml grafana-dashboards-yaml:grafana-dashboards.yaml; do aws ssm get-parameter --name ${local.ssm_prefix}/$${f%%:*} --query Parameter.Value --output text --region ${var.aws_region} > $${f##*:}; done","aws ssm get-parameter --name ${local.ssm_prefix}/grafana-dashboard-lab-json --query Parameter.Value --output text --region ${var.aws_region} | base64 -d > grafana-dashboard-lab.json","echo GRAFANA_ADMIN_PASSWORD=$(aws ssm get-parameter --name ${local.ssm_prefix}/GRAFANA_ADMIN_PASSWORD --with-decryption --query Parameter.Value --output text --region ${var.aws_region}) > .env","docker compose pull --quiet || true","docker compose up -d --remove-orphans"]
      JSON
      )
      COMMAND_ID=$(aws ssm send-command \
        --instance-ids ${aws_instance.observability.id} \
        --document-name "AWS-RunShellScript" \
        --parameters commands="$COMMANDS" \
        --region ${var.aws_region} \
        --query 'Command.CommandId' --output text)
      aws ssm wait command-executed --command-id "$COMMAND_ID" --instance-id ${aws_instance.observability.id} --region ${var.aws_region} || {
        aws ssm get-command-invocation --command-id "$COMMAND_ID" --instance-id ${aws_instance.observability.id} --region ${var.aws_region} \
          --query 'StandardErrorContent' --output text
        exit 1
      }
    EOT
  }
}
