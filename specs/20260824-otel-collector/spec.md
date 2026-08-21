# Feature Specification: OpenTelemetry Collector + Prometheus Integration

**Feature Branch**: `20260824-otel-collector`
**Created**: 2026-08-21
**Status**: Draft
**Input**: User description: "Self-hosted OpenTelemetry Collector for Landfall's own dev environment observability. Deploy AWS Distro for OpenTelemetry (ADOT) as a container on the existing dev app instance (t4g.small), reachable only inside the VPC (no public exposure, no Caddy route). core-api already emits OTel spans/metrics via the SDK but currently exports nowhere (OTEL_TRACES_EXPORTER=none, OTEL_METRICS_EXPORTER=none in envs/dev/main.tf) — this collector becomes that destination." Expanded per operator follow-up (2026-08-21): core-api should gain BOTH an OTLP push-export to the Collector AND its own direct Prometheus-format metrics endpoint; the Collector, Prometheus, and Prometheus's own Alertmanager should all be installed and wired together in this same feature rather than split across separate ones, since Prometheus is the Collector's actual reason for existing (without it, the Collector has nowhere real to send data) and Alertmanager is Prometheus's own alerting companion needed for this feature's incident-triggering requirement.

**Two corrections to that input, made during the mandatory senior design review (2026-08-21) and
verified against the live source — the requirements below reflect the corrected picture:**

1. `OTEL_TRACES_EXPORTER=none` / `OTEL_METRICS_EXPORTER=none` are set in
   `deploy/aws/modules/app_instance/templates/docker-compose.yml.tftpl` (core-api's `environment:`
   block), **not** in `deploy/aws/envs/dev/main.tf` — that file only carries a comment referring to
   them.
2. core-api emits **traces only**, not metrics. `libs/observability/src/telemetry.ts` constructs a
   `NodeSDK` with a trace exporter and instrumentations and **no metric reader at all**; with
   `OTEL_METRICS_EXPORTER=none` no `MeterProvider` is ever registered, so no metric is produced
   anywhere in the process. `libs/config/src/config.schema.ts`'s own comment on that variable says
   as much ("`telemetry.ts` never constructs a metric reader, so this has NO functional effect
   today"). Spans, by contrast, really are recorded today (the `'none'` branch omits the exporter
   while leaving the SDK running, which is what keeps `traceId`/`spanId` on every log line). So
   this feature does not merely re-route existing metrics — it is what makes core-api emit metrics
   at all.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Application telemetry stops being silently discarded (Priority: P1)

Today, core-api's OpenTelemetry SDK records a real span tree on every request but exports it nowhere (`OTEL_TRACES_EXPORTER=none`), and produces no metrics at all (no metric reader is ever constructed, so `OTEL_METRICS_EXPORTER=none` has nothing to disable). As the platform operator, I want request-level telemetry actually captured and durably stored so it exists somewhere useful, instead of being discarded — or never produced — before anyone can use it.

**Why this priority**: Nothing else in this feature has anything to work with until telemetry is actually flowing end to end, from core-api through the Collector into Prometheus.

**Independent Test**: Set `OTEL_TRACES_EXPORTER=otlp` and `OTEL_METRICS_EXPORTER=otlp,prometheus`, make a batch of real requests against dev, and confirm the data is queryable in Prometheus by the end of the next scrape interval — from both the Collector's `:8889` republished series and core-api's own exporter on `:9464` (the OpenTelemetry `PrometheusExporter`'s own HTTP server, not a route on the Nest app's port 3001).

**Acceptance Scenarios**:

