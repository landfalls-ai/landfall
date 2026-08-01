# App instance module — research.md Decisions 0, 1, 2, 3, 9, 10, 12, 13.
# One EC2 instance running the full container set via docker-compose, fronted by a custom Caddy
# image (TLS + rate limiting), no SSH, encrypted root volume, Bedrock-ready IAM.

data "aws_subnet" "app" {
  id = var.subnet_id
}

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

  # Shipped to the instance base64-encoded and run on every redeploy, so that SSM parameter
  # changes actually reach the containers without replacing the instance (which would destroy
  # this environment's Postgres — it lives in a docker named volume on the root disk). The
  # encoding is not decoration: this script would otherwise have to survive the unquoted
  # heredoc below, where every `$` and `"` is a chance to run something on the operator's
  # machine instead of the instance. See templates/render-env.sh.tftpl.
  render_env_script = templatefile("${path.module}/templates/render-env.sh.tftpl", {
    environment       = var.environment
    aws_region        = var.aws_region
    deploy_keycloak   = var.deploy_keycloak
    keycloak_hostname = var.keycloak_hostname
  })
  render_env_b64 = base64encode(local.render_env_script)

  # The rendered body goes into ONE SSM parameter with a hard 8192-char ceiling (Advanced tier —
  # there is no larger tier). Comments in the .tftpl render into that value, and with feature 039's
  # per-service `logging:` blocks the fully-commented file came to 10162 chars, which fails the
  # apply outright. Stripping whole-line comments at render time keeps the template well documented
  # for whoever edits it while shipping only the YAML that Docker actually needs — worth ~2KB, i.e.
  # the difference between "fits" and "does not". Only lines whose first non-space character is `#`
  # are removed, so a `#` inside any value is untouched.
  docker_compose_rendered = replace(local.docker_compose_full, "/(?m)^[ \\t]*#.*\\n/", "")

  docker_compose_full = templatefile("${path.module}/templates/docker-compose.yml.tftpl", {
    deploy_keycloak      = var.deploy_keycloak
    expose_postgres_port = var.expose_postgres_port # feature 044
    containerized_db     = var.containerized_db
    core_api_image       = "${aws_ecr_repository.app["core-api"].repository_url}:latest"
    gateway_image        = "${aws_ecr_repository.app["gateway"].repository_url}:latest"
    billing_image        = "${aws_ecr_repository.app["billing"].repository_url}:latest"
    sandbox_worker_image = "${aws_ecr_repository.app["sandbox-worker"].repository_url}:latest"
    keycloak_image       = var.deploy_keycloak ? "${aws_ecr_repository.keycloak[0].repository_url}:latest" : ""
    caddy_image          = "${aws_ecr_repository.caddy.repository_url}:latest"
    deploy_sandbox       = local.deploy_sandbox
    log_group_prefix     = var.log_group_prefix # feature 039
    aws_region           = var.aws_region       # feature 039
  })

  # Feature 044 — ONE `/auth/*` handler with ONE upstream. It renders when Keycloak runs as a
  # container here (`deploy_keycloak`, prod) OR on its own instance (`keycloak_upstream`, dev);
  # `keycloak_upstream` wins if both are somehow set, and validate_keycloak_upstream below makes
  # that combination impossible in the first place.
  keycloak_upstream = var.keycloak_upstream != "" ? var.keycloak_upstream : "keycloak:8080"
  route_keycloak    = var.deploy_keycloak || var.keycloak_upstream != ""

  # Feature 044 applies docker_compose_rendered's comment-stripping to the Caddyfile too, and for
  # the same reason: this value goes into its own SSM parameter with the same hard 8192-char
  # ceiling, and the template was already at 6.3 KB before the /auth/* handler was documented.
  # Caddy uses `#` for whole-line comments exactly as YAML does, so the identical regex applies —
  # and only to lines whose first non-space character is `#`, so a `#` inside a value (a URL
  # fragment, a placeholder) is untouched.
  caddyfile_rendered = replace(local.caddyfile_full, "/(?m)^[ \\t]*#.*\\n/", "")

  caddyfile_full = templatefile("${path.module}/templates/Caddyfile.tftpl", {
    api_domain        = var.api_domain
    route_keycloak    = local.route_keycloak
    keycloak_upstream = local.keycloak_upstream
    keycloak_domain   = var.keycloak_hostname
    deploy_sandbox    = local.deploy_sandbox
    sandbox_domain    = var.sandbox_domain
    acme_email        = var.acme_email
  })

  # user_data no longer embeds the compose/Caddyfile bodies (it fetches them from SSM at boot,
  # below) — so changing a container's config no longer changes user_data's hash and no longer
  # forces user_data_replace_on_change to replace the whole instance. Only a change that
  # genuinely needs a fresh instance (AMI, instance_type, ...) still does.
  user_data_rendered = templatefile("${path.module}/templates/user_data.sh.tftpl", {
    environment       = var.environment
    aws_region        = var.aws_region
    deploy_keycloak   = var.deploy_keycloak
    keycloak_hostname = var.keycloak_hostname
    ecr_registry      = split("/", aws_ecr_repository.caddy.repository_url)[0]
  })
}

