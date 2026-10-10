# Network module — research.md Decision 2: no NAT Gateway anywhere. The app instance sits in a
# PUBLIC subnet (it needs public inbound anyway; FR-008 only requires isolating resources that
# don't need public exposure). The database sits in a PRIVATE subnet with no route to the
# internet at all — it needs none, since nothing initiates outbound connections from it.

data "aws_availability_zones" "available" {
  state = "available"
}

resource "aws_vpc" "main" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = {
    Name        = "landfall-${var.environment}-vpc"
    environment = var.environment
    project     = "landfall"
  }
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id

  tags = {
    Name        = "landfall-${var.environment}-igw"
    environment = var.environment
    project     = "landfall"
  }
}

# ---- Public subnet (the app instance) ----

resource "aws_subnet" "public" {
  vpc_id                  = aws_vpc.main.id
  cidr_block              = var.public_subnet_cidr
  availability_zone       = data.aws_availability_zones.available.names[0]
  map_public_ip_on_launch = true

  tags = {
    Name        = "landfall-${var.environment}-public"
    environment = var.environment
    project     = "landfall"
  }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }

  # The way back to the demo lab's subnet, for the answers to its pushes (20261010-lab-observability).
  dynamic "route" {
    for_each = var.lab_peering_connection_id != "" ? [1] : []
    content {
      cidr_block                = var.lab_subnet_cidr
      vpc_peering_connection_id = var.lab_peering_connection_id
    }
  }

  tags = {
    Name        = "landfall-${var.environment}-public-rt"
    environment = var.environment
    project     = "landfall"
  }
}

resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

# ---- Private subnets (the database — no NAT, no internet route) ----

resource "aws_subnet" "private" {
  count             = length(var.private_subnet_cidrs)
  vpc_id            = aws_vpc.main.id
  cidr_block        = var.private_subnet_cidrs[count.index]
  availability_zone = data.aws_availability_zones.available.names[count.index]

  tags = {
    Name        = "landfall-${var.environment}-private-${count.index}"
    environment = var.environment
    project     = "landfall"
  }
}

# Default route table with no internet route — private subnets stay isolated (deliberately not
# associated with aws_route_table.public). No explicit routes needed beyond the VPC-local default.
resource "aws_route_table" "private" {
  vpc_id = aws_vpc.main.id

  tags = {
    Name        = "landfall-${var.environment}-private-rt"
    environment = var.environment
    project     = "landfall"
  }
}

resource "aws_route_table_association" "private" {
  count          = length(aws_subnet.private)
  subnet_id      = aws_subnet.private[count.index].id
  route_table_id = aws_route_table.private.id
}

# ---- Security groups ----

# App instance: 80/443 inbound plus two narrow ports for the self-hosted LiveKit media
# server (2026-09-14 real voice adapters) — no port 22 anywhere (research.md Decision 9 —
# SSM Session Manager instead of SSH). All outbound allowed (Bedrock, SSM, package updates,
# Let's Encrypt).
resource "aws_security_group" "app_instance" {
  name = "landfall-${var.environment}-app-instance"
  # NOT changed to mention LiveKit below: `description` is immutable on
  # aws_security_group — editing it forces a full replace, which cascades into
  # every OTHER security group whose ingress references this one by id (cache,
  # database, keycloak, observability) plus the instance's own attachment.
  # Caught in the targeted plan for this change (2026-09-14) before applying;
  # the two new ingress rules below need no such replacement on their own.
  description = "Landfall app instance - public HTTP/HTTPS only, no SSH"
  vpc_id      = aws_vpc.main.id

  ingress {
    description = "HTTP (redirects to HTTPS at Caddy)"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    description = "HTTPS"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  # LiveKit's signaling websocket itself rides the existing HTTPS site (Caddy proxies
  # /rtc/* to the livekit container over the compose network) — these two are only for
  # the actual media path, which Caddy cannot proxy: a browser's ICE candidates must
  # reach the instance directly. One TCP port (ICE-over-TCP fallback) and one UDP port
  # (the muxed RTP port every participant shares — `UDP_PORT` in the compose template),
  # matching the pair verified locally (specs/20260914-real-voice-adapters/plan.md).
  ingress {
    description = "LiveKit RTC over TCP (ICE fallback)"
    from_port   = 7881
    to_port     = 7881
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    description = "LiveKit RTC media (muxed UDP)"
    from_port   = 7882
    to_port     = 7882
    protocol    = "udp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    description = "All outbound (Bedrock, SSM, ACME/TLS certs, package updates, Stripe/SMTP APIs)"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name        = "landfall-${var.environment}-app-instance-sg"
    environment = var.environment
    project     = "landfall"
  }
}

# Database: inbound only from the app instance's security group, on the Postgres port. No
# outbound rule at all — RDS never initiates outbound connections in normal operation, and
# security groups are stateful so return traffic on established connections is allowed regardless.
resource "aws_security_group" "database" {
  name        = "landfall-${var.environment}-database"
  description = "Landfall RDS - reachable only from the app instance"
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "Postgres from the app instance only"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.app_instance.id]
  }

  # Feature 044 on a managed-RDS environment: Keycloak's database lives HERE,
  # not in a container on the app instance (which no longer runs one after the
  # 2026-08-21 cutover — `app_instance` has a precondition refusing
  # `expose_postgres_port` when `containerized_db = false`, and this rule is
  # the path that precondition's error message points at). Inline `dynamic`
  # rather than a standalone rule resource because this SG already declares
  # its rules inline, and mixing the two styles makes the provider fight over
  # rule ownership on every apply.
  dynamic "ingress" {
    for_each = var.enable_keycloak_instance && var.keycloak_uses_managed_db ? [1] : []
    content {
      description     = "Postgres from the Keycloak instance (feature 044 on managed RDS)"
      from_port       = 5432
      to_port         = 5432
      protocol        = "tcp"
      security_groups = [aws_security_group.keycloak[0].id]
    }
  }

  tags = {
    Name        = "landfall-${var.environment}-database-sg"
    environment = var.environment
    project     = "landfall"
  }
}

