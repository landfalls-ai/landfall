variable "environment" {
  description = "Environment name (dev | prod) — used for tagging and naming only."
  type        = string
}

variable "vpc_cidr" {
  description = "CIDR block for this environment's VPC. Dev and prod each get their own VPC — no peering."
  type        = string
  default     = "10.0.0.0/16"
}

variable "public_subnet_cidr" {
  description = "CIDR for the single public subnet the app instance lives in."
  type        = string
  default     = "10.0.1.0/24"
}

variable "enable_keycloak_instance" {
  description = <<-EOT
    Feature 044 — when true, this module also emits the TWO security groups the
    dedicated Keycloak instance needs. Default false, so an environment that
    does not run a standalone Keycloak produces byte-identical resources to
    before this variable existed (no plan diff on `dev` today).

    Both groups live HERE rather than in `modules/keycloak` on purpose:

      * the app-instance side of the pairing (`keycloak_db_access`) has to be
        ATTACHED to the app instance, and `modules/app_instance` must not depend
        on `modules/keycloak` — the Keycloak instance depends on the app
        instance's private IP for its database, and the reverse dependency would
        be a graph cycle;
      * the app-instance security group in this file uses INLINE `ingress`
        blocks. Adding a standalone `aws_security_group_rule` to that same group
        from another module is the classic AWS-provider footgun: Terraform
        reconciles the inline set on every apply and silently deletes the
        out-of-band rule. A SECOND group attached to the same instance avoids
        that entirely.
  EOT
  type        = bool
  default     = false
}

variable "keycloak_uses_managed_db" {
  description = <<-EOT
    Feature 044 on a managed-RDS environment (dev since the 2026-08-21
    cutover). When true (and `enable_keycloak_instance` is true):

      * the DATABASE security group additionally admits 5432 from the Keycloak
        instance's SG — Keycloak's database is a dedicated database on the RDS
        instance, not a container on the app instance;
      * `keycloak_db_access` (the app-instance-attached group for the
        containerized-Postgres path) is NOT created — there is no Postgres on
        the app instance to reach.

    Default false, preserving the original containerized shape byte-for-byte
    for any environment still on it. Meaningless unless
    `enable_keycloak_instance` is also true.
  EOT
  type        = bool
  default     = false
}

variable "private_subnet_cidrs" {
  description = <<-EOT
    CIDRs for the private (database) subnets. RDS DB Subnet Groups require subnets spanning at
    least two Availability Zones even for a single-AZ instance, so this needs two entries even
    though only one AZ actually holds a running database (research.md Decision 2/5).
  EOT
  type        = list(string)
  default     = ["10.0.10.0/24", "10.0.11.0/24"]
}


variable "enable_observability_instance" {
  description = <<-EOT
    20260825-service-extraction-roadmap US7: emit the observability instance's
    SG pairing (observability + observability_scrape). Default false, so an
    environment without the dedicated instance has no diff — the same gating
    convention enable_keycloak_instance established.
  EOT
  type        = bool
  default     = false
}

# ---- 20261010-lab-observability: the demo lab's pairing with the observability instance ----
# Both empty by default, which renders no route and no rule: an environment without a peered lab
# has no diff at all. The lab's collector pushes its CloudWatch and CloudTrail telemetry to Loki
# (3100) and Prometheus (9090) on the observability instance over the peering.
variable "lab_peering_connection_id" {
  description = "The VPC peering connection to the demo lab (created by envs/demo-lab). Empty = not peered."
  type        = string
  default     = ""
}

variable "lab_subnet_cidr" {
  description = "The demo lab's public subnet. The only place the observability instance accepts the lab's pushes from."
  type        = string
  default     = ""
}