1. **Given** the Collector is running and core-api is configured to export to it via OTLP, **When** a request is made against dev, **Then** the Collector's receiver-accepted counters increase within a few seconds.
2. **Given** core-api's own direct Prometheus-format metrics endpoint is enabled, **When** Prometheus scrapes it, **Then** the scrape succeeds and the resulting series are queryable in Prometheus.
3. **Given** the Collector's own Prometheus-exporter endpoint is enabled, **When** Prometheus scrapes it, **Then** metrics that arrived via OTLP from core-api — including the RED metrics the Collector's `spanmetrics` connector derives from core-api's spans — are queryable in Prometheus.
4. **Given** any of the three components (core-api's OTel SDK, the Collector, Prometheus) restarts, **When** it comes back up, **Then** the pipeline resumes without manual intervention.

**What is deliberately NOT delivered here**: no trace *store*. Prometheus stores time series, not spans, and no Tempo (or other trace backend) is deployed to AWS by this feature — `deploy/docker/docker-compose.yml`'s local `observability` profile already runs one, AWS does not. Spans exported over OTLP are therefore consumed on AWS by the Collector's `spanmetrics` connector and survive only as derived metrics (`traces_spanmetrics_calls_total`, `traces_spanmetrics_duration_milliseconds_*`, keyed by service/route/status). Individual span lookup on AWS is a later feature.

---

### User Story 2 - An investigator can pull captured telemetry the same way they pull any other signal (Priority: P1)

As a human investigator or Beacon (the automated diagnosis agent), I want the captured metrics available through the exact same dynamic capability mechanism already used for CloudWatch, Datadog, Coralogix, GitHub and Sentry — not a bespoke tool bolted on separately — so investigating with this new signal requires zero new agent-side logic. Because Prometheus ships in this same feature (not a later one), this is real query value from day one, not a placeholder.

**The real mechanism** (verified against the live source during the senior design review — the tool names `get_signal_catalog`/`query_signals` used in earlier drafts of this spec **do not exist anywhere in this repo**): an organization's configured telemetry connections are enumerated by `TenantPluginRegistry.listFor(tenantId)` (`apps/core-api/src/signals/tenant-plugin-registry.ts`, reached through `SignalsService.listPlugins`); `apps/core-api/src/diagnosis/opening-context.ts` folds that capability list into the agent's opening prompt and widens `ctx.scope.resources` with one generic `${source}/query` slot per configured source (`widenResourcesForConfiguredSources` / `deriveLiveResources`); the agent then reads through the generic `query_metric` tool (`libs/diagnosis-agent/src/tools.mjs`), gated by `libs/diagnosis-agent/src/guards.mjs`'s `pairedCapability`/`inScope`. A newly registered `SourcePlugin` becomes reachable with no change to any of those files — that is exactly what "zero agent-side special-casing" means here.

**Why this priority**: Raised to P1 (from the original standalone Collector spec's P2) precisely because Prometheus is now bundled into this feature — there is no more "ships later" deferral to justify a lower priority.

**Independent Test**: Configure a Prometheus connection for the dev organization, confirm the source appears in that organization's capability listing (`SignalsService.listPlugins`), then run a real or simulated incident and confirm Beacon reaches it via `query_metric` with `source: 'prometheus'` and `resource: 'prometheus/query'`, with no special-cased code path in the agent.

**Acceptance Scenarios**:

1. **Given** telemetry has been flowing for at least a few minutes and the dev organization has a configured Prometheus connection, **When** its capability listing is enumerated, **Then** the Prometheus source is listed alongside the existing CloudWatch/Datadog entries, with its own advertised operations.
2. **Given** an open incident with a known time window, **When** the agent issues `query_metric` against `source: 'prometheus'` / `resource: 'prometheus/query'` with a range query for that window, **Then** it returns Prometheus's raw response for that window.

---

### User Story 3 - Prometheus alerting opens incidents automatically (Priority: P2)

As the operator, I want Prometheus's own alerting — via Alertmanager, evaluating rules against the real metrics now flowing through this pipeline — to open a new Landfall incident when something crosses a real threshold (elevated error rate, degraded latency, or the observability pipeline itself failing), through the existing shared trigger pipeline (`TriggersService`'s `ingest()` core), exactly like every other connected alerting source.

**Why this priority**: Depends on User Stories 1 and 2 already delivering real, queryable metrics — Alertmanager needs real Prometheus alerting rules to evaluate, which needs real data flowing first.

**Independent Test**: Deliberately trigger a condition that crosses a defined Prometheus alerting rule (e.g., stop the Collector to trigger a pipeline-health rule, or synthetically elevate an error rate) and confirm a new incident opens through the existing trigger pipeline within the target window.

**Acceptance Scenarios**:

1. **Given** Prometheus and Alertmanager are running with defined alerting rules, **When** a rule's condition is met, **Then** Alertmanager fires and a new incident opens through the existing shared trigger pipeline (`TriggersService`'s `ingest()` core).
2. **Given** an incident was opened from a Prometheus alert, **When** Alertmanager re-notifies for the same still-firing group (its `repeat_interval`) and later sends the `resolved` batch, **Then** no second incident opens — the repeat attaches to the existing one by `groupKey`, and `resolved` opens nothing. Note this is a mechanism this feature builds, not one it inherits: there is no generic cross-source dedup service, only the two per-source shapes described in data-model.md.