# Cache: inbound only from the app instance's security group, on the Redis/Valkey port. No
# outbound rule at all, same reasoning as `aws_security_group.database` above — ElastiCache never
# initiates outbound connections in normal operation, and security groups are stateful.
#
# Unconditional (not gated behind a variable), matching `aws_security_group.database`: this is a
# free-to-create SG that only matters once something references it — `modules/cache`'s own
# `use_managed_cache` flag is what actually decides whether an ElastiCache cluster exists.
resource "aws_security_group" "cache" {
  name        = "landfall-${var.environment}-cache"
  description = "Landfall ElastiCache - reachable only from the app instance"
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "Redis/Valkey from the app instance only"
    from_port       = 6379
    to_port         = 6379
    protocol        = "tcp"
    security_groups = [aws_security_group.app_instance.id]
  }

  tags = {
    Name        = "landfall-${var.environment}-cache-sg"
    environment = var.environment
    project     = "landfall"
  }
}

# ---- Feature 044: the dedicated Keycloak instance's security groups ----
#
# Emitted only when var.enable_keycloak_instance is true (default false), so an
# environment without a standalone Keycloak has no diff at all. See that
# variable's own documentation for why BOTH groups live in this module.
#
# The pairing is deliberately narrow and symmetric:
#
#   keycloak            ingress 8080  <- app_instance SG   (Caddy reverse-proxies here)
#   keycloak_db_access  ingress 5432  <- keycloak SG       (attached to the APP instance)
#
# Keycloak is NEVER reachable from the internet. It has a public IP for EGRESS
# only (there is no NAT Gateway in this VPC — research.md Decision 2 — so an
# instance in a private subnet could not pull its container image or patch
# itself). Every inbound rule below is security-group-referenced; not one uses a
# CIDR. Constitution Principle II, least privilege.

resource "aws_security_group" "keycloak" {
  count       = var.enable_keycloak_instance ? 1 : 0
  name        = "landfall-${var.environment}-keycloak"
  description = "Landfall Keycloak - reachable only from the app instance, never the internet"
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "Keycloak HTTP from the app instance Caddy only"
    from_port       = 8080
    to_port         = 8080
    protocol        = "tcp"
    security_groups = [aws_security_group.app_instance.id]
  }

  # No port 22 anywhere — SSM Session Manager is the only administrative path
  # (research.md Decision 9), exactly as for the app instance.
  egress {
    description = "All outbound (container image pull, SSM, dnf updates, Postgres over the VPC)"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name        = "landfall-${var.environment}-keycloak-sg"
    environment = var.environment
    project     = "landfall"
  }
}

