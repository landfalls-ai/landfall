# ECR repositories + build/push for every image this instance runs. Building the app's own images
# from Terraform (rather than a separate manual/CI step) keeps SC-004 true — either environment
# stands up via Terraform alone, zero manual console/CLI steps beyond what's documented as such.
#
# Each null_resource triggers on its Dockerfile's hash AND on the revision of the application
# source, so `docker build` re-runs when either changes — but not on every `terraform apply`.
#
# The source trigger is NOT optional decoration. Keying the rebuild on the Dockerfile alone meant
# `terraform apply` silently never deployed application code: on 2026-07-31 the running dev image
# was 7 hours older than three merged features (034, 038, 040) plus an observability fix, because
# no Dockerfile had changed since. Terraform reported "no changes" and everyone reasonably read
# that as "dev is up to date". It was not. An apply that cannot deploy the app is a trap, not an
# optimisation.
#
# `app_source_revision` is the SHA of the last commit touching `apps/` or `libs/` — precise enough
# that a docs-only commit does not rebuild four images, and cheap enough to evaluate on every plan
# (one `git log`, versus hashing thousands of files).
#
# KNOWN LIMIT, stated so nobody is surprised: this tracks COMMITTED source only. Uncommitted local
# edits will not trigger a rebuild — commit first, then apply. That is the right default for a
# Terraform-driven deploy (the artifact should correspond to a revision you can point at), but it
# does mean "I changed a file and applied" is still not enough on its own.

# The revision of the application source that goes INTO the images. Falls back to the literal
# "unknown" when git is unavailable or this is not a checkout — in that case the value is constant,
# so behaviour degrades to the old Dockerfile-only trigger rather than failing the plan.
data "external" "app_source_revision" {
  program = ["sh", "-c", <<-EOT
    rev=$(git -C '${var.repo_root}' log -1 --format=%H -- apps libs 2>/dev/null || true)
    printf '{"sha":"%s"}' "$${rev:-unknown}"
  EOT
  ]
}

locals {
  app_source_revision = data.external.app_source_revision.result.sha

  # name -> Dockerfile path (relative to repo root) for the app services + Keycloak.
  # These Dockerfiles already exist (deploy/docker/*.Dockerfile) — built for the Fly.io
  # path, reused here unmodified.
  #
  # `gateway` and `billing` were removed in the NestJS review cleanup: both were empty
  # scaffolds. billing was a literal `@Module({})`, and the real billing implementation
  # lives in core-api's BillingModule; gateway served only a demo /whoami route while the
  # Socket.IO namespace it was assumed to host has always run inside core-api.
  #
  # ⚠️ Their ECR repositories (landfall-<env>-gateway / landfall-<env>-billing) are NOT
  # destroyed by removing them here — Terraform will plan to destroy them on the next
  # apply, which is intended. If an apply fails because a repository is not empty, delete
  # the images first: `aws ecr batch-delete-image` or `aws ecr delete-repository --force`.
  app_images = {
    core-api       = "deploy/docker/core-api.Dockerfile"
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
    # Without this, application code changes never reach the instance — see the header comment.
    app_source_revision = local.app_source_revision
  }

  # Delegates to a real, argument-taking script (deploy/aws/scripts/build-push-image.sh) rather
  # than an inline heredoc — the SAME script the GitHub Actions deploy workflow calls, so there is
  # exactly one place this logic is written down. Values pass through ordinary HCL string
  # interpolation (not a shell heredoc), so nothing here needs the "escape every `$`" discipline
  # the old inline version required.
  provisioner "local-exec" {
    command = "\"${var.repo_root}/deploy/aws/scripts/build-push-image.sh\" \"${each.key}\" \"${each.value}\" \"${aws_ecr_repository.app[each.key].repository_url}\" \"${var.aws_region}\" \"${var.repo_root}\""
  }
}

# Expire old images so CI's added `:<git-sha>` tag (build-push-image.sh's optional 6th arg,
# passed only by the GitHub Actions workflow, not Terraform's own call above) doesn't accumulate
# ECR storage cost indefinitely — this account already runs under a $200 combined budget guardrail
# (envs/shared's budget module).
resource "aws_ecr_lifecycle_policy" "app" {
  for_each   = local.app_images
  repository = aws_ecr_repository.app[each.key].name

  policy = jsonencode({
    rules = [
      {
        rulePriority = 1
        description  = "Expire untagged images after 3 days"
        selection = {
          tagStatus   = "untagged"
          countType   = "sinceImagePushed"
          countUnit   = "days"
          countNumber = 3
        }
        action = { type = "expire" }
      },
      {
        rulePriority = 2
        description  = "Keep only the most recent 15 tagged images"
        selection = {
          tagStatus      = "tagged"
          tagPatternList = ["*"]
          countType      = "imageCountMoreThan"
          countNumber    = 15
        }
        action = { type = "expire" }
      },
    ]
  })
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

  # Feature 044 repointed this at keycloak-standalone.Dockerfile (from keycloak.Dockerfile). The
  # Fly-targeted one wraps Keycloak in an entrypoint that derives KC_DB_URL/USERNAME/PASSWORD
  # from the `postgres://` URI `fly postgres attach` provides — a variable nothing sets here, so
  # this environment's Keycloak was starting with no database credentials at all. The standalone
  # image takes those three directly, which is what docker-compose.yml.tftpl passes it, and it
  # bakes in KC_HTTP_RELATIVE_PATH=/auth so the /auth/* route Caddy has always declared actually
  # resolves. No `--platform` here (unlike modules/keycloak): this instance is Graviton and a
  # native build on the operator's ARM Mac is already the right architecture.
  triggers = {
    dockerfile_hash = filesha256("${var.repo_root}/deploy/docker/keycloak-standalone.Dockerfile")
    realm_hash      = filesha256("${var.repo_root}/deploy/docker/keycloak/landfall-realm.json")
    repository_url  = aws_ecr_repository.keycloak[0].repository_url
  }

  provisioner "local-exec" {
    working_dir = var.repo_root
    command     = <<-EOT
      aws ecr get-login-password --region ${var.aws_region} \
        | docker login --username AWS --password-stdin ${aws_ecr_repository.keycloak[0].repository_url}
      docker build -f deploy/docker/keycloak-standalone.Dockerfile -t ${aws_ecr_repository.keycloak[0].repository_url}:latest .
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
