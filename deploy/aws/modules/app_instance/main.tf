# App instance module — research.md Decisions 0, 1, 2, 3, 9, 10, 12, 13.
# One EC2 instance running the full container set via docker-compose, fronted by a custom Caddy
# image (TLS + rate limiting), no SSH, encrypted root volume, Bedrock-ready IAM.

data "aws_subnet" "app" {
  id = var.subnet_id
}

# The AMI is PINNED (var.ami_id) as of 2026-08-07, not resolved live — see variables.tf's
# ami_id comment for why and how to bump it.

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
    bedrock_model_id  = var.bedrock_model_id
    # 20260823-grandbo-memory-architecture (research.md R11).
    bedrock_embedding_model_id = var.bedrock_embedding_model_id
    # Feature 20260812-010632 (US3, T037): ARTIFACTS_BUCKET was NEVER wired
    # into the running instance's environment at all — libs/config's
    # `AppConfigService.artifacts.bucket` reads this and, unset, resolved to
    # an empty string. Non-secret (a bucket name, not a credential) and
    # Terraform-computed, so it lands in this file's small explicit-echo
    # block alongside DEPLOY_ENV/AWS_REGION rather than round-tripping
    # through SSM for a value Terraform already knows deterministically.
    #
    # ⚠️ REGRESSED ANYWAY (incident 01a024ac, 2026-08-21/22): this line has
    # been correct in code the whole time, but the dev instance's live .env
    # still had no ARTIFACTS_BUCKET — confirmed via SSM exec, container env
    # unset — because `aws_s3_bucket.artifacts` + `aws_iam_role_policy.
    # artifacts_s3` were applied (both existed live) WITHOUT also including
    # `null_resource.redeploy_compose` below in the same apply, e.g. a
    # `-target` scoped to just the bucket/IAM resources. Terraform has no way
    # to force a downstream resource into a `-target` apply automatically, so
    # this is a process trap, not a logic bug: correct code + a real, applied
    # bucket + a real, applied IAM policy can still silently leave the
    # RUNNING container's `.env` stale, and every artifact upload 503s
    # ("artifact storage unavailable", s3-object-store.ts's ensureBucket())
    # until someone notices. If you ever `-target` an apply touching this
    # file's non-null_resource dependencies, also `-target
    # module.app_instance.null_resource.redeploy_compose` in the SAME apply
    # — or just run a full `terraform apply` (see CLAUDE.md's guidance on
    # confirming `app_source_revision` isn't stale first).
    artifacts_bucket = aws_s3_bucket.artifacts.bucket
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
    use_managed_cache    = var.use_managed_cache
    bedrock_model_id     = var.bedrock_model_id
    # 20260823-grandbo-memory-architecture (research.md R11).
    bedrock_embedding_model_id = var.bedrock_embedding_model_id
    core_api_image             = "${aws_ecr_repository.app["core-api"].repository_url}:latest"
    sandbox_worker_image       = "${aws_ecr_repository.app["sandbox-worker"].repository_url}:latest"
    keycloak_image             = var.deploy_keycloak ? "${aws_ecr_repository.keycloak[0].repository_url}:latest" : ""
    caddy_image                = "${aws_ecr_repository.caddy.repository_url}:latest"
    deploy_sandbox             = local.deploy_sandbox
    log_group_prefix           = var.log_group_prefix # feature 039
    aws_region                 = var.aws_region       # feature 039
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
    # Feature 092: one site block, every API hostname. Comma-joined here rather than in the
    # template so the template stays a straight substitution (it is size-constrained; see the
    # comment-stripping regex above).
    api_domains       = join(", ", concat([var.api_domain], var.api_domain_aliases))
    route_keycloak    = local.route_keycloak
    keycloak_upstream = local.keycloak_upstream
    keycloak_domain   = var.keycloak_hostname
    deploy_sandbox    = local.deploy_sandbox
    sandbox_domain    = var.sandbox_domain
    acme_email        = var.acme_email
  })

  # 20260824-otel-collector (T005/T006/T008 — research.md R8). Each of these four config files
  # gets its OWN SSM parameter, comment-stripped exactly like the compose file/Caddyfile above and
  # independently under the 8192-char Advanced-tier ceiling — none of the four is anywhere close
  # (the Collector config and the Prometheus scrape config are both well under 2KB even fully
  # commented; the rules and Alertmanager files are smaller still). None has any templatefile()
  # variable EXCEPT alertmanager.yml.tftpl (the public API domain + the webhook shared secret).
  otel_collector_config_rendered = replace(
    templatefile("${path.module}/templates/otel-collector-config.yaml.tftpl", {}),
    "/(?m)^[ \\t]*#.*\\n/", "",
  )
  prometheus_config_rendered = replace(
    templatefile("${path.module}/templates/prometheus.yml.tftpl", {}),
    "/(?m)^[ \\t]*#.*\\n/", "",
  )
  prometheus_rules_rendered = replace(
    templatefile("${path.module}/templates/prometheus-rules.yml.tftpl", {}),
    "/(?m)^[ \\t]*#.*\\n/", "",
  )
  alertmanager_config_rendered = replace(
    templatefile("${path.module}/templates/alertmanager.yml.tftpl", {
      # FR-008a: the environment's own PUBLIC API domain — never an internal-VPC shortcut. Reuses
      # the same var.api_domain the Caddyfile already serves, so this can never silently diverge
      # from the address a real external customer's own Prometheus/Alertmanager would call.
      api_domain                  = var.api_domain
      alertmanager_webhook_secret = var.alertmanager_webhook_secret
    }),
    "/(?m)^[ \\t]*#.*\\n/", "",
  )

  # 20260821-160438-loki (T005/T006/T031 — research.md R8). Same per-file SSM parameter pattern as
  # the four config files above; none of the three is anywhere close to the 8192-char ceiling
  # (~3.6KB free after comment-stripping, confirmed live during the senior design review). None
  # has any templatefile() variable — every value in all three is a fixed compose-network service
  # name or a deliberately-chosen constant, the same "no variables" shape prometheus.yml.tftpl and
  # prometheus-rules.yml.tftpl already have.
  loki_config_rendered = replace(
    templatefile("${path.module}/templates/loki-config.yaml.tftpl", {}),
    "/(?m)^[ \\t]*#.*\\n/", "",
  )
  promtail_config_rendered = replace(
    templatefile("${path.module}/templates/promtail-config.yaml.tftpl", {}),
    "/(?m)^[ \\t]*#.*\\n/", "",
  )
  loki_rules_rendered = replace(
    templatefile("${path.module}/templates/loki-rules.yml.tftpl", {}),
    "/(?m)^[ \\t]*#.*\\n/", "",
  )

  # 20260822-124217-grafana — same per-file SSM parameter pattern as the seven resources above.
  # Neither file has a templatefile() variable — both are fixed compose-network service names or
  # deliberately-chosen constants, the same "no variables" shape every sibling config file has.
  grafana_datasources_rendered = replace(
    templatefile("${path.module}/templates/grafana-datasources.yaml.tftpl", {}),
    "/(?m)^[ \\t]*#.*\\n/", "",
  )
  grafana_alerting_rendered = replace(
    templatefile("${path.module}/templates/grafana-alerting.yaml.tftpl", {}),
    "/(?m)^[ \\t]*#.*\\n/", "",
  )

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
    # T037: mirrors render-env.sh.tftpl's own new line — see that file's copy
    # for the finding. Both must stay in sync per this file's own header note.
    artifacts_bucket = aws_s3_bucket.artifacts.bucket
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
  # 20260825-service-extraction-roadmap: gzip+base64, because comment-stripping
  # alone stopped being enough — the three extracted services pushed the
  # stripped template to ~9.2KB against Advanced tier's HARD 8192-char ceiling
  # (there is no larger tier). ~9KB of YAML gzips to ~2KB, which also restores
  # permanent headroom for the next service instead of re-fighting this
  # ceiling per feature. BOTH consumers decode symmetrically (the
  # redeploy_compose provisioner below and user_data's first-boot fetch);
  # user_data.sh.tftpl's hash change means the NEXT UNTARGETED apply replaces
  # the dev instance — deliberate and called out in the feature's rollout
  # notes; the cutover's own targeted applies never touch the instance.
  value = base64gzip(local.docker_compose_rendered)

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