# Attached to the APP instance as a second group (see enable_keycloak_instance's
# note on inline-vs-standalone rules). Its only purpose is to let the Keycloak
# instance reach the containerized Postgres that runs on the app instance —
# reusing that database rather than running a second Postgres is the single
# biggest memory saving available on a 1 GB box.
#
# Inert on a managed-RDS environment (`keycloak_uses_managed_db = true`): there
# is no Postgres on the app instance to reach, and Keycloak's 5432 path is the
# database SG's own dynamic ingress above instead.
resource "aws_security_group" "keycloak_db_access" {
  count       = var.enable_keycloak_instance && !var.keycloak_uses_managed_db ? 1 : 0
  name        = "landfall-${var.environment}-keycloak-db-access"
  description = "Postgres on the app instance, reachable from the Keycloak instance only"
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "Postgres from the Keycloak instance only"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.keycloak[0].id]
  }

  tags = {
    Name        = "landfall-${var.environment}-keycloak-db-access-sg"
    environment = var.environment
    project     = "landfall"
  }
}


# ---- 20260825-service-extraction-roadmap US7: the observability instance's pairing ----
# Mirrors the keycloak pairing above, decision for decision — narrow, symmetric,
# security-group-referenced, never a CIDR:
#
#   observability             ingress 4318 (OTLP push) + 3100 (promtail push / Loki query)
#                             + 9090 (Prometheus query) + 3000 (Grafana API)  <- app_instance SG
#   observability_scrape      ingress 9464-9467 (direct Prometheus exporters)  <- observability SG
#                             (attached to the APP instance)
#
# Gated by enable_observability_instance (default false) so environments without
# the dedicated instance have no diff at all. The observability instance is NEVER
# internet-reachable; its public IP is egress-only (image pulls, SSM), same as
# Keycloak's. Grafana access is an SSM port-forward, exactly the posture the
# stack had when it lived inside the app instance's compose network.

resource "aws_security_group" "observability" {
  count       = var.enable_observability_instance ? 1 : 0
  name        = "landfall-${var.environment}-observability"
  description = "Landfall observability stack - reachable only from the app instance, never the internet"
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "OTLP/HTTP push from the app instance services only"
    from_port       = 4318
    to_port         = 4318
    protocol        = "tcp"
    security_groups = [aws_security_group.app_instance.id]
  }

  ingress {
    description     = "Loki push from promtail on the app instance only"
    from_port       = 3100
    to_port         = 3100
    protocol        = "tcp"
    security_groups = [aws_security_group.app_instance.id]
  }

  # core-api's own Prometheus/Grafana integration connections (plain http to this
  # private address, via the per-connection allowPlainHttpPrivate opt-in) read
  # from the app instance over the VPC. Same shape as the 3100 rule above.
  ingress {
    description     = "Prometheus query API from the app instance only"
    from_port       = 9090
    to_port         = 9090
    protocol        = "tcp"
    security_groups = [aws_security_group.app_instance.id]
  }

  ingress {
    description     = "Grafana API from the app instance only"
    from_port       = 3000
    to_port         = 3000
    protocol        = "tcp"
    security_groups = [aws_security_group.app_instance.id]
  }

  # The demo lab's collector pushes its telemetry here over the VPC peering
  # (20261010-lab-observability): Loki's OTLP endpoint and Prometheus' remote-write receiver, from
  # the lab's subnet and nothing else. Not the OTLP port, not Grafana: the lab does not read back.
  dynamic "ingress" {
    for_each = var.lab_peering_connection_id != "" ? [3100, 9090] : []
    content {
      description = "Demo lab telemetry push (${ingress.value}) from the lab's subnet over the peering"
      from_port   = ingress.value
      to_port     = ingress.value
      protocol    = "tcp"
      cidr_blocks = [var.lab_subnet_cidr]
    }
  }

  egress {
    description = "All outbound (image pulls, SSM, scrapes back to the app instance)"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name        = "landfall-${var.environment}-observability-sg"
    environment = var.environment
    project     = "landfall"
  }
}

# Attached to the APP instance as an additional group: lets Prometheus on the
# observability instance scrape the published direct-exporter ports (core-api
# :9464, the three extracted-service entrypoints :9465-:9467) and nothing else.
resource "aws_security_group" "observability_scrape" {
  count       = var.enable_observability_instance ? 1 : 0
  name        = "landfall-${var.environment}-observability-scrape"
  description = "Prometheus exporters on the app instance, reachable from the observability instance only"
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "Direct Prometheus exporters from the observability instance only"
    from_port       = 9464
    to_port         = 9467
    protocol        = "tcp"
    security_groups = [aws_security_group.observability[0].id]
  }

  tags = {
    Name        = "landfall-${var.environment}-observability-scrape-sg"
    environment = var.environment
    project     = "landfall"
  }
}
