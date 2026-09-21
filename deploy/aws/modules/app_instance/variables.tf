variable "environment" {
  type = string
}

variable "repo_root" {
  description = "Absolute path to the monorepo root — the Dockerfiles' build context (deploy/docker/*.Dockerfile all COPY the whole workspace, per their own header comments)."
  type        = string
}

variable "instance_type" {
  description = "dev: t4g.small. prod: t4g.medium (Keycloak's JVM needs the headroom — research.md Decision 1)."
  type        = string
}

# CHANGED 2026-08-07: was `data "aws_ami" "amazon_linux" { most_recent = true, ... }`, resolved
# fresh on every plan. AWS publishes new al2023-arm64 builds multiple times a week, so
# `most_recent` made the AMI a moving target — a `terraform plan` run for an unrelated reason
# (e.g. an IAM trust-policy fix) would also show `aws_instance.app must be replaced` purely from
# AMI drift, with `user_data_replace_on_change = true` meaning that replacement would ALSO wipe
# this environment's Postgres (a docker named volume on the instance's root disk with no separate
# EBS volume — see render-env.sh.tftpl's header comment for the same landmine from a different
# angle). Pinned explicitly instead: a fixed AMI id, bumped deliberately by a human, the same way
# the Homebrew-tap release process (specs/050) is a documented manual runbook rather than
# automation. To refresh: `aws ec2 describe-images --owners amazon --region <region> --filters
# "Name=name,Values=al2023-ami-2023*-arm64" "Name=architecture,Values=arm64"
# "Name=virtualization-type,Values=hvm" --query "sort_by(Images,&CreationDate)[-1].ImageId"
# --output text`, review the changelog, then bump the value passed in from envs/<env>/main.tf.
#
# ⚠️ The name filter is `al2023-ami-2023*-arm64`, NOT `al2023-ami-*-arm64` — the wildcard form
# also matches the **Minimal** variant (`al2023-ami-minimal-2023....-arm64`), which does NOT ship
# the SSM Agent preinstalled (the standard AMI does). Learned live, 2026-08-07: the first pin used
# the loose filter, happened to resolve to a minimal build, and the replaced instance never
# registered with SSM — which meant the SSM-driven DB-password-sync step never ran and core-api
# crash-looped on a Postgres auth failure. Whatever filter you use, sanity-check the result: `aws
# ec2 describe-images --image-ids <id> --query 'Images[0].Name'` must NOT contain `-minimal-`.
variable "ami_id" {
  description = "Pinned AL2023 arm64 AMI id (Graviton/ARM, matching t4g.* — research.md Decision 1). No default: every environment must pin one explicitly. See the comment above for how to find a current value."
  type        = string
}

variable "deploy_keycloak" {
  description = "false for dev, true for prod — research.md Decision 0."
  type        = bool
}

variable "containerized_db" {
  description = "true when this environment has no RDS and Postgres runs as a container instead (dev) — research.md Decision 5."
  type        = bool
}

variable "use_managed_cache" {
  description = "true when this environment has an ElastiCache cluster and Redis/Valkey does NOT run as a container here — mirrors containerized_db's shape, one flag per swapped-out container."
  type        = bool
  default     = false
}

variable "redis_host_port" {
  description = <<-EOT
    Bare `host:port` (no scheme, no credentials) for the environment's real Redis/Valkey —
    this module has no direct dependency on modules/cache, so the caller computes this the
    same way modules/cache's own redis_url output does internally (ElastiCache's
    primary_endpoint_address:port when use_managed_cache, else the compose-internal "redis:6379"
    the container above resolves to). 2026-09-20 (specs/20260919-voice-passive-presence):
    consumed by the docker-compose template's `livekit`/`egress` services, which need a bare
    address (LiveKit's REDIS_HOST env var, Egress's config-body `redis.address`) — core-api's
    own REDIS_URL (a full `redis://...` URL) isn't that shape.
  EOT
  type        = string
  default     = "redis:6379"
}