# Two Keycloaks would mean two issuers and two `/auth/*` upstreams — a split-brain identity
# provider, which is worth failing the plan over rather than discovering at runtime.
resource "terraform_data" "validate_keycloak_upstream" {
  lifecycle {
    precondition {
      condition     = !(var.deploy_keycloak && var.keycloak_upstream != "")
      error_message = "deploy_keycloak (Keycloak as a container here) and keycloak_upstream (Keycloak on its own instance) are mutually exclusive — set exactly one."
    }
    precondition {
      condition     = !(var.expose_postgres_port && !var.containerized_db)
      error_message = "expose_postgres_port only applies when containerized_db = true; an environment on RDS should point Keycloak at RDS directly."
    }
  }
}

# The rendered docker-compose.yml/Caddyfile live in SSM Parameter Store (not baked into
# user_data) so a container-set change updates these in place and is rolled out to the ALREADY-
# RUNNING instance via null_resource.redeploy_compose below, instead of forcing a full EC2
# replacement every time. "Advanced" tier because the rendered docker-compose.yml can exceed the
# 4KB Standard-tier limit as more services are added.
#
# Deliberately NOT under /landfall/${environment}/* — user_data's own bootstrap does a RECURSIVE
# `get-parameters-by-path --path /landfall/${environment}` to build .env from every value there;
# putting these large, non-KEY=VALUE-shaped blobs in that same namespace corrupted .env parsing
# (`docker compose` choked on a bogus "_compose/caddyfile=<whole file>..." line). A sibling
# `/landfall-compose/${environment}/*` namespace keeps the two concerns apart.
resource "aws_ssm_parameter" "docker_compose" {
  name  = "/landfall-compose/${var.environment}/docker-compose-yml"
  type  = "String"
  tier  = "Advanced"
  value = local.docker_compose_rendered

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

resource "aws_ssm_parameter" "caddyfile" {
  name  = "/landfall-compose/${var.environment}/caddyfile"
  type  = "String"
  tier  = "Advanced"
  value = local.caddyfile_rendered

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

resource "aws_instance" "app" {
  ami           = data.aws_ami.amazon_linux.id
  instance_type = var.instance_type
  subnet_id     = var.subnet_id
  # Feature 044: `extra_security_group_ids` is empty by default, so this is byte-identical to the
  # single-group form it replaces. Attaching a group is an in-place update, not a replacement.
  vpc_security_group_ids = concat([var.security_group_id], var.extra_security_group_ids)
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

# Persistent store for Caddy's TLS certificate cache (caddy-data/caddy-config), independent of
# the instance's own lifecycle. Docker named volumes live on the instance's own ephemeral root
# disk — every instance replacement (AMI change, user_data change, ...) wiped them, forcing a
# fresh Let's Encrypt issuance for the SAME domains every time. That's exactly what tripped LE's
# production rate limit ("5 certificates per exact identifier set per 168h") after enough
# replacements in a short window, leaving Caddy stuck serving an untrusted staging-CA fallback
# cert for hours. A separate EBS volume, attached independently of which instance currently
# exists, means the cached cert survives every future replacement — issued once, reused forever
# (barring an actual expiry/renewal, which Caddy handles automatically well before that).
resource "aws_ebs_volume" "caddy_data" {
  availability_zone = data.aws_subnet.app.availability_zone
  size              = 2
  type              = "gp3"
  encrypted         = true

  tags = {
    Name        = "landfall-${var.environment}-caddy-data"
    environment = var.environment
    project     = "landfall"
  }

  # Never destroy this via `terraform apply` — it exists specifically so the cached cert
  # survives instance churn; destroying and recreating it defeats the entire point (and would
  # immediately re-trigger the rate-limit problem this resource exists to solve). If this
  # environment is ever genuinely torn down, remove this block first as a deliberate step.
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_volume_attachment" "caddy_data" {
  device_name  = "/dev/sdf"
  volume_id    = aws_ebs_volume.caddy_data.id
  instance_id  = aws_instance.app.id
  force_detach = true # lets a replacement instance re-attach cleanly without a manual detach step
}

# Rolls a container-set change out to the ALREADY-RUNNING instance via SSM Run Command — no
# instance replacement. Triggered only when the rendered compose/Caddyfile content actually
# changes. On first apply this races harmlessly with user_data's own first-boot `docker compose
# up -d` (both are idempotent). Waits for the instance to be SSM-registered before sending the
# command (a freshly-created instance's SSM agent takes a little time to check in).
resource "null_resource" "redeploy_compose" {
  triggers = {
    docker_compose_hash = sha256(local.docker_compose_rendered)
    caddyfile_hash      = sha256(local.caddyfile_rendered)
    # Second half of the deploy gap fixed in images.tf. Rebuilding an image is not deploying it:
    # the services pin `:latest`, and nothing on the box re-pulls until this provisioner re-runs
    # (it does `docker compose pull` + `up -d`). Without this trigger a new image would be pushed
    # to ECR and then simply sit there, with Terraform reporting success — the containers would
    # keep serving the old code until something unrelated happened to change the compose body.
    app_source_revision = local.app_source_revision
    # Third leg of the same deploy gap. .env is rendered from SSM by this provisioner, so a
    # change to the SECRET SET — a new parameter, a rotated value, a repointed DATABASE_URL —
    # must re-run it. Without this, `terraform apply` updates a parameter, reports success,
    # and the containers keep running on whatever .env was written at first boot.
    render_env_hash    = sha256(local.render_env_script)
    env_config_version = var.env_config_version
  }

  depends_on = [
    aws_ssm_parameter.docker_compose,
    aws_ssm_parameter.caddyfile,
    aws_instance.app,
  ]

  provisioner "local-exec" {
    command = <<-EOT
      set -euo pipefail
      INSTANCE_ID="${aws_instance.app.id}"
      REGION="${var.aws_region}"
      ENVIRONMENT="${var.environment}"
      ECR_REGISTRY="${split("/", aws_ecr_repository.caddy.repository_url)[0]}"

      echo "Waiting for $INSTANCE_ID to register with SSM..."
      for i in $(seq 1 30); do
        STATE=$(aws ssm describe-instance-information \
          --filters "Key=InstanceIds,Values=$INSTANCE_ID" \
          --query "InstanceInformationList[0].PingStatus" --output text \
          --region "$REGION" 2>/dev/null || echo "None")
        if [ "$STATE" = "Online" ]; then break; fi
        sleep 10
      done
      if [ "$STATE" != "Online" ]; then
        echo "Instance never came Online in SSM — skipping redeploy (it will still boot correctly via user_data)."
        exit 0
      fi

      PARAMS_FILE=$(mktemp)
      trap 'rm -f "$PARAMS_FILE"' EXIT
      # ⚠️ THIS HEREDOC IS UNQUOTED (<<JSON, not <<'JSON'), so the LOCAL shell expands it as
      # it is written. That is deliberate — $ENVIRONMENT, $REGION and $ECR_REGISTRY above are
      # meant to be baked in here. But it means anything intended to run ON THE INSTANCE must
      # escape its dollar signs: \$(command) and \$VAR, never $(command) or $VAR.
      #
      # Get this wrong and the command substitution runs on the OPERATOR'S MACHINE instead. It
      # is not a subtle failure once you know to look for it, but it is a confusing one: adding
      # an unescaped `PGC=$(docker compose ps -q postgres)` here made the apply die with
      # "no configuration file provided: not found" — docker-compose running in the Terraform
      # directory, which of course has no compose file. Worse, an unescaped
      # `$(aws ssm get-parameter ... --with-decryption ...)` would have resolved LOCALLY and
      # inlined the plaintext secret into the send-command payload, putting it in the SSM
      # command history and CloudTrail — the exact opposite of fetching it on the instance.
      cat > "$PARAMS_FILE" <<JSON
{
"Parameters": {
"commands": [
"set -e",
"cloud-init status --wait >/dev/null 2>&1 || true",
"mkdir -p /opt/landfall && cd /opt/landfall",
"echo ${local.render_env_b64} | base64 -d > render-env.sh && sh render-env.sh",
"aws ssm get-parameter --name /landfall-compose/$ENVIRONMENT/docker-compose-yml --with-decryption --query Parameter.Value --output text --region $REGION > docker-compose.yml",
"aws ssm get-parameter --name /landfall-compose/$ENVIRONMENT/caddyfile --with-decryption --query Parameter.Value --output text --region $REGION > Caddyfile",
"aws ecr get-login-password --region $REGION | docker login --username AWS --password-stdin $ECR_REGISTRY",
"docker compose pull",
%{ if var.containerized_db ~}
"docker compose up -d postgres; PGC=\$(docker compose ps -q postgres); until docker exec \$PGC pg_isready -U landfall >/dev/null 2>&1; do sleep 2; done; APPPW=\$(aws ssm get-parameter --name /landfall/$ENVIRONMENT/APP_DB_PASSWORD --with-decryption --query Parameter.Value --output text --region $REGION); echo \"ALTER ROLE landfall_app LOGIN PASSWORD '\$APPPW';\" | docker exec -i \$PGC psql -U landfall -d landfall -v ON_ERROR_STOP=1 -q",
%{ endif ~}
"docker compose up -d --remove-orphans",
"docker compose run --rm openfga migrate || true"
]
}
}
JSON

      CMD_ID=$(aws ssm send-command \
        --instance-ids "$INSTANCE_ID" \
        --document-name "AWS-RunShellScript" \
        --region "$REGION" \
        --cli-input-json "file://$PARAMS_FILE" \
        --query "Command.CommandId" --output text)
      echo "Sent SSM command $CMD_ID, waiting for completion..."
      # A plain `aws ssm wait command-executed` gives up too early on a first boot (the command
      # blocks on `cloud-init status --wait` for however long dnf/docker/image-pull takes, which
      # can run well past the waiter's fixed default attempt budget) — poll manually instead, with
      # a generous ceiling (~15 min).
      STATUS="InProgress"
      for i in $(seq 1 90); do
        STATUS=$(aws ssm get-command-invocation --command-id "$CMD_ID" --instance-id "$INSTANCE_ID" --region "$REGION" --query Status --output text 2>/dev/null || echo "InProgress")
        case "$STATUS" in
          Pending|InProgress|Delayed) sleep 10 ;;
          *) break ;;
        esac
      done
      echo "SSM command status: $STATUS"
      if [ "$STATUS" != "Success" ]; then
        aws ssm get-command-invocation --command-id "$CMD_ID" --instance-id "$INSTANCE_ID" --region "$REGION" --query StandardErrorContent --output text
        exit 1
      fi
    EOT
  }
}