---

### Edge Cases

- What happens if the Collector's or Prometheus's own storage/queue backs up faster than it can drain (e.g., a burst of trace volume during a real incident, exactly when the data matters most)? Each component must apply backpressure/drop with visibility (feeding the pipeline-health alerting rule) rather than silently blocking core-api's own request path or crashing.
- What happens if the shared app instance is under memory pressure from other services at the moment the Collector or Prometheus needs to buffer/store data? Resource limits must protect the rest of the stack (core-api, sandbox-worker, openfga) from being starved, not the other way around.
- What happens during the container-recreate window of a normal `docker compose up -d` redeploy (any of the three components briefly unavailable)? Telemetry produced in that gap is acceptably lost (this is observability data, not primary application data); core-api must not fail or block requests waiting for either export path.
- What happens if Prometheus's local time-series storage grows unbounded over time on a small, budget-capped instance? A retention policy is required, not indefinite local retention.
- What happens if someone accidentally exposes any of these three components outside the instance in a future change? Out of scope for this feature to runtime-detect. Note the guard is narrower than it may look: the instance's own security group already allows 80/443 from `0.0.0.0/0`, so the only things standing between these containers and the internet are (a) not declaring a `ports:` mapping and (b) not adding a Caddy route. Two small, easy-to-add lines — so the docs/comments on those service blocks must say so explicitly.
- What happens if a future change "optimizes" Alertmanager's webhook call to use an internal-network shortcut instead of the public API domain (FR-008a)? That would silently diverge this deployment's own path from what a real external customer's monitoring stack must use — the same risk this feature exists to avoid by dogfooding the real integration surface.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The Collector, Prometheus, and Alertmanager MUST each run as containers on the existing dev app instance's docker-compose stack and MUST NOT be reachable from outside that instance. The concrete, verified mechanism is: **no `ports:` mapping on any of the three service blocks** (only `caddy` publishes host ports today) and **no Caddyfile site block or `handle` route** for them — so they exist only on the compose bridge network. Note what this is NOT: the app instance itself sits in a *public* subnet, has an Elastic IP, and its security group already allows 80/443 from `0.0.0.0/0` with unrestricted egress (`deploy/aws/modules/network/main.tf`), and containers on it get no security group of their own. Any requirement written as "no public IP" or "its own security group like the `database`/`cache` groups" would be describing a mechanism this deployment does not have.
- **FR-002**: core-api MUST export its OTel traces and metrics to the Collector via OTLP (replacing `OTEL_TRACES_EXPORTER=none` / `OTEL_METRICS_EXPORTER=none` in `deploy/aws/modules/app_instance/templates/docker-compose.yml.tftpl`), with no changes to the application code that produces that telemetry.
- **FR-003**: core-api MUST additionally expose its own direct Prometheus-format metrics endpoint, independent of the OTLP export path in FR-002. This MUST be delivered through the OpenTelemetry SDK's own env-driven exporter configuration rather than a hand-written NestJS controller: `@opentelemetry/sdk-node`'s `NodeSDK` builds its metric readers from `OTEL_METRICS_EXPORTER` whenever the caller passes no explicit `metricReaders` (which `libs/observability/src/telemetry.ts` does not), it accepts a comma-separated list, and `@opentelemetry/exporter-prometheus` is already one of `@opentelemetry/sdk-node`'s own dependencies — so `OTEL_METRICS_EXPORTER=otlp,prometheus` satisfies FR-002 and FR-003 together with no new dependency and no new HTTP route in the Nest app.
- **FR-003a**: `libs/config/src/config.schema.ts`'s `OTEL_METRICS_EXPORTER: z.enum(['otlp','none'])` MUST be widened to admit the value FR-003 requires, and its stale doc comment ("no functional effect today") corrected. This is not optional polish: `validate()` throws on a schema miss, and `initTelemetry` calls it *outside* its own try/catch, so an unwidened schema turns FR-003's env change into a core-api boot crash.
- **FR-004**: The Collector MUST expose a Prometheus-format metrics endpoint (via its own Prometheus exporter, `:8889` in the existing `deploy/observability/otel-collector-config.yaml`) surfacing everything it received over OTLP, including the RED metrics derived by its `spanmetrics` connector.
- **FR-005**: Prometheus MUST be configured to scrape core-api's direct endpoint (FR-003), the Collector's exporter endpoint (FR-004), and the Collector's own internal-telemetry endpoint (`:8888`), and MUST be the durable, queryable store — not the Collector, which has no persistent storage of its own.
- **FR-006**: Prometheus MUST be reachable by the investigator agent through the existing `@landfall/signals` per-organization plugin mechanism, with **zero agent-side special-casing**. Concretely this requires all of: a `SourcePlugin` implementation under `libs/signals/src/plugins/prometheus/`; its export from `libs/signals/src/plugins/index.ts`; a `prometheus?` member on `SignalsProxyConfig` plus its arm in `createPluginRegistry()` (`libs/signals/src/proxy/proxy.ts`); an entry in `SOURCE_TO_INTEGRATION` plus a `buildRegistry()` arm in `apps/core-api/src/signals/tenant-credential-resolver.ts`; and a `PrometheusIntegrationAdapter` in `libs/integrations` exported from its `index.ts` and registered on the `IntegrationRegistry` in `apps/core-api/src/integrations/integrations.service.ts`, so an organization can actually store a connection (the resolver refuses any source with no stored, configured connection). No file under `libs/diagnosis-agent/` or `apps/core-api/src/diagnosis/` may be edited for this source.
- **FR-007**: Prometheus alerting rules MUST cover at minimum: the observability pipeline's own health (Collector/scrape failures, dropped data) and a representative application-level condition (e.g., elevated core-api error rate or latency).
- **FR-008**: Alertmanager MUST fire on the rules in FR-007 and open a new incident through the existing trigger pipeline (`TriggersService`'s `ingest` core, the same path PagerDuty/Opsgenie/GitHub use), stamped with a new `alertmanager` member of `TriggerSourceSchema`. Repeat notifications for a still-firing alert group MUST attach to the already-open incident rather than opening a second one, using one of the two dedup mechanisms that actually exist in this codebase — the `externalRef` (`{system, id, deliveryId}`) stamped on `incident.triggered` and read back before opening (PagerDuty/GitHub's mechanism), or a dedicated link row written inside the incident's own transaction (Opsgenie's mechanism). There is no generic cross-source dedup service to inherit.
- **FR-008a**: Alertmanager's outbound webhook call to open an incident MUST target the environment's externally-reachable public API domain (e.g., `https://api-dev.landfalls.ai/triggers/...`) — the same integration surface a real external customer's own Prometheus/Alertmanager/Grafana deployment would call — never an internal-VPC-only shortcut address. Alertmanager itself stays internal per FR-001 (no inbound exposure); this requirement is about its outbound call only. This integration is being built as a reusable pattern any customer can self-serve, not a special internal-only path that only works because this deployment happens to share a host with core-api.
- **FR-008b**: The Alertmanager webhook endpoint MUST authenticate on a per-organization credential using one of the two patterns already in the codebase, and MUST NOT invent a third. The two are: PagerDuty's (per-tenant `webhookSecret` on a stored integration connection, tenant selected by a `:slug` path segment, HMAC over the raw body) and Opsgenie's (per-organization shared secret whose SHA-256 hash is stored on the organization row and itself resolves the tenant, presented in a custom request header). Since Alertmanager can set a static header but cannot compute an HMAC, Opsgenie's pattern is the applicable one — which makes a Prisma migration for the new hash column, a secret-issuing method alongside `TriggersService.issueOpsgenieWebhookSecret`, and a `SECURITY DEFINER` by-hash resolver in `@landfall/persistence` (a bare pre-tenant read matches zero rows under the FORCE-RLS `landfall_app` role) part of this feature, not incidental detail. **There is no "SSM SecureString read by core-api at boot" trigger-secret pattern in this codebase.**
- **FR-009**: The public docs site (`apps/docs`) MUST get a setup/overview page for this integration under the "Integrations" section, covering the Collector, both metrics export paths, Prometheus, and how an organization connects Prometheus as a queryable source — including **annotated screenshots of the connection flow** (constitution v1.2.0 item 1 requires a visual walkthrough, not text alone). Shipping it means all four of: the page component under `apps/docs/src/pages/integrations/` (`.tsx` — there is no MDX pipeline in this app), a `PAGES` entry in `apps/docs/src/nav.ts`, a route in `apps/docs/src/App.tsx`, and a card in `apps/docs/src/pages/DocsIndex.tsx`.
- **FR-009a**: A second docs page MUST cover incident-triggering under the site's "Triggering integrations" section (`apps/docs/src/pages/triggering/`, alongside the existing `Github.tsx`/`Sentry.tsx`), with the same four wiring points as FR-009 — constitution v1.2.0 item 3 requires the triggering story to live in its own subsection of that area rather than only inside the setup page.
- **FR-010**: The docs site's single "Integrations Architecture" page (`apps/docs/src/pages/architecture/Integrations.tsx`) MUST be updated to describe this integration rather than forking a parallel description.
- **FR-011**: The combined resource footprint of the Collector, Prometheus, and Alertmanager MUST NOT measurably degrade the response time or availability of the other services already running on the shared instance (core-api, sandbox-worker, openfga, nats, caddy).
- **FR-012**: If the combined footprint cannot fit within the existing dev app instance's available capacity, a second EC2 instance MAY be introduced, and MUST be Free-Tier-eligible (`t2.micro`/`t3.micro`) rather than this repo's usual `t4g` Graviton family.
- **FR-013**: This feature MUST NOT increase this environment's recurring AWS spend by more than a negligible amount (target: under $5/month), consistent with the self-hosted choice being specifically a cost decision against AWS-managed equivalents (AMP/AMG).
- **FR-014**: Prometheus's local time-series storage MUST have a bounded retention policy sized to this environment's disk/budget constraints, not indefinite retention.
- **FR-015**: The three components' configuration files (Collector pipeline, Prometheus scrape + alerting rules, Alertmanager routing) MUST reach the running instance through a delivery mechanism that actually exists. The compose file and Caddyfile each ride in **one** `aws_ssm_parameter` with a hard **8192-character** ceiling (Advanced tier, no larger tier exists) and have whole-line comments stripped at render time specifically to fit; `null_resource.redeploy_compose` fetches them by name over SSM Run Command and `user_data.sh.tftpl` does the same at first boot. Each new config file therefore needs its own SSM parameter, its own fetch line in **both** of those places, and to stay under the same 8192-character ceiling once rendered.
- **FR-016**: Local-dev parity MUST start from what already exists rather than adding a parallel stack: `deploy/docker/docker-compose.yml` already runs `otel-collector`, `tempo`, `prometheus` and `grafana` behind the `observability` compose profile, mounting `deploy/observability/{otel-collector-config.yaml,prometheus.yml,tempo.yaml}`. The work here is adding `alertmanager` plus the FR-007 rule files, adding a `core-api` scrape job, and deciding explicitly whether these leave the profile gate (today `pnpm dev:up` does **not** start them — it runs `docker compose up -d` with no `--profile`).