variable "rotate_rds_app_role" {
  description = <<-EOT
    true when this environment keeps the least-privilege landfall_app/landfall role split
    (0022) AND Postgres is RDS, not a container — dev's case as of the 2026-08-21 RDS cutover.
    Prod does NOT set this: it connects as the master user directly (no role split at all), so
    it has nothing to rotate.

    Why this needs its own step, distinct from redeploy_postgres_bootstrap above: that helper
    ALTERs the role on the LOCAL container it just started (`docker exec $PGC psql ...`) — there
    is no equivalent for a role that lives on RDS instead. Migration 0006 creates landfall_app
    with a hardcoded literal password ('landfall_app', committed to git); on RDS the ONLY thing
    that ever rotates it to the real generated APP_DB_PASSWORD is this step, run every redeploy
    (idempotent — an ALTER ROLE to the same password is a no-op). Skipping this would leave
    DATABASE_URL in SSM holding a password the role itself was never actually given, and
    core-api would crash-loop on "Authentication failed... for landfall_app" the moment it tried
    to connect — the exact failure mode this module's own ami_id comment already documents from
    a different root cause.
  EOT
  type        = bool
  default     = false
}

variable "subnet_id" {
  type = string
}

variable "security_group_id" {
  type = string
}

variable "secrets_read_policy_json" {
  description = "IAM policy document (JSON) from the secrets module, scoped to this environment's SSM namespace."
  type        = string
}

variable "bedrock_model_arns" {
  description = <<-EOT
    Specific Bedrock model/inference-profile ARN(s) the diagnosis agent may invoke —
    research.md Decision 13. Never a wildcard resource.

    Switched back from Nova Lite (amazon.nova-lite-v1:0) to Claude Haiku 4.5
    (2026-08-18, operator request) — more capable than Nova Lite for this
    workload, at ~17-30x the per-token cost (still covered by 035's $200
    combined budget cap; watch it if demo-org-creation/re-diagnose volume grows).
    Access confirmed live via a real `aws bedrock-runtime invoke-model` call
    against `us.anthropic.claude-haiku-4-5-20251001-v1:0` before this switch —
    the account has already accepted Anthropic's EULA for this model (Decision
    13's manual model-access step), so no console action is needed.

    Unlike Nova Lite, Claude models on Bedrock in this region are ON_DEMAND only
    through a cross-region inference profile, not the bare foundation-model ARN
    (confirmed via `aws bedrock list-foundation-models` /
    `aws bedrock get-inference-profile`). The "us." profile fronts three regional
    foundation models (us-east-1, us-east-2, us-west-2) and IAM authorizes each
    hop separately — the profile ARN alone is not sufficient, all four ARNs below
    are required or InvokeModel fails with AccessDenied.

    Kept adjacent to `bedrock_model_id` below on purpose: switching models means
    changing both together (the id the app actually invokes, and the ARNs IAM
    allows it to invoke) — never widen this to a wildcard to avoid that pairing.
  EOT
  type        = list(string)
  default = [
    "arn:aws:bedrock:us-east-1:692539599137:inference-profile/us.anthropic.claude-haiku-4-5-20251001-v1:0",
    "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0",
    "arn:aws:bedrock:us-east-2::foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0",
    "arn:aws:bedrock:us-west-2::foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0",
    # 20260823-grandbo-memory-architecture (research.md R11): Titan Embed v2, for
    # org-memory embeddings. Amazon's own Titan models are ON_DEMAND directly off
    # the regional foundation-model ARN — unlike the Claude Haiku entries above,
    # no cross-region inference profile is needed (Titan isn't cross-region-only
    # the way Anthropic's Bedrock offering is in this account/region). This ARN
    # is a standard-convention placeholder pending T007's live verification (a
    # real `aws bedrock-runtime invoke-model` call) — an ARN in this list alone
    # does not grant model access; T007 requests that separately in the console.
    "arn:aws:bedrock:us-east-1::foundation-model/amazon.titan-embed-text-v2:0",
  ]
}

variable "bedrock_model_id" {
  description = <<-EOT
    The Bedrock model/inference-profile id the diagnosis agent actually invokes
    (BEDROCK_MODEL_ID). 2026-08-18: this used to require editing model.mjs,
    diagnosis.service.ts, and three .tftpl templates by hand across two repos'
    worth of app code + infra config to switch models — this variable is the
    single source of truth instead. Rendered into docker-compose.yml.tftpl
    (the value that actually wins at container runtime) and render-env.sh.tftpl
    (.env, cosmetic/documentation only — compose's explicit `environment:`
    always overrides it). Deliberately NOT rendered into user_data.sh.tftpl:
    that file is baked into the instance's `user_data`, which forces a full
    EC2 replace on any change (`user_data_replace_on_change = true`) — for a
    containerized-DB environment with no separate EBS volume (dev), that means
    destroying Postgres on every future model switch for a value docker-compose
    was going to override anyway. See that template's own comment.

    Must be changed together with `bedrock_model_arns` above (different model
    families need different ARNs) — but neither app code nor any other
    template needs to change.
  EOT
  type        = string
  default     = "us.anthropic.claude-haiku-4-5-20251001-v1:0"
}

