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

# App instance: only 80/443 inbound, no port 22 anywhere (research.md Decision 9 — SSM Session
# Manager instead of SSH). All outbound allowed (Bedrock, SSM, package updates, Let's Encrypt).
resource "aws_security_group" "app_instance" {
  name        = "landfall-${var.environment}-app-instance"
  description = "Landfall app instance — public HTTP/HTTPS only, no SSH"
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
  description = "Landfall RDS — reachable only from the app instance"
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "Postgres from the app instance only"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.app_instance.id]
  }

  tags = {
    Name        = "landfall-${var.environment}-database-sg"
    environment = var.environment
    project     = "landfall"
  }
}
