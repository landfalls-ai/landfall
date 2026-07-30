# App instance module — research.md Decisions 0, 1, 2, 3, 9, 10, 12, 13.
# One EC2 instance running the full container set via docker-compose, fronted by a custom Caddy
# image (TLS + rate limiting), no SSH, encrypted root volume, Bedrock-ready IAM.

data "aws_ami" "amazon_linux" {
  most_recent = true
  owners      = ["amazon"]

  filter {
    name   = "name"
    values = ["al2023-ami-*-arm64"] # Graviton/ARM, matching t4g.* — research.md Decision 1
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
  deploy_sandbox = var.sandbox_domain != ""

  docker_compose_rendered = templatefile("${path.module}/templates/docker-compose.yml.tftpl", {
    deploy_keycloak      = var.deploy_keycloak
    containerized_db     = var.containerized_db
    core_api_image       = "${aws_ecr_repository.app["core-api"].repository_url}:latest"
    gateway_image        = "${aws_ecr_repository.app["gateway"].repository_url}:latest"
    billing_image        = "${aws_ecr_repository.app["billing"].repository_url}:latest"
    sandbox_worker_image = "${aws_ecr_repository.app["sandbox-worker"].repository_url}:latest"
    keycloak_image       = var.deploy_keycloak ? "${aws_ecr_repository.keycloak[0].repository_url}:latest" : ""
    caddy_image          = "${aws_ecr_repository.caddy.repository_url}:latest"
    deploy_sandbox       = local.deploy_sandbox
  })

  caddyfile_rendered = templatefile("${path.module}/templates/Caddyfile.tftpl", {
    api_domain      = var.api_domain
    deploy_keycloak = var.deploy_keycloak
    keycloak_domain = var.keycloak_hostname
    deploy_sandbox  = local.deploy_sandbox
    sandbox_domain  = var.sandbox_domain
  })

  user_data_rendered = templatefile("${path.module}/templates/user_data.sh.tftpl", {
    environment            = var.environment
    aws_region             = var.aws_region
    deploy_keycloak        = var.deploy_keycloak
    keycloak_hostname      = var.keycloak_hostname
    ecr_registry           = split("/", aws_ecr_repository.caddy.repository_url)[0]
    docker_compose_content = local.docker_compose_rendered
    caddyfile_content      = local.caddyfile_rendered
  })
}

resource "aws_instance" "app" {
  ami                    = data.aws_ami.amazon_linux.id
  instance_type          = var.instance_type
  subnet_id              = var.subnet_id
  vpc_security_group_ids = [var.security_group_id]
  iam_instance_profile   = aws_iam_instance_profile.instance.name

  # No SSH key pair — administrative access is SSM Session Manager only (research.md Decision 9).
  key_name = null

  root_block_device {
    volume_type = "gp3"
    # The al2023 arm64 AMI's root snapshot requires >= 30GB (AWS raised this at some
    # point after this was originally sized at 20GB) — a smaller volume than the
    # snapshot it's restored from is rejected outright at launch.
    volume_size = 30
    encrypted   = true # research.md Decision 10 — default AWS-managed KMS key, no extra cost
  }

  metadata_options {
    http_tokens   = "required" # IMDSv2 only
    http_endpoint = "enabled"
  }

  user_data                   = local.user_data_rendered
  user_data_replace_on_change = true

  depends_on = [
    null_resource.build_push_app,
    null_resource.build_push_caddy,
  ]

  tags = {
    Name        = "landfall-${var.environment}-app"
    environment = var.environment
    project     = "landfall"
  }
}

# Elastic IP — keeps the instance's public IP stable across stop/start (e.g. the Budget Action
# circuit breaker, research.md Decision 8, stops the instance at 100% spend; without an EIP the
# instance would get a new public IP on the next start, silently breaking DNS).
resource "aws_eip" "app" {
  instance = aws_instance.app.id
  domain   = "vpc"

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}