variable "bedrock_embedding_model_id" {
  description = <<-EOT
    The Bedrock model id used to embed org-memory entries/query topics
    (BEDROCK_EMBEDDING_MODEL_ID) — 20260823-grandbo-memory-architecture,
    research.md R11. Threaded the exact same way as `bedrock_model_id` above
    (docker-compose.yml.tftpl for the value that wins at runtime,
    render-env.sh.tftpl cosmetically, NOT user_data.sh.tftpl for the same
    instance-replace reason). A distinct variable rather than reusing
    `bedrock_model_id` — the chat model and the embedding model are
    independently swappable, and a 1024-dimension embedding column (this
    feature's own migration) breaks if the model behind it silently changes.
  EOT
  type        = string
  default     = "amazon.titan-embed-text-v2:0"
}

variable "aws_region" {
  type    = string
  default = "us-east-1"
}

variable "api_domain" {
  description = "e.g. \"api.landfalls.ai\" (prod) or \"api-dev.landfalls.ai\" (dev)."
  type        = string
}

variable "api_domain_aliases" {
  description = <<-EOT
    Feature 092. Additional hostnames the API's Caddy site block should also serve, e.g.
    ["api.landfalls.ai"] alongside an environment-specific api_domain. They join api_domain
    on ONE site block, so Caddy obtains a single certificate covering every name.

    ORDERING IS LOAD-BEARING: certificate issuance validates over HTTP-01, which works by the
    CA reaching the instance AT each hostname. Every name here must already resolve to this
    instance before the rendered config is rolled out, or issuance fails for the whole block.
    Create the DNS record first (modules/dns/record), confirm it resolves, then add it here.
  EOT
  type        = list(string)
  default     = []
}

variable "sandbox_domain" {
  description = <<-EOT
    Public hostname for the hosted, first-run-guided-demo LocalStack instance
    (feature 036), e.g. "sandbox-dev.landfalls.ai". Empty string disables the
    localstack container + Caddy route entirely (no sandbox in this environment).
  EOT
  type        = string
  default     = ""
}

variable "keycloak_hostname" {
  description = "Only used when deploy_keycloak = true — the hostname Keycloak issues tokens under."
  type        = string
  default     = ""
}

# ---- Feature 044: Keycloak on its own instance ----

variable "keycloak_upstream" {
  description = <<-EOT
    `host:port` Caddy reverse-proxies `/auth/*` to, when Keycloak runs on a
    SEPARATE instance (modules/keycloak) instead of as a container in this
    instance's compose file.

    Empty string (the default) means "no separate Keycloak"; the `/auth/*` route
    then renders only if `deploy_keycloak` is true, pointing at the in-compose
    `keycloak:8080` exactly as before. The two are mutually exclusive by
    construction — there is one `/auth/*` handler and it has one upstream.

    Deliberately a plain string rather than `module.keycloak.upstream`: the
    Keycloak instance needs THIS instance's private IP for its database, so
    taking a computed value from it here would close a dependency cycle. See
    modules/keycloak/variables.tf's `private_ip`.
  EOT
  type        = string
  default     = ""
}

variable "extra_security_group_ids" {
  description = <<-EOT
    Additional security groups attached to this instance alongside
    `security_group_id`. Feature 044 uses it for the group that admits Postgres
    from the Keycloak instance — as a SECOND group rather than a rule added to
    the first, because `modules/network` declares that group with inline
    `ingress` blocks and the AWS provider deletes out-of-band rules on such a
    group at every apply.

    Attaching a group is an in-place update; it does not replace the instance.
  EOT
  type        = list(string)
  default     = []
}

variable "expose_postgres_port" {
  description = <<-EOT
    Publishes the containerized Postgres on this instance's PRIVATE address so
    the Keycloak instance can reach it over the VPC. Only meaningful when
    `containerized_db` is true (dev); prod's Keycloak talks to RDS directly.

    Bound to the private IP, never 0.0.0.0 — so even before the security group
    is consulted, there is no listener on the public interface. The group
    (`landfall-{env}-keycloak-db-access`) then admits 5432 from the Keycloak
    instance's group alone.

    ⚠️ Turning this on changes the rendered `user_data` (it has to publish the
    instance's own private address into the compose environment), which REPLACES
    the app instance. Off by default precisely so that nothing about enabling
    the Keycloak work is a surprise.
  EOT
  type        = bool
  default     = false
}

variable "acme_email" {
  description = <<-EOT
    Contact email for the TLS certificate issuer's ACME account. Also used by Caddy to
    auto-fetch ZeroSSL EAB credentials (no manual API key needed) — see Caddyfile.tftpl's
    global options block for why ZeroSSL is the issuer instead of Let's Encrypt's default.
  EOT
  type        = string
  default     = "jhonny@landfalls.ai"
}

# ---- Feature 039: centralized log collection (contracts/module-interface.md) ----

variable "log_group_prefix" {
  description = <<-EOT
    From module.logging.log_group_prefix (e.g. "/landfall/dev"). Passed into the
    docker-compose.yml.tftpl templatefile() call so each service renders its own
    awslogs-group as this prefix plus "/<service>".
  EOT
  type        = string
}

variable "logs_write_policy_json" {
  description = <<-EOT
    From module.logging.write_policy_json — IAM policy document (JSON) scoped to this
    environment's own /landfall/{environment}/* log groups. Attached in iam.tf in place of the
    previous inline cloudwatch-write policy document's log-write statements. Does NOT include
    cloudwatch:PutMetricData; that grant stays on app_instance's own pre-existing 035 statement
    (research.md Decision 5, human decision 2026-07-31 — do not fold that grant into this one).
  EOT
  type        = string
}

variable "env_config_version" {
  description = <<-DESC
    An opaque fingerprint of this environment's SSM parameter set — names AND versions.
    Feeds the redeploy provisioner's trigger so the instance re-renders /opt/landfall/.env
    when configuration changes.

    Without it, `terraform apply` could update any parameter, report success, and leave the
    containers on the .env written at first boot: .env is rendered from SSM, and user_data
    (the only other place that renders it) deliberately never re-runs, because it feeds the
    instance's replace hash and replacing this instance destroys the containerized database.
  DESC
  type        = string
  default     = ""
}

# 20260824-otel-collector (FR-008b, US3). The per-organization shared secret Alertmanager's
# `webhook_configs` receiver presents on every delivery to `POST /triggers/alertmanager` — the
# SAME raw value whose SHA-256 hash `TriggersService.issueAlertmanagerWebhookSecret` stores on the
# organization row. There is NO way for Terraform to generate this itself (unlike
# `mcp_token_secret`/`dev_service_login_token`'s `random_password` fallback): the value must
# equal what that endpoint returned when an operator issued it for this environment's
# organization, which happens at runtime, not at plan time. Empty string (the default) renders
# `alertmanager.yml.tftpl`'s header with no value — Alertmanager will send it, every organization's
# stored hash will fail to match (NULL hashes fail closed, per data-model.md), and deliveries are
# refused with the ordinary uniform 401 until an operator issues a real secret and re-applies with
# this variable set. See quickstart.md's AWS section for the two-step bootstrap this implies:
# issue the secret via the API first, THEN thread its raw value in here.
# 20260825-service-extraction-roadmap US7: alertmanager (and its webhook shared
# secret) moved to modules/observability with the rest of the observability
# stack. What remains HERE are the two cross-instance links this instance needs:

variable "otel_collector_endpoint" {
  description = <<-EOT
    OTLP/HTTP base endpoint core-api (and the three extracted-service
    entrypoints) export telemetry to — the observability instance's private
    address, e.g. "http://10.0.1.60:4318". Required: with the collector no
    longer on this instance's compose network there is no meaningful default.
  EOT
  type        = string
}

variable "loki_push_url" {
  description = <<-EOT
    Loki base URL promtail (which stays on THIS instance — it reads the local
    Docker socket) pushes logs to, e.g. "http://10.0.1.60:3100". Required, same
    reasoning as otel_collector_endpoint.
  EOT
  type        = string
}

# Name prefix for per-tenant integration secrets (feature 041,
# `INTEGRATION_SECRETS_PREFIX`). The instance role's Secrets Manager grant is
# scoped to it, so this MUST match what core-api is configured with — a
# mismatch produces an authorization failure on every credential save.
variable "integration_secrets_prefix" {
  description = "Name prefix for per-tenant integration secrets in AWS Secrets Manager."
  type        = string
  default     = "landfall/tenants"
}