### Key Entities

- **Trace**: A single request's end-to-end span tree, already recorded by core-api's OTel SDK today (recorded, not exported). This feature routes it to the Collector; on AWS it is consumed there by the `spanmetrics` connector and is **not** stored as spans anywhere.
- **Metric**: A numeric measurement point (e.g., request duration, count). New in this feature — core-api produces none today. It reaches Prometheus via two independent paths: core-api's direct Prometheus exporter endpoint and the Collector's OTLP-fed exporter endpoint.
- **Alerting Rule**: A Prometheus rule expression evaluated continuously against stored metrics; when true, handed to Alertmanager.
- **Incident Trigger**: An Alertmanager-fired notification, delivered through the existing shared trigger pipeline (`TriggersService`'s `ingest()` core) exactly like any other connected alerting source, stamped with `source: 'alertmanager'` and `ingest: 'alertmanager'` on the `incident.triggered` timeline event, and carrying an `externalRef` whose `id` is Alertmanager's `groupKey` (the attach identity).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of a test batch of requests against dev produce metrics queryable in Prometheus within one scrape interval of the request completing.
- **SC-002**: An investigator (human or Beacon) can retrieve metric data for any incident's time window through the same interface used for every other connected signal source, with no source-specific code added to the investigator agent — measured structurally, in the spirit of `apps/core-api/src/signals/sc010-no-bespoke-wiring.spec.ts`: the diff for this feature touches no file under `libs/diagnosis-agent/` or `apps/core-api/src/diagnosis/`.
- **SC-003**: A deliberately induced pipeline failure or application-level threshold breach results in a new incident within 5 minutes, with no human needing to notice or report it manually.
- **SC-004**: This feature adds no more than $5/month to the environment's AWS spend.
- **SC-005**: No measurable regression in response time or error rate for the other services on the shared instance after this feature is added, measured over a representative period of normal dev traffic.

## Assumptions

- Only core-api is in scope for this first iteration's telemetry sources — it's the one service already instrumented with the OTel SDK (`initTelemetry` from `@landfall/observability`). Sandbox-worker/openfga/nats/caddy telemetry is out of scope until/unless a later feature instruments them.
- Loki, Tempo and Grafana are not deployed to **AWS** by this feature. (Tempo and Grafana already exist in local dev's `observability` compose profile; this is about the AWS environment only.) Prometheus's inclusion here is specifically because the Collector has no reason to exist without a real backend to feed, not a decision to fold every remaining piece of the sequence into one feature.
- Making Prometheus queryable requires the dev organization to configure a Prometheus **connection** through the existing integrations wizard — telemetry sources in this platform are per-organization (feature 046), resolved from stored connections, never process-wide. For this deployment that connection's base URL is the compose-internal `http://prometheus:9090`, which works because core-api runs on the same host. A real external customer's Prometheus would need to be reachable from Landfall, which is a genuine limit of this source as a *customer-facing* integration and is recorded here rather than discovered later; this feature's scope is dogfooding Landfall's own stack.
- "Free-Tier-eligible" for FR-012 means AWS's standard EC2 Free Tier family (`t2.micro`/`t3.micro`, x86), confirmed still available on this account (distinct from the `t4g` Graviton family the existing app instances use, which draws from a separate allowance).
- Exact resource sizing (how much of the existing t4g.small's freed RAM headroom this combined footprint actually needs, and the precise threshold at which FR-012's second instance becomes necessary) is a planning-phase concern with a concrete answer once real measurements are taken, not a product decision to make here.
- Prometheus's retention window (FR-014) defaults to a short, disposable-environment-appropriate period (e.g., a few days) unless the planning phase finds a reason to extend it — dev's whole posture elsewhere (Postgres, logs) already treats this environment as non-durable.
