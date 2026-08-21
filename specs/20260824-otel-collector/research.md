# Research: OpenTelemetry Collector + Prometheus Integration

> **Revision note (2026-08-21, mandatory senior design review, constitution v1.3.0).** R2, R4 and
> R5 were corrected against the live source, and R6–R10 added. The largest corrections: this repo
> already contains a working OTel Collector + Prometheus + Tempo + Grafana local stack
> (`deploy/observability/` + `deploy/docker/docker-compose.yml`'s `observability` profile) that
> the original draft did not know about; the trigger-webhook credential model described in R4 does
> not exist in this codebase; and `libs/triggers/src/types.ts` does *not* need widening.

## R1: Self-hosted vs. AWS Managed (AMP/AMG)

**Decision**: Self-host the OpenTelemetry Collector, Prometheus, and Alertmanager as containers
on the existing dev app instance.

**Rationale**: This environment runs under a $200/year combined AWS budget (~$182 remaining for
the year as of this feature's creation, confirmed via a live Cost Explorer/Budgets check). AWS
Managed Service for Prometheus (ingestion + storage + query-based pricing, ~$10-30/month at this
scale) plus AWS Managed Grafana (~$9/month per editor license) would add ~$19-39/month just for
those two pieces — before Alertmanager (which AMP does support natively, no extra service) — a
material fraction of the remaining annual budget for a single-operator dev environment. Self-hosted
adds no new AWS service cost at all beyond the container's own compute/disk, already paid for on
the existing instance.

**Alternatives considered**:
- AWS Managed Service for Prometheus + AWS Managed Grafana: rejected on cost (above).
- A second always-on managed stack purely for cost predictability: rejected — self-hosted OSS on
  an existing box has zero marginal AWS billing surface to predict.

## R2: Container images and architecture compatibility

**Decision**: `otel/opentelemetry-collector-contrib` (the OTel Collector, the "contrib" build for
the Prometheus receiver/exporter components), `prom/prometheus`, `prom/alertmanager` — official
upstream images.

**Rationale**: All three publish multi-arch manifests including `linux/arm64`, matching this
instance's Graviton (`t4g.small`) architecture — the same verification this repo's own
docker-compose already relies on for `valkey/valkey:8-alpine`, `pgvector/pgvector:pg16`,
`openfga/openfga:latest`, and `nats:2.10-alpine`, none of which needed QEMU emulation. No custom
image build required (unlike `core-api`/`sandbox-worker`/`caddy`, which this repo does build
custom) — these three are configuration-only, mounted config files over the stock images.

**Reuse the pins that already exist.** `deploy/docker/docker-compose.yml` already runs
`otel/opentelemetry-collector-contrib:0.115.1` and `prom/prometheus:v3.0.1` (plus
`grafana/tempo:2.6.1` and `grafana/grafana:11.4.0`) under its `observability` profile. AWS should
use the same pinned tags rather than picking new ones or floating on `latest`, so the two
environments cannot silently diverge in Collector component availability. Alertmanager is the one
image with no existing pin; pick and pin one.

**T001 decision (2026-08-24): `prom/alertmanager:v0.27.0`. CORRECTED to `v0.28.1` (live-AWS
execution pass, real `amtool check-config` against a real pull of each image).** The original
reasoning — "later 0.28.x lines are not required for a `webhook_configs` receiver with a static
shared-secret header" — was wrong: that receiver's custom-header support (`http_config`'s
`http_headers` field, alertmanager.yml.tftpl/data-model.md's FR-008b credential mechanism) was not
yet vendored into Alertmanager v0.27.0's build of prometheus/common's HTTPClientConfig at all —
`amtool check-config` against a real `v0.27.0` pull fails outright ("field http_headers not found
in type config.plain"), and the SAME config passes cleanly (`check-config SUCCESS`) against a real
`v0.28.1` pull. Confirmed `v0.28.1` also publishes a `linux/arm64` manifest (same verification
basis as R2's other images). Pinned explicitly (never `latest`) for the same reason every other
image in this repo's compose files is: a floating tag means the two environments (and a
developer's local box) can silently diverge in behavior on a day nobody touched this feature.

**Alternatives considered**: AWS Distro for OpenTelemetry (ADOT)'s own collector image — evaluated
as the originally-proposed choice, but it is itself a downstream rebuild of
`opentelemetry-collector-contrib` with AWS-specific exporters (X-Ray, CloudWatch EMF) added;
since this feature exports to a self-hosted Prometheus rather than any AWS telemetry service, the
plain upstream contrib image carries the same OTLP-receiver/Prometheus-exporter functionality
needed with less image surface and no AWS-specific extras this feature doesn't use.

## R3: Resource footprint vs. available capacity (live-measured)

**Decision**: Attempt to fit all three containers on the existing `t4g.small`; treat FR-012's
second Free-Tier instance as the real fallback if live measurement after deployment shows it
doesn't fit comfortably.

**Rationale — real measurement, not an estimate**: a live check against the actual running
instance (`i-0041cd4435a2889c0`, 2026-08-21, post RDS/ElastiCache cutover) shows:

```
               total        used        free      shared  buff/cache   available
Mem:           1.8Gi       1.1Gi       185Mi       3.0Mi       487Mi       490Mi
```

**~490MB available.** Typical steady-state footprints for these three components at this traffic
scale (Prometheus with a modest scrape target count and short retention, Alertmanager idle most of
the time, an OTel Collector with a single OTLP receiver + Prometheus exporter pipeline) run
roughly: Collector ~50-100MB, Prometheus ~100-200MB (grows with active series count, bounded by
FR-014's retention policy), Alertmanager ~20-50MB — combined estimate ~200-350MB. This fits within
the measured 490MB headroom, but with real slack, not a wide margin — a traffic spike or an
unexpectedly high metric-cardinality scrape target could tip it into memory pressure alongside
core-api/sandbox-worker/openfga. This is a genuine risk to re-measure post-deployment (a tasks.md
item), not a closed question — FR-012's second-instance fallback exists specifically for this.

Two adjustments from the senior design review: (a) Tempo and Grafana are **not** deployed to AWS by
this feature, so nothing beyond these three containers is drawing on that headroom; (b) the
Collector's `spanmetrics` connector (R6) keeps per-(service, route, status) histogram state in
memory and is the component most likely to move the Collector above the ~50-100MB estimate if
`http.route` cardinality is high — the `memory_limiter` processor already in the shared config is
the guard, and Collector memory is worth checking specifically, not just total free memory.

**Alternatives considered**: Skip the fit-first-then-measure approach and provision a second
instance preemptively — rejected as premature: the live 490MB figure makes a same-box fit
plausible, and a second instance is real, ongoing operational surface (even at $0 Free-Tier
compute cost) that shouldn't be added speculatively. Note also that FR-012's Free-Tier fallback
(`t2.micro`/`t3.micro`) is **x86**, not Graviton — fine for these three multi-arch images, but it
would be a second architecture in the environment.

## R4: Alertmanager's outgoing incident-trigger webhook

**Decision**: Alertmanager's `webhook_configs` receiver targets
`https://api-dev.landfalls.ai/triggers/alertmanager` (the real public API domain), authenticated
by a **per-organization shared secret presented in a custom HTTP header**, following
`apps/core-api/src/triggers/opsgenie-webhook.guard.ts` — not `pagerduty-signature.guard.ts`.

**Corrected 2026-08-21 (senior design review).** The original draft said the secret would be
"provisioned the same way other trigger secrets are (SSM `SecureString`, read by core-api at boot)
— mirrors `pagerduty-secrets.ts`". That is wrong twice over. `pagerduty-secrets.ts` reads a
per-tenant `webhookSecret` out of the tenant's own stored *integration connection* via
`ConfigStore` (feature 041's `SecretsBackend`), keyed by the `:slug` in the request path, and then
verifies an HMAC-SHA256 over the raw body. No trigger secret anywhere in this codebase is read
from SSM at boot. And Alertmanager cannot compute an HMAC, so PagerDuty's mechanism is
structurally unavailable to it.

**The applicable precedent is Opsgenie's**, which is exactly the "static custom header" shape
Alertmanager's `http_config` can produce:

- `TriggersService.issueOpsgenieWebhookSecret` mints 32 random bytes, stores only the SHA-256 hex
  digest on the organization row (`Organization.opsgenieWebhookSecretHash`), and returns the raw
  value exactly once.
- `OpsgenieWebhookGuard` reads `x-landfall-opsgenie-secret`, hashes it, and resolves the tenant
  **from the hash itself** via `resolveOrgByOpsgenieSecretHash` — a `SECURITY DEFINER` helper in
  `@landfall/persistence`, which is mandatory: a bare `organization.findFirst({...})` pre-tenant
  read matches zero rows under the FORCE-RLS `landfall_app` role and would silently reject every
  delivery.
- Every rejection returns the byte-identical, reason-free `401 {"error":"unauthorized"}`, with the
  reason going to `WebhookRejectionAudit.record(source, reason, sourceIp, metadata)`.
- The route needs no `:slug`: the secret *is* the tenant selector.

Adopting it therefore carries real work this feature owns: a Prisma migration for the new hash
column, a sibling secret-issuing method + audit action, a new `SECURITY DEFINER` resolver, and the
guard/controller pair.

**Rationale for the public target**: Per spec.md FR-008a (operator directive) — Alertmanager itself
stays internal (no inbound exposure, matching FR-001), but this is specifically about its
*outbound* call, which must exercise the same public integration surface a real external
customer's own Prometheus/Alertmanager deployment would use. An internal shortcut would only work
because this deployment happens to share a host with core-api — a real customer's monitoring stack
never would, so testing against the internal path would validate a code path no external customer
can ever actually exercise.

**Alternatives considered**: An internal docker-network address (`http://core-api:3001/triggers/...`)
— rejected per the rationale above; it's technically simpler but validates the wrong thing.

**Network feasibility of the public target (checked, with one live check still owed).** There is no
NAT-gateway problem: `deploy/aws/modules/network/main.tf`'s "no NAT Gateway anywhere" header
applies to the *private* subnets (the database). The app instance sits in the **public** subnet,
whose route table carries `0.0.0.0/0 → aws_internet_gateway.main`, with
`map_public_ip_on_launch = true`, an Elastic IP, and a security group whose egress rule is
all-protocols/all-ports to `0.0.0.0/0`. Outbound HTTPS from a container on that box is the same
path core-api already uses for Bedrock, Stripe and SMTP.

The one unproven step is that this particular call is a **hairpin**: `api-dev.landfalls.ai`
resolves (via `module.dns_record_api`) to the *same instance's own Elastic IP*, so Alertmanager
would be calling out through the IGW and back to itself. That normally works for an
IGW-attached instance in a public subnet, and inbound 443 is already open, but it is an
assumption, not a verified fact, and it is cheap to settle: `curl -sS -o /dev/null -w '%{http_code}'
https://api-dev.landfalls.ai/health` from the instance over SSM, **before** Alertmanager is
pointed at that URL. Carried into quickstart.md as an explicit gate.
**If it fails**, the fallback is *not* an internal shortcut (that would defeat FR-008a). It is a
compose `extra_hosts` entry pinning `api-dev.landfalls.ai` to the instance's private address while
keeping the URL, the TLS name, the public route and the guard identical — the same request an
external customer sends, with only DNS short-circuited. Recorded here so the fallback cannot be
silently downgraded into "just use `http://core-api:3001`".

## R5: New TriggerSource enum member

**Decision**: Add `'alertmanager'` to `TriggerSourceSchema` in `libs/contracts/src/trigger-events.ts`
as an additive `z.enum` widening. **Verified**: that enum is a real `z.enum([...])` and its own
per-member comments (on `'coralogix'`, `'github'`, `'sentry'`) explicitly document additive
widening as the established, payload-safe pattern — "widening a `z.enum` only ever admits more".

**Corrected 2026-08-21 (senior design review)**: the original draft also implied
`libs/triggers/src/types.ts`'s parallel `TriggerSource` union needs the same widening. It does
not. That union is `'datadog' | 'coralogix' | 'grafana' | 'pagerduty'` and serves feature 011's
session-authenticated `normalizeTrigger()` preview dispatcher only; the two most recently added
sources (`github`, `sentry`) both widened `TriggerSourceSchema` and left it untouched.
`trigger-events.ts`'s own doc comment says the two vocabularies genuinely disagree and that
reconciling them is story #320's job, not this feature's. Leave it alone.

**What the widening does drag in, and the draft omitted.** Adding a `TriggerSource` member is one
line; making a source actually work is not. The full set, read off the `github`/`sentry`
precedents:

- a normalizer in `apps/core-api/src/triggers/normalize.ts` producing a `NormalizedTrigger`;
- a severity mapping — a pure `alertmanagerSeverity()` in `@landfall/triggers` alongside
  `pdSeverity`/`coralogixSeverity`/`githubSeverity`/`sentrySeverity`, plus its arm in
  `apps/core-api/src/triggers/resolve.ts`. **This one is load-bearing**: `resolveSeverity()` is a
  chain of `if (trigger.source === '…')` blocks whose *fall-through is the CloudWatch branch*, so
  a new source with no arm is silently severity-resolved as a CloudWatch alarm;
- a member on `IncidentTriggeredPayloadSchema`'s `ingest` enum (`['token','session','sns',
  'pagerduty','opsgenie','github']`) and on `TriggersService`'s `IngestPath`;
- a `*-body-limit.ts` beside `pagerduty-body-limit.ts`/`opsgenie-body-limit.ts`/`github-body-limit.ts`
  **and** its registration in `apps/core-api/src/main.ts` — a route-scoped JSON parser registered
  ahead of the global 12 MB one, because a guard can only refuse bytes Express has already
  buffered;
- controller + guard + service registration in `apps/core-api/src/triggers/triggers.module.ts`
  (`controllers:` and `providers:` both);
- optionally a label in `apps/web/src/lib/alertSourceLabel.ts` (it falls back to the raw source
  string, so this is polish, not a blocker).

**Alternatives considered**: A generic `'webhook'` source with a sub-type field — rejected; every
existing source (`pagerduty`, `opsgenie`, `github`, `datadog`, ...) gets its own named enum member,
and deviating here would be inconsistent with zero benefit.

## R6: What already exists — `deploy/observability/` and the `observability` compose profile

**Finding (senior design review, 2026-08-21)**: this repo already ships a complete, working local
observability stack that the original plan proposed to build from scratch.

- `deploy/observability/otel-collector-config.yaml` — OTLP receiver on `:4317`/`:4318`,
  `memory_limiter` + `batch` processors, a **`spanmetrics` connector** emitting
  `traces_spanmetrics_calls_total` / `traces_spanmetrics_duration_milliseconds_*` keyed by
  `http.request.method` / `http.route` / `http.response.status_code`, a Prometheus exporter on
  `0.0.0.0:8889`, and a `otlp/tempo` trace exporter.
- `deploy/observability/prometheus.yml` — 15s scrape/evaluation interval, jobs for
  `otel-collector:8889`, the Collector's internal telemetry on `otel-collector:8888`, and
  Prometheus itself.
- `deploy/observability/tempo.yaml` and `deploy/observability/grafana/provisioning/*`.
- `deploy/docker/docker-compose.yml` runs `otel-collector`, `tempo`, `prometheus`, `grafana` — all
  four carrying `profiles: ["observability"]`, mounting the files above read-only.

**Decisions this forces:**

1. **Adapt, do not re-author.** The AWS Collector config is a derivative of the existing one, and
   the delta should be stated as a delta.
2. **The AWS variant must drop `otlp/tempo`.** No Tempo runs on AWS. Left in, the traces pipeline
   would retry a nonexistent `tempo:4317` — reintroducing exactly the export-retry log-spam loop
   that made someone set `OTEL_TRACES_EXPORTER=none` in the first place. On AWS the traces pipeline
   exports to `spanmetrics` only (and drops `debug`, which is local-only verbosity).
3. **`pnpm dev:up` does not start any of it.** The script is
   `docker compose -f deploy/docker/docker-compose.yml up -d` with no `--profile`. Any quickstart
   step claiming otherwise is wrong; either use `--profile observability` or make a deliberate,
   recorded decision to un-gate the profile (weigh it — four extra containers on every developer's
   machine).
4. **What is genuinely missing locally**: `alertmanager`, the FR-007 rule files, and a `core-api`
   scrape job in `prometheus.yml`.

## R7: core-api's direct Prometheus endpoint needs no new application code

**Finding**: the plan's `apps/core-api/src/observability/metrics.module.ts` +
`metrics.controller.ts` are unnecessary. Verified in the installed
`@opentelemetry/sdk-node@0.221.0`:

- `build/src/sdk.js` — when the caller passes neither `metricReaders` nor `metricReader`, the SDK
  falls back to `getMetricReadersFromEnv()`. `libs/observability/src/telemetry.ts` passes neither.
- `getMetricReadersFromEnv()` reads `OTEL_METRICS_EXPORTER` as a **comma-separated list** and
  supports `otlp`, `console`, `prometheus`, `none`; `none` short-circuits to no readers at all
  (which is why core-api emits no metrics today, and why `libs/config`'s schema comment saying the
  variable has "no functional effect" is itself now stale).
- `@opentelemetry/exporter-prometheus@0.221.0` is already a direct dependency of
  `@opentelemetry/sdk-node` and is `require`d at the top of that file — **no new package**.

So `OTEL_METRICS_EXPORTER=otlp,prometheus` satisfies FR-002's metrics half and FR-003 together.

**Two consequences that must not be glossed:**

- **The endpoint is not `core-api:3001/metrics`.** `PrometheusExporter` starts its **own** HTTP
  server; `DEFAULT_OPTIONS` is `{ port: 9464, endpoint: '/metrics' }`, overridable only via
  `OTEL_EXPORTER_PROMETHEUS_PORT` / `OTEL_EXPORTER_PROMETHEUS_HOST`. Prometheus's scrape target is
  `core-api:9464`. It is not behind Caddy and not on the Nest router.
- **`libs/config/src/config.schema.ts` must be widened.** `OTEL_METRICS_EXPORTER` is
  `z.enum(['otlp','none'])`, `validate()` **throws** on a miss, and `initTelemetry` calls
  `readTelemetryConfig()` (i.e. `validate`) from `isDisabled()`, which sits *outside* its own
  try/catch. Setting the new value without widening the schema is a core-api boot crash, not a
  no-op.

**Alternative considered**: a hand-written NestJS `/metrics` controller on port 3001 backed by an
explicit `PrometheusExporter` — rejected. It is strictly more code for a strictly less standard
result, and it would put a metrics endpoint on the port Caddy proxies to the public internet.

## R8: Delivering the three config files to the instance

**Finding**: the plan named three new `.tftpl` templates and never said how their rendered output
reaches the box. The real mechanism, from `deploy/aws/modules/app_instance/main.tf`:

- `local.docker_compose_rendered` and `local.caddyfile_rendered` are each stored in **one**
  `aws_ssm_parameter` (`/landfall-compose/${environment}/docker-compose-yml` and `…/caddyfile`),
  `tier = "Advanced"` — a hard **8192-character** ceiling with no larger tier.
- Both have whole-line comments stripped at render time
  (`replace(..., "/(?m)^[ \\t]*#.*\\n/", "")`) *specifically* because the fully-commented compose
  file rendered to 10162 chars and failed the apply outright.
- `null_resource.redeploy_compose` pulls them with `aws ssm get-parameter … > docker-compose.yml`
  / `> Caddyfile` inside the SSM Run Command it sends, and `user_data.sh.tftpl` does the same on
  first boot.
- The parameters deliberately live under `/landfall-compose/*`, **not** `/landfall/${environment}/*`
  — user_data does a recursive `get-parameters-by-path` over the latter to build `.env`, and a
  large multi-line blob there corrupts `.env` parsing.

**Decision**: each new config file gets its own `aws_ssm_parameter` under `/landfall-compose/…`,
its own fetch line in **both** `redeploy_compose` and `user_data.sh.tftpl`, the same
comment-stripping treatment, and a rendered size kept under 8192 characters. Prometheus's alerting
rules should be one file, not one per rule, for the same reason.

**Headroom check**: the compose template renders to at most ~4.2 KB after comment-stripping with
every conditional block enabled (dev disables the `containerized_db`, `use_managed_cache` and
`deploy_keycloak` blocks, so it is smaller still). Three service blocks plus a volume is well
inside the remaining ~4 KB — but it is not unlimited, and it is why the config bodies must be
separate parameters rather than inlined into the compose file.

## R9: How the signals source actually gets registered

**Finding**: the draft's "registered with the existing `PluginRegistry.register()` at core-api
boot" is not how this works. `TenantPluginRegistry` (feature 046) is what is bound to the
`PluginRegistry` DI token, and it deliberately **throws** from `list()` and `get()` — telemetry
sources are per organization, resolved on demand from stored connections.

The real chain, for every existing source:

1. `TenantCredentialResolver.configuredConnections(tenantId)` reads the org's stored connections
   through `ConfigStore` (inside `withTenant`, so RLS applies).
2. `SOURCE_TO_INTEGRATION` maps a signals source name to the stored integration id. Its own
   comment: "a source absent from it is not a telemetry source an organization can configure, and
   is therefore never offered."
3. `TenantCredentialResolver.buildRegistry()` has a per-source arm that turns that connection's
   config into `createPluginRegistry({ <source>: {...} })` — a registry serving exactly one source.
4. `createPluginRegistry` (`libs/signals/src/proxy/proxy.ts`) is the only place
   `registry.register(new XPlugin(...))` is ever called.

So the wiring points are the five listed in spec.md FR-006, plus an `IntegrationAdapter` so a
connection can exist at all. Registering a plugin without the adapter produces a source no
organization can ever configure, and therefore one that is never offered.

**Also verified (and unchanged)**: `SourcePlugin` really is
`{ readonly source: string; operations(): OperationDescriptor[]; invoke(operation, params, ctx):
Promise<RawResult> }`, and raw passthrough via `rawResult()` with no cross-provider normalization
really is the contract every existing plugin follows.

## R10: What the agent-facing "catalog" actually is

**Finding**: `get_signal_catalog` and `query_signals` — named in spec.md, plan.md, the contracts
and quickstart — **do not exist in this repository**. `grep` over `apps/` and `libs/` returns
nothing for either. They appear only as informal prose in `CLAUDE.md` and the constitution's
wording ("the signal/plugin catalog an agent enumerates at runtime"), which describes the
mechanism, not a tool name.

The real mechanism, end to end:

- `SignalsService.listPlugins` → `TenantPluginRegistry.listFor(tenantId)` → `ConnectedPlugin[]`
  (source, operations, connectionId, label, optional contextHint).
- `apps/core-api/src/diagnosis/opening-context.ts` folds that into the agent's opening prompt and
  computes `ctx.scope.resources` via `deriveLiveResources` /
  `widenResourcesForConfiguredSources`, which grants **one generic `${source}/query` slot per
  configured source**. Its own docstring: "a newly added `SourcePlugin` becomes reachable with zero
  changes here".
- The agent's tools are `discover_metrics` (hardcoded to operation `listMetrics`),
  `discover_log_groups` (hardcoded to `describeLogGroups`) and the generic `query_metric`
  (`source` + `operation` + `resource` + free-form `params`), in
  `libs/diagnosis-agent/src/tools.mjs`.
- `libs/diagnosis-agent/src/guards.mjs` gates every read: `pairedCapability` requires the named
  source to advertise the named operation, and `inScope` additionally requires
  `ctx.scope.resources.includes(resource)`.

**Consequence for this feature's plugin**: PromQL reads land through `query_metric` with
`resource: 'prometheus/query'` and whatever operation names the plugin advertises. If the plugin
also wants to be reachable from `discover_metrics`, it must advertise an operation literally named
`listMetrics` — a naming choice worth making deliberately (e.g. a `listMetrics` operation backed by
Prometheus's `/api/v1/label/__name__/values`) rather than discovering later that the discovery tool
never applied to it.

## T062: the local `observability` profile-gate decision (resolved 2026-08-24)

**Decision**: leave `otel-collector`/`prometheus`/`alertmanager`/`tempo`/`grafana` behind the
existing `observability` compose profile. `pnpm dev:up` continues to start none of them; a
developer who wants this feature's local stack running runs
`docker compose -f deploy/docker/docker-compose.yml --profile observability up -d` explicitly, per
quickstart.md's own step 1.

**Rationale**: plan.md's "Deferred, with reason" framed this as a genuine fork with no obvious
default, and asked for it to be weighed rather than picked silently. Weighed:

- Un-gating adds **five** containers (not three — Tempo and Grafana already ride the same
  profile) to every `pnpm dev:up` on every developer's machine, most of whom are not working on
  this feature and get no benefit from the extra RAM/CPU/startup-time cost on every single `dev:up`
  from now on.
- The local-runnability requirement this decision serves (constitution v1.4.0 / FR-016) is already
  satisfied by the profile existing and being documented — it does not require the profile to be
  the *default*, only that a local developer CAN run the full stack without AWS. quickstart.md's
  step 1 already makes the explicit command the first documented step, so it is not "one forgotten
  flag away from unused" in practice — it is the FIRST thing quickstart.md says to run.
- Nothing about this feature's own local verification path depends on the profile being
  ungated: T010/T055's local config changes work identically whether the profile is opt-in or
  default-on, since compose profiles only gate *whether a service starts*, not how it is configured.

**Alternative considered**: un-gate the profile so `pnpm dev:up` alone starts everything —
rejected as the wrong default cost/benefit trade for a repo-wide script every contributor runs,
for a stack most feature work never touches. Revisit if local observability tooling becomes a
routine part of most contributors' daily workflow rather than this one feature's own verification
path.