# 20260824-otel-collector — one parameter per config file (research.md R8), same
# `/landfall-compose/*` namespace and Advanced tier as the two above, for the same reason: these
# are multi-line config blobs, not KEY=VALUE secrets, so they do not belong under
# `/landfall/${environment}/*` (user_data's recursive fetch there builds .env and would choke on a
# non-KEY=VALUE blob).
resource "aws_ssm_parameter" "otel_collector_config" {
  name  = "/landfall-compose/${var.environment}/otel-collector-config-yaml"
  type  = "String"
  tier  = "Advanced"
  value = local.otel_collector_config_rendered

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

resource "aws_ssm_parameter" "prometheus_config" {
  name  = "/landfall-compose/${var.environment}/prometheus-yml"
  type  = "String"
  tier  = "Advanced"
  value = local.prometheus_config_rendered

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

resource "aws_ssm_parameter" "prometheus_rules" {
  name  = "/landfall-compose/${var.environment}/prometheus-rules-yml"
  type  = "String"
  tier  = "Advanced"
  value = local.prometheus_rules_rendered

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

# Carries the plaintext webhook shared secret (FR-008b) when var.alertmanager_webhook_secret is
# set — the same posture as the compose file's own occasional non-secret plaintext (this repo's
# established SSM-parameter-for-config-files pattern is "String" + Advanced tier, not
# "SecureString", because the whole point is that null_resource.redeploy_compose/user_data.sh can
# fetch it with a plain `get-parameter` alongside the other three; a SecureString would still work
# with `--with-decryption`, which both already pass, but splitting this ONE file onto a different
# parameter type from its three siblings would be inconsistency for no real gain in a value that
# is, structurally, "config for a container Alertmanager reads on disk" either way).
resource "aws_ssm_parameter" "alertmanager_config" {
  name  = "/landfall-compose/${var.environment}/alertmanager-yml"
  type  = "String"
  tier  = "Advanced"
  value = local.alertmanager_config_rendered

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

# 20260821-160438-loki — same per-file SSM parameter pattern as the four resources above.
resource "aws_ssm_parameter" "loki_config" {
  name  = "/landfall-compose/${var.environment}/loki-config-yaml"
  type  = "String"
  tier  = "Advanced"
  value = local.loki_config_rendered

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

resource "aws_ssm_parameter" "promtail_config" {
  name  = "/landfall-compose/${var.environment}/promtail-config-yaml"
  type  = "String"
  tier  = "Advanced"
  value = local.promtail_config_rendered

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

resource "aws_ssm_parameter" "loki_rules" {
  name  = "/landfall-compose/${var.environment}/loki-rules-yml"
  type  = "String"
  tier  = "Advanced"
  value = local.loki_rules_rendered

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

# 20260822-124217-grafana — same per-file SSM parameter pattern as the seven resources above.
resource "aws_ssm_parameter" "grafana_datasources" {
  name  = "/landfall-compose/${var.environment}/grafana-datasources-yaml"
  type  = "String"
  tier  = "Advanced"
  value = local.grafana_datasources_rendered

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

resource "aws_ssm_parameter" "grafana_alerting" {
  name  = "/landfall-compose/${var.environment}/grafana-alerting-yaml"
  type  = "String"
  tier  = "Advanced"
  value = local.grafana_alerting_rendered

  tags = {
    environment = var.environment
    project     = "landfall"
  }
}

resource "aws_instance" "app" {
  ami           = var.ami_id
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

# The commands run ON THE INSTANCE, as a real HCL list rather than an interpolated shell heredoc.
# This used to be built inside an UNQUOTED heredoc, which meant anything meant to run on the
# instance (not the operator's machine) had to be hand-escaped (`\$(...)`, never `$(...)`) — get it
# wrong and a command substitution resolves LOCALLY instead of on the box (a real incident: an
# unescaped `PGC=$(docker compose ps -q postgres)` here once made the apply die with "no
# configuration file provided", and an unescaped SSM-parameter substitution would have inlined a
# plaintext secret into the SSM command history and CloudTrail). An ordinary HCL string only
# interpolates `${...}` — a bare `$(...)` or `$VAR` is inert, literal text — so building this as a
# `list(string)` needs no escaping discipline at all; the class of bug above cannot recur here.
locals {
  redeploy_postgres_bootstrap = "docker compose up -d postgres; PGC=$(docker compose ps -q postgres); until docker exec $PGC pg_isready -U landfall >/dev/null 2>&1; do sleep 2; done; APPPW=$(aws ssm get-parameter --name /landfall/${var.environment}/APP_DB_PASSWORD --with-decryption --query Parameter.Value --output text --region ${var.aws_region}); echo \"ALTER ROLE landfall_app LOGIN PASSWORD '$APPPW';\" | docker exec -i $PGC psql -U landfall -d landfall -v ON_ERROR_STOP=1 -q"

  # RDS equivalent of the bootstrap above — see rotate_rds_app_role's own doc comment for why
  # this exists as a separate step rather than extending that one. Runs a throwaway postgres:16
  # container (there is no local Postgres to `docker exec` into) against MIGRATION_DATABASE_URL,
  # which by this point in redeploy_commands is already the freshly-rendered .env's real value —
  # the master-user URL, so the ALTER ROLE isn't blocked by landfall_app's own (possibly stale or
  # not-yet-rotated) privileges. Requires the target role to already exist (created by whichever
  # migration first ran against this database) — on a BRAND NEW RDS instance with no schema yet,
  # this step must be preceded by a manual one-off `prisma migrate deploy`, documented in
  # README.md's "Cutover" runbook; it is not something this provisioner can do for you, since a
  # normal redeploy never bootstraps schema from nothing.
  redeploy_rds_role_rotation = "APPPW=$(aws ssm get-parameter --name /landfall/${var.environment}/APP_DB_PASSWORD --with-decryption --query Parameter.Value --output text --region ${var.aws_region}); MIGURL=$(grep -m1 '^MIGRATION_DATABASE_URL=' .env | cut -d= -f2-); docker run --rm postgres:16 psql \"$MIGURL\" -v ON_ERROR_STOP=1 -q -c \"ALTER ROLE landfall_app LOGIN PASSWORD '$APPPW';\""

  redeploy_commands = concat(
    [
      "set -e",
      "cloud-init status --wait >/dev/null 2>&1 || true",
      "mkdir -p /opt/landfall && cd /opt/landfall",
      "echo ${local.render_env_b64} | base64 -d > render-env.sh && sh render-env.sh",
      "aws ssm get-parameter --name /landfall-compose/${var.environment}/docker-compose-yml --with-decryption --query Parameter.Value --output text --region ${var.aws_region} | base64 -d | gunzip > docker-compose.yml",
      # Hash the Caddyfile BEFORE the fetch so the restart below only fires when it actually
      # changed. `compose up -d` does not recreate a container whose definition is unchanged, a
      # bind-mounted file edit does not reload Caddy on its own, and this Caddyfile runs
      # `admin off` so `caddy reload` has no API to talk to — found live 2026-08-24, when a
      # freshly-applied Keycloak route sat unloaded until a manual `docker compose restart
      # caddy`. Restart-on-change (a few seconds of listener downtime) is the only lever.
      "CADDY_BEFORE=$(sha256sum Caddyfile 2>/dev/null | cut -d' ' -f1 || true)",
      "aws ssm get-parameter --name /landfall-compose/${var.environment}/caddyfile --with-decryption --query Parameter.Value --output text --region ${var.aws_region} > Caddyfile",
      # 20260824-otel-collector — same fetch shape, one line per config file (research.md R8).
      "aws ssm get-parameter --name /landfall-compose/${var.environment}/otel-collector-config-yaml --with-decryption --query Parameter.Value --output text --region ${var.aws_region} > otel-collector-config.yaml",
      "aws ssm get-parameter --name /landfall-compose/${var.environment}/prometheus-yml --with-decryption --query Parameter.Value --output text --region ${var.aws_region} > prometheus.yml",
      "aws ssm get-parameter --name /landfall-compose/${var.environment}/prometheus-rules-yml --with-decryption --query Parameter.Value --output text --region ${var.aws_region} > prometheus-rules.yml",
      "aws ssm get-parameter --name /landfall-compose/${var.environment}/alertmanager-yml --with-decryption --query Parameter.Value --output text --region ${var.aws_region} > alertmanager.yml",
      # 20260821-160438-loki — same three-fetch shape, steady-state redeploy needs it too.
      "aws ssm get-parameter --name /landfall-compose/${var.environment}/loki-config-yaml --with-decryption --query Parameter.Value --output text --region ${var.aws_region} > loki-config.yaml",
      "aws ssm get-parameter --name /landfall-compose/${var.environment}/promtail-config-yaml --with-decryption --query Parameter.Value --output text --region ${var.aws_region} > promtail-config.yaml",
      "aws ssm get-parameter --name /landfall-compose/${var.environment}/loki-rules-yml --with-decryption --query Parameter.Value --output text --region ${var.aws_region} > loki-rules.yml",
      # 20260822-124217-grafana — same two-fetch shape, steady-state redeploy needs it too.
      "aws ssm get-parameter --name /landfall-compose/${var.environment}/grafana-datasources-yaml --with-decryption --query Parameter.Value --output text --region ${var.aws_region} > grafana-datasources.yaml",
      "aws ssm get-parameter --name /landfall-compose/${var.environment}/grafana-alerting-yaml --with-decryption --query Parameter.Value --output text --region ${var.aws_region} > grafana-alerting.yaml",
      "aws ecr get-login-password --region ${var.aws_region} | docker login --username AWS --password-stdin ${split("/", aws_ecr_repository.caddy.repository_url)[0]}",
      "docker compose pull",
    ],
    var.containerized_db ? [local.redeploy_postgres_bootstrap] : [],
    var.rotate_rds_app_role ? [local.redeploy_rds_role_rotation] : [],
    [
      "docker compose up -d --remove-orphans",
      # Second half of the restart-on-change pair above: fires only when the fetched Caddyfile
      # differs from what was on disk before this redeploy.
      "test \"$CADDY_BEFORE\" = \"$(sha256sum Caddyfile | cut -d' ' -f1)\" || docker compose restart caddy",
      "docker compose run --rm openfga migrate || true",
      # Every redeploy pulls a new image without removing the old one — dangling layers pile up on
      # the instance's own disk (not ECR, which the lifecycle policy in images.tf already covers)
      # until `docker compose pull` itself fails with "no space left on device". Observed for real:
      # this t4g.small's 30GB root volume reached 97% used / 16.79GB reclaimable across one day's
      # worth of redeploys during this pipeline's own rollout. `-f` (unattended, no confirmation
      # prompt) only ever removes images with no container referencing them.
      "docker image prune -af || true",
    ],
  )

  redeploy_commands_json = jsonencode({
    Parameters = {
      commands = local.redeploy_commands
    }
  })
}

# Rolls a container-set change out to the ALREADY-RUNNING instance via SSM Run Command — no
# instance replacement. Triggered only when the rendered compose/Caddyfile content actually
# changes. On first apply this races harmlessly with user_data's own first-boot `docker compose
# up -d` (both are idempotent). Waits for the instance to be SSM-registered before sending the
# command (a freshly-created instance's SSM agent takes a little time to check in).
#
# Delegates the actual SSM wait/send/poll mechanics to deploy/aws/scripts/redeploy-compose.sh — the
# SAME script the GitHub Actions deploy workflow calls (with a SHORTER commands list: CI never
# re-renders `.env`/docker-compose.yml/Caddyfile, since a routine code deploy changes no SSM
# parameter — only `terraform apply` does, which is what runs THIS provisioner). Values are passed
# via `environment`, Terraform's own mechanism for handing a subprocess a value without it passing
# through a shell a second time — not string-interpolated into the command itself.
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
    # 20260824-otel-collector — a change to any of these four must redeploy the same way a
    # compose/Caddyfile change does; without its own trigger a config-only edit would update the
    # SSM parameter, report success, and leave the running container reading the stale value until
    # something UNRELATED next changed the compose body.
    otel_collector_config_hash = sha256(local.otel_collector_config_rendered)
    prometheus_config_hash     = sha256(local.prometheus_config_rendered)
    prometheus_rules_hash      = sha256(local.prometheus_rules_rendered)
    alertmanager_config_hash   = sha256(local.alertmanager_config_rendered)
    # 20260821-160438-loki — same reasoning as the four triggers above.
    loki_config_hash     = sha256(local.loki_config_rendered)
    promtail_config_hash = sha256(local.promtail_config_rendered)
    loki_rules_hash      = sha256(local.loki_rules_rendered)
    # 20260822-124217-grafana — same reasoning as the seven triggers above.
    grafana_datasources_hash = sha256(local.grafana_datasources_rendered)
    grafana_alerting_hash    = sha256(local.grafana_alerting_rendered)
  }

  depends_on = [
    aws_ssm_parameter.docker_compose,
    aws_ssm_parameter.caddyfile,
    aws_ssm_parameter.otel_collector_config,
    aws_ssm_parameter.prometheus_config,
    aws_ssm_parameter.prometheus_rules,
    aws_ssm_parameter.alertmanager_config,
    aws_ssm_parameter.loki_config,
    aws_ssm_parameter.promtail_config,
    aws_ssm_parameter.loki_rules,
    aws_ssm_parameter.grafana_datasources,
    aws_ssm_parameter.grafana_alerting,
    aws_instance.app,
  ]

  provisioner "local-exec" {
    command = "\"${var.repo_root}/deploy/aws/scripts/redeploy-compose.sh\""
    environment = {
      INSTANCE_ID   = aws_instance.app.id
      REGION        = var.aws_region
      COMMANDS_JSON = local.redeploy_commands_json
      # false (Terraform's default): a freshly-created instance racing user_data's first boot is
      # expected here, not an error — see redeploy-compose.sh's own header comment.
      STRICT = "false"
    }
  }
}
