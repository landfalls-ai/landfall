# Implementation Plan: OpenTelemetry Collector + Prometheus Integration

**Branch**: `20260824-otel-collector` | **Date**: 2026-08-21 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260824-otel-collector/spec.md`

> **Reviewed and corrected 2026-08-21** under the constitution v1.3.0 mandatory senior design
> review. Every reuse/mechanism claim below was checked against the live source. Ten claims were
> wrong and are corrected in place; see research.md's revision note and R6–R10 for the evidence.
> The corrections that change *work*, not just wording: core-api emits no metrics today (only
> spans); the direct Prometheus endpoint needs no new NestJS code but does need a config-schema
> widening; a local Collector+Prometheus+Tempo+Grafana stack already exists and must be adapted
> rather than re-authored; the trigger webhook's credential model is Opsgenie's (Prisma migration
> included), not an SSM secret; there is no generic cross-source dedup to inherit; the signals
> plugin needs six wiring points including an integration adapter, not one `register()` call; and
> the config files need their own SSM-parameter delivery path.

## Summary

core-api already records OTel spans via its SDK but exports them nowhere
(`OTEL_TRACES_EXPORTER=none`), and produces **no metrics at all** — `telemetry.ts` constructs no
metric reader, so `OTEL_METRICS_EXPORTER=none` disables something that was never running. This
feature stands up a self-hosted
OpenTelemetry Collector, Prometheus, and Alertmanager as containers on the existing dev app
instance, gives core-api both an OTLP push path (to the Collector) and its own direct
Prometheus-scrape endpoint — both via the OTel SDK's own env-driven exporter configuration, with
no new NestJS code — registers Prometheus as a queryable per-organization `@landfall/signals`
source, and wires Alertmanager into the existing trigger pipeline (`TriggersService`'s shared
`ingest()` core, with a new `TriggerSourceSchema` member) so it can open incidents — calling out to
the environment's real public API domain, exercising
the same integration surface an external customer's own Prometheus/Alertmanager deployment would
use. Self-hosted (not AWS Managed Prometheus/Grafana) specifically for cost: this environment
runs under a $200/year combined AWS budget with ~$182 left for the year as of this feature's
creation.

## Technical Context

**Language/Version**: TypeScript (NestJS, matching the existing core-api/libs conventions); the
Collector/Prometheus/Alertmanager themselves are pre-built Go binaries run as containers — no
application code written for them, only their configuration.
**Primary Dependencies**: **no new npm package.** `@opentelemetry/exporter-prometheus@0.221.0` is
already a dependency of `@opentelemetry/sdk-node`, which `libs/observability` depends on, and
`NodeSDK` instantiates it from `OTEL_METRICS_EXPORTER` without any import of ours (research.md R7).
Container images: `otel/opentelemetry-collector-contrib:0.115.1` and `prom/prometheus:v3.0.1` —
the **same tags `deploy/docker/docker-compose.yml` already pins** — plus a newly pinned
`prom/alertmanager`. All publish `linux/arm64` builds, matching this instance's Graviton/t4g
architecture (same verification already done for `valkey/valkey`/`pgvector/pgvector` elsewhere in
this repo's compose files).
**Storage**: Prometheus's own local TSDB, a docker named volume on the instance's root disk
(ephemeral, matching this environment's existing Postgres/Redis-before-RDS posture), bounded by a
short retention window (data-model.md). No new Postgres/Redis usage — this data never becomes
Landfall's own tenant data model.
**Testing**: Jest unit tests for the Alertmanager webhook controller/guard, mirroring
`apps/core-api/src/triggers/opsgenie-webhook.guard.spec.ts` + `opsgenie-webhook.controller.spec.ts`
(the applicable precedent — see research.md R4 — not `pagerduty-webhook.spec.ts`, whose subject is
HMAC verification this route does not perform); a unit test for the new normalizer and its
`resolve.ts` severity arm (asserting it does **not** fall through to the CloudWatch branch); a
plugin test mirroring the existing per-plugin shape; and a schema test that
`OTEL_METRICS_EXPORTER=otlp,prometheus` passes `validate()` rather than throwing.
**Target Platform**: Linux containers (arm64/Graviton) on the existing dev EC2 app instance
(`t4g.small`) via docker-compose. Local parity is largely **already present**:
`deploy/docker/docker-compose.yml` runs `otel-collector`/`tempo`/`prometheus`/`grafana` behind the
`observability` compose profile against `deploy/observability/*` (research.md R6); the gap is
`alertmanager`, the alert rules, a `core-api` scrape job, and the fact that `pnpm dev:up` passes no
`--profile` and so starts none of them.
**Project Type**: Extension of the existing NestJS monorepo (`apps/core-api`, `apps/docs`,
`apps/web`, `libs/signals`, `libs/integrations`, `libs/triggers`, `libs/contracts`, `libs/config`,
`libs/observability`, `libs/persistence`) + Terraform (`deploy/aws/modules/app_instance`) +
the existing `deploy/observability` configs and `deploy/docker/docker-compose.yml`.
**Performance Goals**: Dev-scale only — a 15-30s Prometheus scrape interval is more than
sufficient; no throughput target beyond "doesn't fall behind the box's own request volume."
**Constraints**:
- Must fit within the RAM the 2026-08-21 RDS/ElastiCache cutover freed on the existing `t4g.small`
  (2GB total) if at all possible.
- **Not externally reachable — by absence of a port mapping and absence of a Caddy route, and by
  nothing else.** The earlier phrasing ("no public IP, security-group-scoped exactly like the
  `database`/`cache` groups") described a mechanism this deployment does not have: the app instance
  is in the **public** subnet with `map_public_ip_on_launch = true` and an Elastic IP, its SG
  allows 80/443 from `0.0.0.0/0` with unrestricted egress, and containers on it have no SG of their
  own. Only `caddy` declares `ports:`; the new three must not.
- Rendered config must respect the **8192-character per-SSM-parameter ceiling** that already
  forces comment-stripping on the compose file and Caddyfile (research.md R8).
- Adds no more than ~$5/month to AWS spend.
- Alertmanager's *outbound* webhook call must target the public API domain
  (`https://api-dev.landfalls.ai/triggers/...`), never an internal shortcut (spec.md FR-008a).
  Egress is unrestricted and routed via the IGW, so this is feasible; the one unproven step is the
  hairpin back to the instance's own Elastic IP, gated by an explicit pre-flight check
  (research.md R4, quickstart.md).
**Scale/Scope**: Single dev environment, self-monitoring Landfall's own service behavior — not
itself customer incident data, but built as the same reusable pattern a customer's own
Prometheus/Alertmanager/Grafana would use to connect to Landfall.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **Principle I (Buy/Adopt Over Build)** — PASS. The constitution's own "Platform Constraints &
  Standards" section already names "self-observability via OpenTelemetry + Prometheus/Grafana" as
  the adopted stack. This feature is the first real implementation of a decision the constitution
  already made, not a new buy-vs-build debate — research.md still records why *self-hosted*
  specifically (vs. AWS Managed Prometheus/Grafana) was chosen: cost, per the operator's own
  cost-comparison discussion that prompted this feature.
- **Principle II (Security & Multi-Tenant Isolation)** — PASS with a carried requirement: this
  stack holds no tenant/customer data (it observes Landfall's own service behavior), but the
  Alertmanager webhook endpoint (FR-008a/FR-008b) MUST go through the same authenticated-webhook-
  guard pattern every other trigger source already uses — specifically
  `apps/core-api/src/triggers/opsgenie-webhook.guard.ts`'s per-organization shared-secret-hash
  model, which is the only existing pattern a static-header caller like Alertmanager can satisfy
  (research.md R4). That model's non-negotiable properties come with it: a uniform, reason-free
  `401` for every rejection cause (so the endpoint is not an organization-enumeration oracle),
  fail-closed on an unissued secret, the reason to `WebhookRejectionAudit` and never to the wire,
  and the by-hash tenant lookup through a `SECURITY DEFINER` resolver (a bare pre-tenant read
  matches zero rows under FORCE RLS). Carried into contracts/.
- **Principle III (Scale & Statelessness)** — Prometheus is inherently stateful (a local TSDB) —
  an accepted, existing-pattern exception (RDS/ElastiCache are also single-instance, no-HA, by
  the same disposable-dev-environment reasoning already applied elsewhere in this repo), not a new
  violation. Single dev-environment scope only; not a claim this scales beyond one instance.
- **Principle IV (Event-Sourced Truth & Auditability)** — PASS. Alertmanager only ever *opens* an
  incident through the existing shared trigger pipeline (`TriggersService`'s `ingest()` core), which already produces the
  timeline event + provenance; no new audit mechanism needed.
- **Principle V (Human-in-the-Loop)** — PASS. This feature performs no remediation — it only
  raises a trigger (matching PagerDuty/Opsgenie/AWS SNS's existing triggers), which is
  read/observe/notify, not a state-changing action requiring an approval gate.
- **Principle VI (Monorepo & NestJS)** — PASS. All application code lands inside the existing
  monorepo's established libs (`libs/signals`, `libs/integrations`, `libs/triggers`,
  `libs/contracts`, `libs/config`, `libs/persistence`) and `apps/core-api`, no new service/repo.
- **Principle VII (SDD, Test-Backed)** — PASS. spec.md's FRs are testable; this plan carries
  concrete test-file placements (Technical Context above).
- **Integration requirements (v1.2.0/v1.4.0), all five parts** — *re-assessed during the senior
  design review; three of the five had been marked "✓ planned" on the strength of a claim that
  does not hold against the source:*
  1. **Docs page** — spec.md FR-009. ⚠ was under-specified. The pattern is real, but it is **four**
     wiring points, not one: page component under `apps/docs/src/pages/integrations/` (`.tsx` —
     every sibling is `.tsx` and there is no MDX pipeline, so the plan's "or .mdx" is dropped), a
     `PAGES` entry in `apps/docs/src/nav.ts` (which single-handedly drives the sidebar, route
     table, prev/next order, per-page `<head>` metadata and the generated sitemap), a route in
     `apps/docs/src/App.tsx`, and a card in `apps/docs/src/pages/DocsIndex.tsx`. Constitution item 1
     also requires **annotated screenshots**, which the previous FR-009 did not ask for.
  2. **Dynamic agent access** — spec.md FR-006. ⚠ the cited mechanism was wrong. It is **not**
     `PluginRegistry.register()` at core-api boot: `TenantPluginRegistry` is what is bound to that
     DI token and deliberately **throws** from `list()`/`get()`, because telemetry sources are per
     organization (feature 046). The real chain is `ConfigStore` → `SOURCE_TO_INTEGRATION` →
     `TenantCredentialResolver.buildRegistry()` → `createPluginRegistry()` (research.md R9), and it
     additionally needs an `IntegrationAdapter` so a connection can exist at all. Six wiring
     points, enumerated in FR-006. The "zero agent-side special-casing" claim itself **holds**, and
     genuinely structurally: `opening-context.ts` grants a `${source}/query` scope slot per
     configured source with no per-provider code (research.md R10).
  3. **Incident triggering** — spec.md FR-008/FR-008a/FR-008b. ⚠ the "three-file shape" was right
     but radically incomplete, and the credential model was wrong. `TriggerSourceSchema` widening
     is confirmed correct and additive; `libs/triggers/src/types.ts` does **not** need touching
     (research.md R5). Beyond controller/guard/service this needs a normalizer, a severity mapper
     plus a `resolve.ts` arm (**without which severity silently falls through to the CloudWatch
     branch**), an `ingest`/`IngestPath` enum member, a route-scoped body-limit file plus its
     registration in `apps/core-api/src/main.ts`, module registration in both `controllers:` and
     `providers:`, a Prisma migration for the secret hash, a secret-issuing method, and a
     `SECURITY DEFINER` by-hash resolver. Constitution item 3 additionally requires its **own page
     under the docs site's "Triggering integrations" section** (`apps/docs/src/pages/triggering/`,
     alongside the existing `Github.tsx`/`Sentry.tsx`) — now FR-009a; the previous plan folded this
     into the setup page, which the constitution explicitly does not accept.
  4. **Architecture page** — spec.md FR-010, updating `apps/docs/src/pages/architecture/Integrations.tsx`.
     ✓ confirmed real and unchanged; that page already carries a per-source table and a triggering
     section to extend.
  5. **Local runnability** — spec.md FR-016. ⚠ "trivially satisfied" was right for the wrong
     reason. The Collector and Prometheus containers are **already in**
     `deploy/docker/docker-compose.yml` behind `profiles: ["observability"]`, mounting
     `deploy/observability/*` (research.md R6). Nothing needs adding for those two; what needs
     adding is `alertmanager`, the FR-007 rule files, and a `core-api` scrape job — plus a decision
     about the profile gate, since `pnpm dev:up` passes no `--profile` and therefore starts none of
     it today.
- **Mandatory senior design review (v1.3.0)**: **RUN 2026-08-21**; findings applied in place across
  spec.md / plan.md / research.md / data-model.md / contracts/ / quickstart.md. Two items are
  deliberately deferred rather than resolved on paper — see "Deferred, with reason" below.

**Result**: No Complexity Tracking entries needed — every principle either passes cleanly or
carries an already-precedented, non-novel exception (Prometheus's local TSDB statefulness, matching
RDS/ElastiCache's own single-instance posture).

## Deferred, with reason (senior design review, 2026-08-21)

- **The hairpin in FR-008a is unverified.** Alertmanager calling `https://api-dev.landfalls.ai`
  from the same instance that serves it means egressing through the IGW and returning to the
  instance's own Elastic IP. Every element of the path is confirmed permissive (public subnet,
  `0.0.0.0/0 → igw` route, unrestricted egress, 443 open inbound) and this normally works, but it
  is an assumption. Deferred to **one live check before the Alertmanager receiver is pointed
  anywhere** (quickstart.md, AWS step 0), with a recorded fallback (`extra_hosts` pinning the
  public hostname to the private address — same URL, same TLS name, same public route, same guard;
  only DNS short-circuited) so the fallback cannot silently decay into an internal shortcut.
- **The local profile-gate decision (FR-016)** is a genuine DX fork with no obvious default:
  un-gating adds four containers to every `pnpm dev:up` on every developer machine; leaving it
  gated leaves the constitution's local-runnability path one forgotten flag away from unused.
  Left for `/speckit-tasks` to surface as an explicit decision rather than silently picked here.

## Project Structure

### Documentation (this feature)

```text
specs/20260824-otel-collector/
├── plan.md                          # This file
├── research.md                      # Phase 0 output
├── data-model.md                    # Phase 1 output
├── quickstart.md                    # Phase 1 output
├── checklists/                      # Phase 1 output
├── contracts/                       # Phase 1 output
│   ├── alertmanager-webhook.md
│   └── prometheus-signal-plugin.md
└── tasks.md                         # Phase 2 output (/speckit-tasks — not created by this command)
```

### Source Code (repository root)

Every path below was checked to exist (or to be genuinely new) during the senior design review.

```text
# ---- Infrastructure (AWS) ----
deploy/aws/modules/app_instance/templates/docker-compose.yml.tftpl
    # ADD otel-collector, prometheus, alertmanager service blocks. NO `ports:` on any of them
    # (only caddy publishes host ports) and no Caddy route — that absence IS the isolation.
    # Add named volumes for Prometheus/Alertmanager data. Keep whole-line comments terse: this
    # file is comment-stripped at render time and capped at 8192 chars in one SSM parameter.
    # ALSO: change core-api's OTEL_* env here (this is where the `none` values actually live).
deploy/aws/modules/app_instance/templates/
  otel-collector-config.yaml.tftpl    # NEW — DERIVED from deploy/observability/otel-collector-config.yaml
                                      # minus the `otlp/tempo` exporter and `debug` (no Tempo on AWS);
                                      # keeps the spanmetrics connector + prometheus exporter :8889
  prometheus.yml.tftpl                # NEW — DERIVED from deploy/observability/prometheus.yml,
                                      # + a core-api:9464 job, + rule_files, + alerting/alertmanager
  prometheus-rules.yml.tftpl          # NEW — FR-007 rules, ONE file (SSM parameter budget)
  alertmanager.yml.tftpl              # NEW — webhook_configs -> https://api-dev.landfalls.ai/... ,
                                      # http_config carrying the shared-secret header
deploy/aws/modules/app_instance/main.tf
    # NEW: one `aws_ssm_parameter` per config file under /landfall-compose/${environment}/*,
    # each comment-stripped and under 8192 chars; add each to null_resource.redeploy_compose's
    # `depends_on` and to its SSM command's `aws ssm get-parameter ... > <file>` lines; add a
    # sha256 trigger per file so a config-only change actually redeploys.
deploy/aws/modules/app_instance/templates/user_data.sh.tftpl
    # NEW: the same fetch lines, for first boot (the redeploy provisioner covers steady state only)
deploy/aws/envs/dev/main.tf
    # wire any new module variables (e.g. the public API URL Alertmanager posts to); the
    # webhook shared secret rides module.secrets like every other SSM-delivered value

# ---- Local dev (mostly already present — see research.md R6) ----
deploy/observability/prometheus.yml       # UPDATED — core-api scrape job, rule_files, alerting
deploy/observability/prometheus-rules.yml # NEW — the same FR-007 rules, local copy
deploy/observability/alertmanager.yml     # NEW
deploy/docker/docker-compose.yml          # ADD the alertmanager service; decide the `observability`
                                          # profile question (see "Deferred, with reason")
# NOT NEW: otel-collector / prometheus / tempo / grafana service blocks and
# deploy/observability/otel-collector-config.yaml already exist.

# ---- core-api: metrics export (no new NestJS code — research.md R7) ----
libs/config/src/config.schema.ts
    # OTEL_METRICS_EXPORTER: widen z.enum(['otlp','none']) to admit 'otlp,prometheus';
    # correct the stale "no functional effect today" comment. REQUIRED: validate() throws,
    # and initTelemetry calls it outside its own try/catch -> unwidened means a boot crash.
libs/observability/src/telemetry.ts
    # comment-only: record that metric readers come from OTEL_METRICS_EXPORTER via NodeSDK's
    # own env path, and that the Prometheus exporter serves :9464 on its OWN http server.
# NO apps/core-api/src/observability/metrics.module.ts — that plan entry is withdrawn.

# ---- core-api: the Alertmanager trigger source ----
apps/core-api/src/triggers/
  alertmanager-webhook.controller.ts        # NEW — mirrors opsgenie-webhook.controller.ts
                                            # (every authenticated answer 2xx; guard resolves the org)
  alertmanager-webhook.guard.ts             # NEW — mirrors opsgenie-webhook.guard.ts
                                            # (header -> sha256 -> SECURITY DEFINER by-hash lookup;
                                            #  uniform reason-free 401; fail closed)
  alertmanager.service.ts                   # NEW — open-or-attach, then TriggersService.ingestAlertmanager
  alertmanager-body-limit.ts                # NEW — mirrors opsgenie-body-limit.ts
  normalize.ts                              # UPDATED — normalizeAlertmanager()
  resolve.ts                                # UPDATED — an `alertmanager` severity arm.
                                            # MANDATORY: the fall-through is the CloudWatch branch.
  triggers.service.ts                       # UPDATED — ingestAlertmanager() + IngestPath member
  triggers.module.ts                        # UPDATED — controller in `controllers:`, guard/service
                                            # in `providers:`
  alertmanager-webhook.guard.spec.ts        # NEW
  alertmanager-webhook.controller.spec.ts   # NEW
apps/core-api/src/main.ts                   # UPDATED — register the route-scoped body parser
libs/triggers/src/alertmanager.ts           # NEW — pure normalize + alertmanagerSeverity()
libs/triggers/src/index.ts                  # UPDATED — export it
libs/contracts/src/trigger-events.ts        # UPDATED — 'alertmanager' on TriggerSourceSchema AND on
                                            # IncidentTriggeredPayloadSchema.ingest
                                            # (libs/triggers/src/types.ts is NOT touched — R5)
libs/persistence/                           # UPDATED — Prisma migration for the webhook secret hash
                                            # column + a SECURITY DEFINER by-hash resolver
apps/web/src/lib/alertSourceLabel.ts        # UPDATED (optional — has a graceful raw-string fallback)

# ---- Prometheus as a signals source (six wiring points — research.md R9) ----
libs/signals/src/plugins/prometheus/prometheus.plugin.ts   # NEW — SourcePlugin
libs/signals/src/plugins/prometheus/prometheus.plugin.spec.ts # NEW
libs/signals/src/plugins/index.ts                          # UPDATED — export it
libs/signals/src/proxy/proxy.ts                            # UPDATED — SignalsProxyConfig.prometheus
                                                           # + the createPluginRegistry arm
libs/integrations/src/prometheus-adapter.ts                # NEW — IntegrationAdapter (baseUrl +
                                                           # optional auth) with verify()
libs/integrations/src/index.ts                             # UPDATED — export it
apps/core-api/src/integrations/integrations.service.ts     # UPDATED — .register(new PrometheusIntegrationAdapter())
                                                           # (+ VERIFY_BEFORE_SAVE if verify() is cheap)
apps/core-api/src/signals/tenant-credential-resolver.ts    # UPDATED — SOURCE_TO_INTEGRATION entry
                                                           # + a buildRegistry() arm
apps/web/src/lib/sourceMeta.ts                             # UPDATED (optional — graceful fallback)

# ---- Docs (four wiring points each — FR-009 / FR-009a / FR-010) ----
apps/docs/src/pages/integrations/OtelPrometheus.tsx   # NEW setup guide, WITH annotated screenshots
apps/docs/src/pages/triggering/Alertmanager.tsx       # NEW — constitution item 3's own subsection
apps/docs/src/nav.ts                                  # UPDATED — a PAGES entry per new page
apps/docs/src/App.tsx                                 # UPDATED — a route per new page
apps/docs/src/pages/DocsIndex.tsx                     # UPDATED — a card per new page
apps/docs/src/pages/architecture/Integrations.tsx     # UPDATED, not forked
```

**Structure Decision**: No new app/service — this extends `apps/core-api`, `libs/signals`,
`libs/integrations`, `libs/contracts`, `libs/config`, `libs/persistence`, `apps/docs`, and the
existing `deploy/aws` Terraform + `deploy/observability` configs, following each area's own
established per-provider file shape rather than inventing a new pattern. The precedents actually
followed are `opsgenie` (webhook trigger with a static shared-secret header) and
`sentry`/`coralogix` (the most recent signals-source additions), both read end to end during the
senior design review — not `pagerduty`, whose HMAC signature model this route cannot use.

## Complexity Tracking

*No entries — see Constitution Check above; no principle violation requires justification.*
