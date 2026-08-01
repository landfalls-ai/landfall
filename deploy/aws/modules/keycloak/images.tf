# ECR repository + build/push for the pre-built Keycloak image, following
# modules/app_instance/images.tf's pattern exactly.
#
# ── `--platform linux/amd64` is NOT optional ───────────────────────────────────
# This is the one place in deploy/aws where the target is x86_64 rather than Graviton (see
# variables.tf's instance_type: the standard 12-month free tier covers t2/t3.micro, which are
# x86). The operator's machine is an ARM Mac, so a plain `docker build` would produce an arm64
# image. NOTE: it must be `docker buildx build --load`, not `docker build --platform`: the legacy
# builder cannot resolve a cross-platform MULTI-STAGE build and fails at `COPY --from=builder`
# with "does not provide the specified platform". The Dockerfile also pins --platform on both
# FROM lines; both halves are required.
# image that the instance cannot run — and the failure surfaces as an `exec format error` inside
# a container that Terraform has already reported as successfully deployed. Pinning the platform
# here makes that impossible.
#
# ── The build is where `kc.sh build` runs ──────────────────────────────────────
# deploy/docker/keycloak-standalone.Dockerfile runs Keycloak's augmentation step at IMAGE BUILD
# time, so the instance runs `start --optimized` and never performs it. That is the largest
# single memory saving in this module (see main.tf's memory budget) and the reason the image is
# custom rather than `quay.io/keycloak/keycloak` straight off the shelf.

resource "aws_ecr_repository" "keycloak" {
  name                 = "landfall-${var.environment}-keycloak-standalone"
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
  triggers = {
    dockerfile_hash = filesha256("${var.repo_root}/deploy/docker/keycloak-standalone.Dockerfile")
    realm_hash      = filesha256("${var.repo_root}/deploy/docker/keycloak/landfall-realm.json")
    repository_url  = aws_ecr_repository.keycloak.repository_url
  }

  provisioner "local-exec" {
    working_dir = var.repo_root
    command     = <<-EOT
      set -euo pipefail
      aws ecr get-login-password --region ${var.aws_region} \
        | docker login --username AWS --password-stdin ${aws_ecr_repository.keycloak.repository_url}
      docker buildx build --platform linux/amd64 --load \
        -f deploy/docker/keycloak-standalone.Dockerfile \
        -t ${aws_ecr_repository.keycloak.repository_url}:latest .
      docker push ${aws_ecr_repository.keycloak.repository_url}:latest
    EOT
  }
}
