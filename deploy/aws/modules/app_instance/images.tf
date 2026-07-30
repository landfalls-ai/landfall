# ECR repositories + build/push for every image this instance runs. Building the app's own images
# from Terraform (rather than a separate manual/CI step) keeps SC-004 true — either environment
# stands up via Terraform alone, zero manual console/CLI steps beyond what's documented as such.
#
# Each null_resource's trigger is a hash of its Dockerfile (+ build context marker), so `docker
# build` only re-runs when that Dockerfile actually changes, not on every `terraform apply`.

locals {
  # name -> Dockerfile path (relative to repo root) for the 4 existing app services + Keycloak.
  # All of these Dockerfiles already exist (deploy/docker/*.Dockerfile) — built for the Fly.io
  # path, reused here unmodified.
  app_images = {
    core-api       = "deploy/docker/core-api.Dockerfile"
    gateway        = "deploy/docker/gateway.Dockerfile"
    billing        = "deploy/docker/billing.Dockerfile"
    sandbox-worker = "deploy/docker/sandbox-worker.Dockerfile"
  }
}

resource "aws_ecr_repository" "app" {
  for_each             = local.app_images
  name                 = "landfall-${var.environment}-${each.key}"
  image_tag_mutability = "MUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

resource "null_resource" "build_push_app" {
  for_each = local.app_images

  triggers = {
    dockerfile_hash = filesha256("${var.repo_root}/${each.value}")
    repository_url  = aws_ecr_repository.app[each.key].repository_url
  }

  provisioner "local-exec" {
    working_dir = var.repo_root
    command     = <<-EOT
      aws ecr get-login-password --region ${var.aws_region} \
        | docker login --username AWS --password-stdin ${aws_ecr_repository.app[each.key].repository_url}
      docker build -f ${each.value} -t ${aws_ecr_repository.app[each.key].repository_url}:latest .
      docker push ${aws_ecr_repository.app[each.key].repository_url}:latest
    EOT
  }
}

resource "aws_ecr_repository" "keycloak" {
  count                = var.deploy_keycloak ? 1 : 0
  name                 = "landfall-${var.environment}-keycloak"
  image_tag_mutability = "MUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

resource "null_resource" "build_push_keycloak" {
  count = var.deploy_keycloak ? 1 : 0

  triggers = {
    dockerfile_hash = filesha256("${var.repo_root}/deploy/docker/keycloak.Dockerfile")
    repository_url  = aws_ecr_repository.keycloak[0].repository_url
  }

  provisioner "local-exec" {
    working_dir = var.repo_root
    command     = <<-EOT
      aws ecr get-login-password --region ${var.aws_region} \
        | docker login --username AWS --password-stdin ${aws_ecr_repository.keycloak[0].repository_url}
      docker build -f deploy/docker/keycloak.Dockerfile -t ${aws_ecr_repository.keycloak[0].repository_url}:latest .
      docker push ${aws_ecr_repository.keycloak[0].repository_url}:latest
    EOT
  }
}

resource "aws_ecr_repository" "caddy" {
  name                 = "landfall-${var.environment}-caddy"
  image_tag_mutability = "MUTABLE"

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

resource "null_resource" "build_push_caddy" {
  triggers = {
    dockerfile_hash = filesha256("${path.module}/caddy/Dockerfile")
    repository_url  = aws_ecr_repository.caddy.repository_url
  }

  provisioner "local-exec" {
    working_dir = path.module
    command     = <<-EOT
      aws ecr get-login-password --region ${var.aws_region} \
        | docker login --username AWS --password-stdin ${aws_ecr_repository.caddy.repository_url}
      docker build -t ${aws_ecr_repository.caddy.repository_url}:latest caddy/
      docker push ${aws_ecr_repository.caddy.repository_url}:latest
    EOT
  }
}
