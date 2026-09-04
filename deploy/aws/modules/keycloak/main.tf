# Keycloak instance module — feature 044 (the operator's "use small machine, scale Keycloak down
# to fit, do it with Terraform, fix the routes" directive). Extends 035's architecture; every
# posture decision here is 035's, applied again rather than re-litigated.
#
# ── WHY THIS IS ITS OWN INSTANCE ───────────────────────────────────────────────
# Dev's app instance is a `t4g.small`: 1846 MB total, of which roughly 426 MB is free with the
# ten containers it already runs. A JVM cannot live in 426 MB. Keycloak therefore gets its own
# box rather than a bigger shared one, which also keeps the app instance inside the `t4g`
# promotional trial and this instance inside the SEPARATE standard 750 h/month `t2/t3.micro`
# free-tier allowance.
#
# ── THE MEMORY BUDGET, PLAINLY ─────────────────────────────────────────────────
# `t3.micro` is 1024 MB. Usable after the kernel and AL2023's own userspace is ~950 MB.
#
#     Amazon Linux 2023 base + systemd + SSM agent      ~180 MB
#     dockerd + containerd + the container shim          ~90 MB
#     Keycloak JVM (see below)                       ~560-640 MB
#     ------------------------------------------------------------
#     total                                          ~830-910 MB   of ~950 MB
#
# The JVM figure is heap (384 MB) plus the non-heap the JVM always needs on top of it:
# metaspace (capped at 128 MB, typically ~90 MB used by Quarkus + Keycloak's classes), code
# cache (~40 MB), thread stacks (~30 MB), GC and JIT structures (~20 MB), direct byte buffers
# (capped at 64 MB, typically far less). Empirically Keycloak 26 on a 384 MB heap settles around
# 560-600 MB RSS once warm.
#
# `-Xmx384m` is the number because 512 MB — Keycloak's own documented production minimum — plus
# the ~200 MB of non-heap it drags along plus ~270 MB of operating system does not fit in 950 MB.
# 384 MB does, with roughly 40-120 MB of margin. Three things buy that margin back:
#
#   1. `--optimized` against a PRE-BUILT image (images.tf runs `kc.sh build` at image-build time,
#      so the augmentation step never runs on this box — it is the single most memory-hungry
#      thing Keycloak does, and it would run at every boot otherwise);
#   2. `KC_CACHE=local`, which keeps Infinispan single-node and never starts JGroups. The `start`
#      default is the distributed `ispn` stack, which is pure overhead for one node;
#   3. `-XX:+UseSerialGC`, which drops G1's per-region bookkeeping and its concurrent GC threads.
#      At this heap size and this concurrency (a handful of Landfall staff) the pause cost is
#      irrelevant and the native-memory saving is not.
#
# ── WHAT HAPPENS IF IT DOES NOT FIT ────────────────────────────────────────────
# Honest answer: 1 GB is genuinely tight and this is the part of the design most likely to fail.
#
#   * `-XX:+ExitOnOutOfMemoryError` means a heap exhaustion KILLS the JVM instead of leaving a
#     thrashing, half-alive Keycloak. `restart: unless-stopped` (the systemd unit in
#     user_data) then restarts it. A crash-loop is loud; a 40-second login is not.
#   * `var.swap_mb` puts a 1 GB swapfile on the root volume. That is insurance against a
#     transient spike (realm import, first admin login), NOT a substitute for headroom — if
#     Keycloak lives in swap it will be unusably slow and the answer is the next line, not more
#     swap.
#   * The escalation is `instance_type = "t3.small"` (2 GB). It leaves the free tier and costs
#     about $15/month on-demand. That is the fix; do not chase this with more JVM flags.
#
# ── POSTURE (Constitution Principle II, unchanged from 035) ────────────────────
#   * No SSH. No key pair. SSM Session Manager is the only administrative path.
#   * Encrypted root volume (default AWS-managed KMS key, no extra cost).
#   * IMDSv2 required.
#   * Ingress 8080 from the app instance's security group ONLY — never 0.0.0.0/0. Keycloak is
#     not on the internet; Caddy on the app instance is its only front door.
#   * The public IP is EGRESS ONLY (no NAT Gateway in this VPC — 035 research.md Decision 2).
#
# ── ⚠️ user_data AND INSTANCE REPLACEMENT ──────────────────────────────────────
# `user_data_replace_on_change = true` below, matching the app instance. ANY edit to
# templates/user_data.sh.tftpl — or to any value interpolated into it — DESTROYS AND RECREATES
# this instance. That is harmless today (this is a brand-new instance and Keycloak's state lives
# in Postgres on the app instance, not on this disk), and it is stated here so that nobody is
# surprised the first time a one-line comment change in the template proposes a replacement.
# Configuration that should NOT trigger that lives in SSM and is re-read on every boot; put new
# knobs there, not in user_data.
#
# ── LOGS ───────────────────────────────────────────────────────────────────────
# Deliberately the Docker default `json-file` driver, NOT the awslogs driver feature 039 wires up
# for the app instance's containers. This instance is outside 039's log-group set, so awslogs
# would need a new group, new retention, new alarm budget and new IAM — for a service that logs
# almost nothing in a personnel realm. `docker logs` over an SSM session is the read path.

