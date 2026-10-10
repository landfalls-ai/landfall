# The demo lab (specs/20261003-040000-demo-lab, plan "Build v1"): one EC2 instance in its own VPC that
# runs MiniStack, through which the lab gets a real MySQL 8.4 (RDS API) and a real k3s cluster (EKS API),
# the demo shop, and the Landfall Kubernetes and MySQL agents. Never in the production VPC; the instance
# role reads only its own SSM parameters; the instance is stopped between demos.
#
# ONE deliberate exception (20261010-lab-observability): a VPC peering to the production VPC, routed to
# the observability instance's single address and nothing else, so the lab's CloudWatch and CloudTrail
# telemetry can reach Loki and Prometheus there and Beacon can read them from inside that VPC. The
# production side admits only the lab's subnet on the two push ports (modules/network).

data "aws_region" "current" {}
data "aws_caller_identity" "current" {}

resource "aws_vpc" "lab" {
  cidr_block           = "10.77.0.0/16"
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = var.name }
}

resource "aws_internet_gateway" "lab" {
  vpc_id = aws_vpc.lab.id
  tags   = { Name = var.name }
}

resource "aws_subnet" "public" {
  vpc_id                  = aws_vpc.lab.id
  cidr_block              = "10.77.1.0/24"
  availability_zone       = "${data.aws_region.current.region}a"
  map_public_ip_on_launch = false
  tags                    = { Name = "${var.name}-public" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.lab.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.lab.id
  }
  # One address in the production VPC and no more: the observability instance.
  dynamic "route" {
    for_each = var.observability_vpc_id != "" ? [1] : []
    content {
      cidr_block                = "${var.observability_private_ip}/32"
      vpc_peering_connection_id = aws_vpc_peering_connection.observability[0].id
    }
  }
  tags = { Name = "${var.name}-public" }
}

resource "aws_vpc_peering_connection" "observability" {
  count       = var.observability_vpc_id != "" ? 1 : 0
  vpc_id      = aws_vpc.lab.id
  peer_vpc_id = var.observability_vpc_id
  # Same account and region: accepted by this very apply, nothing for anyone to click.
  auto_accept = true
  tags        = { Name = var.peering_name }
}

resource "aws_ssm_parameter" "observability_ip" {
  count = var.observability_private_ip != "" ? 1 : 0
  name  = "/landfall-lab/observability/private-ip"
  type  = "String"
  value = var.observability_private_ip
}

resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

resource "aws_security_group" "lab" {
  name        = var.name
  description = "Demo lab: the Kubernetes API and MySQL, both TLS; no SSH (SSM only)"
  vpc_id      = aws_vpc.lab.id

  ingress {
    description = "Kubernetes API (k3s), token authentication"
    from_port   = 6443
    to_port     = 6443
    protocol    = "tcp"
    cidr_blocks = var.public_cidrs
  }

  ingress {
    description = "MySQL, TLS required, per-person read-only users"
    from_port   = 3306
    to_port     = 3306
    protocol    = "tcp"
    cidr_blocks = var.public_cidrs
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_iam_role" "instance" {
  name = "${var.name}-instance"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "ec2.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy_attachment" "ssm" {
  role       = aws_iam_role.instance.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

# Its own parameters only: the agent tokens `lab.sh` mints in Landfall, and guest invitations. Nothing of production's.
resource "aws_iam_role_policy" "params" {
  name = "lab-parameters"
  role = aws_iam_role.instance.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["ssm:GetParameter", "ssm:GetParameters", "ssm:GetParametersByPath"]
        Resource = "arn:aws:ssm:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:parameter/landfall-lab/*"
      },
      {
        # `box.sh invite` hands a guest's kubeconfig and MySQL login to lab.sh this way, not in command output.
        Effect   = "Allow"
        Action   = ["ssm:PutParameter", "ssm:DeleteParameter"]
        Resource = "arn:aws:ssm:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:parameter/landfall-lab/invites/*"
      },
      {
        Effect    = "Allow"
        Action    = "kms:Decrypt"
        Resource  = "*"
        Condition = { StringEquals = { "kms:ViaService" = "ssm.${data.aws_region.current.region}.amazonaws.com" } }
      },
    ]
  })
}

resource "aws_iam_instance_profile" "instance" {
  name = "${var.name}-instance"
  role = aws_iam_role.instance.name
}

resource "aws_instance" "lab" {
  ami                    = var.ami_id
  instance_type          = var.instance_type
  subnet_id              = aws_subnet.public.id
  vpc_security_group_ids = [aws_security_group.lab.id]
  iam_instance_profile   = aws_iam_instance_profile.instance.name

  # No secret here: tools only. Everything else arrives through SSM Run Command from demos/lab/lab.sh.
  user_data = file("${path.module}/user_data.sh")

  root_block_device {
    volume_type = "gp3"
    volume_size = 40
    encrypted   = true
  }

  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }

  tags = {
    Name                = var.name
    "landfall:demo-lab" = "true"
  }

  lifecycle {
    ignore_changes = [tags["landfall:keep-until"], user_data]
  }
}

# A fixed address: the kubeconfig and MySQL host handed to participants survive a stop and start.
resource "aws_eip" "lab" {
  domain   = "vpc"
  instance = aws_instance.lab.id
  tags     = { Name = var.name }
}

resource "aws_route53_record" "lab" {
  for_each = toset(["lab", "k8s.lab", "mysql.lab"])
  zone_id  = var.zone_id
  name     = "${each.key}.${var.domain_name}"
  type     = "A"
  ttl      = 300
  records  = [aws_eip.lab.public_ip]
}
