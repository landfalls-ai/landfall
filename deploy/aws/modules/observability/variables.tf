# Observability instance module inputs — 20260825-service-extraction-roadmap US7.
# Shape and posture mirror modules/keycloak (feature 044), the house dedicated-
# instance precedent, decision for decision.

variable "environment" {
  description = "dev | prod — namespaces the SSM prefix, tags, and log groups."
  type        = string
}

variable "instance_type" {
  description = <<-EOT
    t4g.small (2 GB, arm64) default: the five services' combined steady-state
    footprint measured on the app instance was roughly 700-900 MB (Prometheus
    and Loki dominate), so 2 GB leaves honest headroom where the app instance
    had none — which is the whole reason for this module.
  EOT
  type        = string
  default     = "t4g.small"
}

variable "subnet_id" {
  description = "Public subnet (egress-only public IP; ingress is SG-gated)."
  type        = string
}

variable "private_ip" {
  description = <<-EOT
    FIXED private address, an INPUT on purpose — the keycloak module's own
    cycle-breaking pattern: the app instance names this address (OTLP endpoint,
    promtail's Loki push URL) as an env-level literal WITHOUT a module
    dependency, while THIS module may freely depend on the app instance's
    computed private_ip for its Prometheus scrape targets. One dependency
    direction, no cycle.
  EOT
  type        = string
}

variable "security_group_id" {
  description = "modules/network's observability SG (ingress 4318 + 3100 from the app SG only)."
  type        = string
}

variable "app_private_ip" {
  description = <<-EOT
    The app instance's private IP — Prometheus's scrape targets: core-api's
    direct exporter on :9464 plus the three extracted-service entrypoints on
    :9465-:9467 (each container's own :9464, published per-service).
  EOT
  type        = string
}

variable "api_origin" {
  description = <<-EOT
    The PUBLIC canonical API origin Alertmanager's webhook calls —
    "https://api.landfalls.ai" (operator directive 2026-08-25: `api.`, never
    `api-dev.`; both alias the same Caddy site, api. is canonical). Public on
    purpose (FR-008a of the otel-collector feature): never an internal-VPC
    shortcut, so it can never silently diverge from what a real customer's
    Alertmanager would call.
  EOT
  type        = string
}

variable "alertmanager_webhook_secret" {
  description = "Shared secret for POST /triggers/alertmanager (moved here with the stack)."
  type        = string
  default     = ""
  sensitive   = true
}

variable "grafana_admin_password" {
  description = "Grafana admin credential — SecureString in this module's own SSM namespace."
  type        = string
  sensitive   = true
}

variable "logs_write_policy_json" {
  description = <<-EOT
    modules/logging's scoped CloudWatch-Logs write policy. The five services
    keep their EXISTING /landfall/{environment}/* log groups (same names, same
    retention, same alarms) — only the writing instance changes, so this role
    needs the same scoped grant the app instance has.
  EOT
  type        = string
}

variable "log_group_prefix" {
  description = "e.g. /landfall/dev — interpolated into the compose awslogs options."
  type        = string
}

variable "aws_region" {
  type = string
}

variable "root_volume_size" {
  description = "GiB. Prometheus (3d retention) + Loki + Grafana share the root disk, as they did on the app instance."
  type        = number
  default     = 20
}