data "aws_ami" "amazon_linux_x86" {
  most_recent = true
  owners      = ["amazon"]

  filter {
    name   = "name"
    values = ["al2023-ami-*-x86_64"] # x86_64, NOT arm64 — see variables.tf's instance_type
  }

  filter {
    name   = "architecture"
    values = ["x86_64"]
  }

  filter {
    name   = "virtualization-type"
    values = ["hvm"]
  }
}

locals {
  ssm_prefix = "/landfall-keycloak/${var.environment}"

  # jdbc:, not postgresql: — this is Keycloak's KC_DB_URL, consumed by the JDBC driver.
  # var.db_endpoint is already `host:port` (RDS's `endpoint` output shape; a containerized
  # environment passes `<app private ip>:5432` explicitly — see the variable's own comment).
  db_jdbc_url = "jdbc:postgresql://${var.db_endpoint}/${var.db_name}"

  user_data_rendered = templatefile("${path.module}/templates/user_data.sh.tftpl", {
    aws_region     = var.aws_region
    ssm_prefix     = local.ssm_prefix
    ecr_registry   = split("/", aws_ecr_repository.keycloak.repository_url)[0]
    keycloak_image = "${aws_ecr_repository.keycloak.repository_url}:latest"
    keycloak_realm = var.keycloak_realm
    swap_mb        = var.swap_mb
  })
}

# ---- Configuration, in this instance's OWN SSM namespace ----
#
# Deliberately NOT under /landfall/${environment}/* — that namespace is fetched RECURSIVELY by
# the app instance's user_data into its .env, and it holds every application secret. This
# instance has no business reading Stripe keys or the session secret, and its IAM policy
# (iam.tf) grants exactly this prefix and nothing else.
#
# Re-read on every boot, so rotating any of these is "change the value, restart the instance" —
# not an instance replacement.

resource "aws_ssm_parameter" "config" {
  for_each = {
    KC_DB_URL               = local.db_jdbc_url
    KC_DB_USERNAME          = var.db_username
    KC_DB_PASSWORD          = var.db_password
    KC_HOSTNAME             = var.keycloak_hostname
    KEYCLOAK_ADMIN          = "admin"
    KEYCLOAK_ADMIN_PASSWORD = var.admin_password
    JAVA_OPTS_APPEND        = var.java_opts_append
  }

  name  = "${local.ssm_prefix}/${each.key}"
  type  = "SecureString"
  value = each.value

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

resource "aws_instance" "keycloak" {
  ami                    = data.aws_ami.amazon_linux_x86.id
  instance_type          = var.instance_type
  subnet_id              = var.subnet_id
  private_ip             = var.private_ip
  vpc_security_group_ids = [var.security_group_id]
  iam_instance_profile   = aws_iam_instance_profile.keycloak.name

  # Public IP for EGRESS only (image pull, dnf, SSM). Inbound is governed entirely by the
  # security group, which admits 8080 from the app instance's group and nothing else.
  associate_public_ip_address = true

  # No SSH key pair — SSM Session Manager only (035 research.md Decision 9).
  key_name = null

  root_block_device {
    volume_type = "gp3"
    volume_size = var.root_volume_size
    encrypted   = true # 035 research.md Decision 10 — default AWS-managed KMS key
  }

  metadata_options {
    http_tokens   = "required" # IMDSv2 only
    http_endpoint = "enabled"
  }

  user_data = local.user_data_rendered
  # See the header: this DESTROYS AND RECREATES the instance on any user_data change.
  user_data_replace_on_change = true

  depends_on = [
    null_resource.build_push_keycloak,
    aws_ssm_parameter.config,
  ]

  tags = {
    Name        = "landfall-${var.environment}-keycloak"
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

# No Elastic IP, on purpose. The app instance has one because DNS points at it and the Budget
# Action circuit breaker stops/starts it; nothing points at THIS instance by address — Caddy
# reaches it on its fixed PRIVATE ip, which survives stop/start for free. A second Elastic IP
# would be a second billable public IPv4 address for no benefit.
