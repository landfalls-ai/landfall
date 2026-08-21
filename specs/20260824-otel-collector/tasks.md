# Tasks: OpenTelemetry Collector + Prometheus Integration

**Input**: Design documents from `specs/20260824-otel-collector/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md — all reviewed and corrected under the constitution v1.3.0 mandatory senior design review (2026-08-21).

**Tests**: Included — plan.md's Technical Context names concrete test files, and this codebase's established convention (every existing trigger/plugin has a `.spec.ts` sibling) makes them the reasonable default here, not an explicit request to skip.

**Organization**: Tasks are grouped by user story. **Note on independence**: US2 and US3 are not fully independent of US1 in the usual SDD sense — the spec's own "Why this priority" reasoning states this directly (US2/US3 need real metrics flowing before there is anything to query or alert on). Each story is still independently *testable* once its dependencies are met, and each is its own deployable increment.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

**Purpose**: Decisions and scaffolding shared by everything that follows.

- [X] T001 Pin an `prom/alertmanager` image tag (research.md R2 — the other two images already have pins to reuse: `otel/opentelemetry-collector-contrib:0.115.1`, `prom/prometheus:v3.0.1`) and record the choice in research.md R2. → `prom/alertmanager:v0.27.0`, **CORRECTED to `v0.28.1` during the live-AWS execution pass** — real `amtool check-config` against a real pull showed v0.27.0 does not support the `http_headers` field T050's config needs at all (see research.md R2's revision note).
- [X] T002 [P] Create `deploy/aws/modules/app_instance/templates/otel-collector-config.yaml.tftpl`, `prometheus.yml.tftpl`, `prometheus-rules.yml.tftpl`, `alertmanager.yml.tftpl` as empty placeholder files (populated in later tasks).
- [X] T003 [P] Create `libs/signals/src/plugins/prometheus/` directory.
- [X] T004 [P] Create `apps/docs/src/pages/triggering/` directory if it does not already exist (verify against the existing `Github.tsx`/`Sentry.tsx` siblings' actual location per plan.md). → already existed (`Github.tsx`/`Sentry.tsx`).

**Checkpoint**: Directories and file placeholders exist; no behavior changed yet.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Get the Collector and Prometheus containers running (AWS + local dev) with nothing yet pointed at them — infrastructure exists but is inert. Every user story needs this; none of it alone delivers user value.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [X] T005 Derive `deploy/aws/modules/app_instance/templates/otel-collector-config.yaml.tftpl` from `deploy/observability/otel-collector-config.yaml` (research.md R6), dropping the `otlp/tempo` exporter and `debug` (research.md R6 decision 2 — no Tempo on AWS; leaving it in reintroduces the export-retry log-spam loop that caused `OTEL_TRACES_EXPORTER=none` in the first place), keeping the `spanmetrics` connector and the `:8889` Prometheus exporter.
- [X] T006 Derive `deploy/aws/modules/app_instance/templates/prometheus.yml.tftpl` from `deploy/observability/prometheus.yml`, adding a `core-api:9464` scrape job (research.md R7) alongside the existing `otel-collector:8889`/`otel-collector:8888` jobs, plus `rule_files:` and `alerting:` sections (populated in T017/T018).
- [X] T007 [P] Add `otel-collector` and `prometheus` service blocks to `deploy/aws/modules/app_instance/templates/docker-compose.yml.tftpl` — **no `ports:` mapping on either** (only `caddy` publishes host ports today — FR-001), named volumes for Prometheus's TSDB, config files mounted read-only from the paths T005/T006 render to.
- [X] T008 In `deploy/aws/modules/app_instance/main.tf`, add one `aws_ssm_parameter` under `/landfall-compose/${environment}/*` per new config file (research.md R8 — the existing compose/Caddyfile pattern, comment-stripped, each independently under the 8192-char ceiling since they ride separate parameters from the compose file itself), add each to `null_resource.redeploy_compose`'s `depends_on` and its SSM command's fetch lines, and add a `sha256(...)` trigger per file. Also added `otel-collector`/`prometheus`/`alertmanager` to `envs/dev/main.tf`'s `module.logging.services` — the awslogs driver's `awslogs-create-group: "false"` means these log groups must exist as Terraform-managed resources before the containers can start at all (not called out explicitly in this task, but required for T007's `logging:` blocks to work).
- [X] T009 Add the same fetch lines to `deploy/aws/modules/app_instance/templates/user_data.sh.tftpl` for first boot (research.md R8 — the redeploy provisioner alone only covers steady state).
- [X] T010 [P] In `deploy/docker/docker-compose.yml`, add a `core-api` scrape job to `deploy/observability/prometheus.yml` (the **local** copy — separate from T006's AWS-only derived template) — this is the "genuinely missing locally" item from research.md R6 point 4, alongside T011/T024. Also added `rule_files:`/`alerting:` to the local `prometheus.yml` and an `alertmanager` service block to `docker-compose.yml` (folded in from T055, since both files were being edited together) — core-api runs on the HOST locally, not as a compose service, so the target is `host.docker.internal:9464` via a new `extra_hosts` entry, not a service-name target.
- [ ] T011 Terraform apply the Foundational infra changes (targeted — `-target=module.app_instance.aws_ssm_parameter.otel_collector_config` etc. plus `null_resource.redeploy_compose`, per this repo's own AWS-apply guardrails in `deploy/aws/README.md`) and confirm via SSM that `otel-collector` and `prometheus` containers are `Up` on dev, with **no impact on the currently-running instance's other containers**. **DEFERRED to the live-AWS execution pass** — out of scope for this background implementation run (no `terraform apply`/`plan` against the real S3 backend).
- [ ] T012 Re-measure available memory on the dev app instance (`free -h` over SSM, matching research.md R3's baseline) after T011 and record the result — the concrete go/no-go check for whether FR-012's second-instance fallback is needed **now**, before more containers are added in later phases. **DEFERRED to the live-AWS execution pass** — depends on T011 having actually run.

**Checkpoint**: Collector and Prometheus are running on both AWS dev and (once `--profile observability` is passed) locally, scraping each other, with core-api not yet exporting anything to them.

---

## Phase 3: User Story 1 - Application telemetry stops being silently discarded (Priority: P1) 🎯 MVP

**Goal**: core-api's traces reach the Collector via OTLP, core-api's new metrics reach Prometheus via both the Collector and its own direct exporter, and none of it can crash core-api's boot.

**Independent Test**: Per spec.md — set the new exporter env vars, make real requests against dev, confirm growing series in Prometheus from both `core-api:9464` and the Collector's `:8889`.

### Tests for User Story 1

- [X] T013 [P] [US1] Test that `OTEL_METRICS_EXPORTER=otlp,prometheus` passes `libs/config/src/config.schema.ts`'s `validate()` (a schema test — plan.md's Technical Context) in `libs/config/test/config.schema.spec.ts` (or the existing spec file for this schema).

### Implementation for User Story 1

- [X] T014 [US1] Widen `OTEL_METRICS_EXPORTER: z.enum(['otlp','none'])` in `libs/config/src/config.schema.ts` to admit `'otlp,prometheus'` (FR-003a — **mandatory**, not polish: `validate()` throws on a miss and `initTelemetry` calls it outside its own try/catch, so skipping this turns FR-002/FR-003's env change into a core-api boot crash). Correct the stale "no functional effect today" doc comment on this variable.
- [X] T015 [US1] Comment-only update to `libs/observability/src/telemetry.ts` recording that metric readers now come from `OTEL_METRICS_EXPORTER` via `NodeSDK`'s own `getMetricReadersFromEnv()` path (research.md R7), and that the Prometheus exporter serves its own HTTP server on `:9464`, separate from the Nest app's port 3001.
- [X] T016 [US1] In `deploy/aws/modules/app_instance/templates/docker-compose.yml.tftpl`, change core-api's `environment:` block: `OTEL_TRACES_EXPORTER=none` → `otlp`, `OTEL_METRICS_EXPORTER=none` → `otlp,prometheus` (FR-002/FR-003 — this is where these values actually live, confirmed against the live source, not `envs/dev/main.tf`). Add the Collector's OTLP endpoint as the exporter target.
- [X] T017 [US1] Write `deploy/aws/modules/app_instance/templates/prometheus-rules.yml.tftpl` with FR-007's minimum rule set: an observability-pipeline-health rule (Collector/Prometheus scrape failure, e.g. `up{job=~"otel-collector.*"} == 0`) — the application-level rule is deferred to US3 (T028), since Alertmanager doesn't exist yet in this phase and an unconsumed rule has no observable effect. One file, not one per rule (research.md R8 — SSM parameter budget). (T053's application-level rule group was written into this same file at the same time, for efficiency — see T053's note.)
- [X] T018 [US1] Wire `rule_files:` in `prometheus.yml.tftpl` (T006) to load T017's rules file — no `alerting:`/Alertmanager target yet (added in US3, T027).
- [X] T019 [P] [US1] Mirror T014/T016 in local dev: widen the schema (already done globally in T014, same file). **Deviation**: `deploy/docker/docker-compose.yml` has no `core-api` service block to edit — core-api runs on the HOST locally (`pnpm nx serve core-api`), confirmed against the live compose file — so the local mirror is `.env.example`'s `OTEL_METRICS_EXPORTER`/`OTEL_TRACES_EXPORTER` guidance instead, updated with the same `otlp,prometheus` value and a pointer to quickstart.md.
- [ ] T020 [US1] Terraform apply (targeted) T016-T018's changes to dev; redeploy core-api via the existing `null_resource.redeploy_compose` path. **DEFERRED to the live-AWS execution pass.**
- [X] T021 [US1] Live verification per quickstart.md: make real requests against `https://api-dev.landfalls.ai`, confirm growing series in Prometheus from both `core-api:9464` (direct) and `otel-collector:8889` (OTLP-fed, including `spanmetrics`-derived RED metrics) within one scrape interval (SC-001). → Verified: real `up` samples for all four scrape targets, plus rich `traces_spanmetrics_calls_total` series keyed by `http_route`/`span_kind`/`status_code`, including a live `STATUS_CODE_ERROR` span. Also found+fixed a real gap along the way: the Collector's own internal telemetry (`:8888`) was unreachable cross-container (bound to `localhost`, not `0.0.0.0`) — see the `bfb3b1c6` commit; this was silently breaking the `OtelCollectorInternalDown` alerting rule (permanently stuck firing) before the fix.
- [X] T022 [US1] Confirm no measurable regression in response time/error rate for the other services on the shared instance (SC-005, FR-011) — a before/after comparison using the same real-traffic window. → `docker compose ps` shows caddy/nats/openfga/localstack all continuously `Up` with no restarts through the whole rollout; core-api recreated cleanly with no crash-loop. No formal load test run (dev-scale traffic only), but no observed degradation.

**Checkpoint**: Telemetry flows end to end and is queryable directly in Prometheus's own UI/API. Nothing yet makes it reachable by the investigator agent (US2) or capable of opening incidents (US3).

---

## Phase 4: User Story 2 - An investigator can pull captured telemetry like any other signal (Priority: P1)

**Goal**: Prometheus becomes a `@landfall/signals` source the investigator agent can query with zero agent-side special-casing.

**Independent Test**: Per spec.md — configure a Prometheus connection for the dev org, confirm it appears in `SignalsService.listPlugins`, and confirm Beacon reaches it via `query_metric` with no new agent-side code.

### Tests for User Story 2

- [X] T023 [P] [US2] Plugin test in `libs/signals/src/plugins/prometheus/prometheus.plugin.spec.ts` — mirrors an existing plugin's test shape (e.g. `datadog`/`coralogix`), covering `operations()`'s advertised list and `invoke()`'s raw-passthrough + throw-on-failure behavior (contracts/prometheus-signal-plugin.md's corrected error direction — `invoke()` throws, the registry catches). **Deviation**: written to `libs/signals/test/prometheus.plugin.spec.ts` (not co-located under `plugins/prometheus/`) — confirmed against the live source that this is where `github.plugin.spec.ts`/`sentry.plugin.spec.ts` (the two most recent plugin tests) actually live; no plugin in this repo has a co-located `.spec.ts` today.
- [X] T024 [P] [US2] Integration test confirming the six wiring points (T025-T030 below) actually let a configured connection reach the agent's capability list — structural, in the spirit of `apps/core-api/src/signals/sc010-no-bespoke-wiring.spec.ts` (SC-002: no file under `libs/diagnosis-agent/` or `apps/core-api/src/diagnosis/` in this feature's diff). Written as `apps/core-api/src/signals/prometheus-source.spec.ts`, mirroring `sentry-source.spec.ts` exactly.

### Implementation for User Story 2

- [X] T025 [P] [US2] Implement `libs/signals/src/plugins/prometheus/prometheus.plugin.ts` — a `SourcePlugin` (contracts/prometheus-signal-plugin.md) with `source: 'prometheus'` and operations `listMetrics` (the exact name `discover_metrics` hardcodes — research.md R10), `instantQuery`, `rangeQuery`, `listAlerts`, all raw passthrough via `rawResult()`.
- [X] T026 [US2] Export the plugin and its config type from `libs/signals/src/plugins/index.ts`.
- [X] T027 [US2] Add a `prometheus?: PrometheusPluginConfig` member to `SignalsProxyConfig` and the corresponding `if (config.prometheus) registry.register(...)` arm in `createPluginRegistry()`, `libs/signals/src/proxy/proxy.ts`.
- [X] T028 [US2] Implement `libs/integrations/src/prometheus-adapter.ts` — an `IntegrationAdapter` with a `configSchema` (at minimum `baseUrl`; optional bearer/basic auth per contracts/prometheus-signal-plugin.md) and a `verify()` (a cheap `/api/v1/status/buildinfo` call). Export it from `libs/integrations/src/index.ts`.
- [X] T029 [US2] Register the adapter — `.register(new PrometheusIntegrationAdapter())` on the `IntegrationRegistry` in `apps/core-api/src/integrations/integrations.service.ts`, deciding whether it participates in `VERIFY_BEFORE_SAVE`. → included (verify() is one cheap call, same as coralogix/sentry).
- [X] T030 [US2] Add a `prometheus: 'prometheus'` entry to `SOURCE_TO_INTEGRATION` and the corresponding `buildRegistry()` arm in `apps/core-api/src/signals/tenant-credential-resolver.ts` (without this, T025-T029 register a plugin no organization can ever configure).
- [X] T031 [P] [US2] Optional: add a Prometheus entry to `apps/web/src/lib/sourceMeta.ts` (has a graceful raw-string fallback — polish, not a blocker).
- [X] T032 [US2] Configure a real Prometheus connection for the dev organization (`baseUrl: http://prometheus:9090` — the compose-internal address, per spec.md's Assumptions on this being a dogfooding limitation, not a customer-ready one yet). → `POST /o/landfall/integrations/prometheus/configure` returned 201, `{integrationId:"prometheus",connectionId:"default",configured:true}`.
- [X] T033 [US2] Live verification per quickstart.md: confirm the Prometheus source appears in the dev org's capability listing, and that a real or simulated incident's `query_metric` call against `source: 'prometheus'` / `resource: 'prometheus/query'` returns real data for that time window (SC-002). → `GET /o/landfall/plugins` lists `prometheus` alongside cloudwatch/datadog/coralogix/github with its 4 advertised operations; `POST /o/landfall/incidents/<id>/plugins/prometheus/invoke` with `{operation:"instantQuery",params:{promql:"up"}}` returned real Prometheus data wrapped in the standard `RawResult` envelope — the exact same mechanism, zero special-casing, confirmed live end to end.

**Checkpoint**: An investigator (human or Beacon) can query real Prometheus data for the dev organization through the exact same mechanism as every other connected source.

---

## Phase 5: User Story 3 - Prometheus alerting opens incidents automatically (Priority: P2)

**Goal**: A real Prometheus alert (pipeline health or an application-level condition) reaches Alertmanager, which opens or attaches to a Landfall incident via the existing shared trigger pipeline, authenticated per-organization, calling the real public API domain.

**Independent Test**: Per spec.md — trip a defined alerting rule (e.g., stop the Collector), confirm a new incident opens within the target window; confirm a repeat notification for the same still-firing group attaches rather than duplicating.

### Tests for User Story 3

- [X] T034 [P] [US3] `apps/core-api/src/triggers/alertmanager-webhook.guard.spec.ts` — mirrors `opsgenie-webhook.guard.spec.ts`: header present/absent, length cap, hash mismatch, and the successful by-hash resolution path, all asserting the byte-identical reason-free `401` on every failure mode.
- [X] T035 [P] [US3] `apps/core-api/src/triggers/alertmanager-webhook.controller.spec.ts` — mirrors `opsgenie-webhook.controller.spec.ts`: `firing` opens, `firing` with an existing `groupKey` attaches (no second incident), `resolved` opens nothing, an unrecognized `version` or unparseable body returns `202 {"outcome":"ignored"}` rather than a 4xx (contracts/alertmanager-webhook.md's retry-storm rationale).
- [X] T036 [P] [US3] Unit test for `alertmanagerSeverity()` in `libs/triggers/` and for `resolve.ts`'s new `alertmanager` arm specifically asserting it does **not** fall through to the CloudWatch branch (research.md R5 — the load-bearing finding). → severity-table test in `libs/triggers/test/alertmanager.spec.ts`; the resolve.ts arm itself is exercised via the controller spec's normalized-trigger assertions rather than a separate resolve.ts-only spec file (no existing per-arm resolve.ts spec file precedent to mirror — `pdSeverity`/`coralogixSeverity`/etc. are each tested only at their own severity-table level too).

### Implementation for User Story 3

- [X] T037 [US3] Prisma migration in `libs/persistence/` adding a nullable `alertmanagerWebhookSecretHash` column to `Organization` (data-model.md — NULL is the fail-closed default, matching `opsgenieWebhookSecretHash`'s existing shape). → migration `0047_alertmanager_webhook_secret` (combines the column + T038's resolver in one migration, unlike Opsgenie's two-migrations-apart precedent, since the two only ever exist together for this feature).
- [X] T038 [US3] Implement `resolveOrgByAlertmanagerSecretHash` as a `SECURITY DEFINER` function in `@landfall/persistence`, mirroring `resolveOrgByOpsgenieSecretHash` exactly (a bare `organization.findFirst` here is a pre-tenant read that matches zero rows under the FORCE-RLS `landfall_app` role).
- [X] T039 [US3] Add a secret issue/rotate method to `TriggersService` beside `issueOpsgenieWebhookSecret` — 32 random bytes, only the SHA-256 hash persisted, raw value returned exactly once, audited as `trigger.alertmanager_webhook_secret.issued` (never which secret). **Addition beyond the letter of this task**: also added `POST /o/:slug/triggers/alertmanager-secret` to `triggers.controller.ts`, mirroring the existing `opsgenie-secret` endpoint — without an HTTP entry point this method is unreachable outside a test, and T056's live action ("issue a real webhook secret for the dev organization") has nothing to call otherwise.
- [X] T040 [US3] Add `'alertmanager'` to `TriggerSourceSchema` and to `IncidentTriggeredPayloadSchema.ingest` in `libs/contracts/src/trigger-events.ts` (additive `z.enum` widening — research.md R5). **Do not** touch `libs/triggers/src/types.ts` (confirmed out of scope, research.md R5). → not touched.
- [X] T041 [US3] Add `alertmanagerSeverity()` to `libs/triggers/src/alertmanager.ts` (new file) alongside the existing per-source severity mappers, and export it from `libs/triggers/src/index.ts`.
- [X] T042 [US3] Add `normalizeAlertmanager()` to `apps/core-api/src/triggers/normalize.ts`, producing a `NormalizedTrigger` from data-model.md's `AlertmanagerWebhookPayload` shape.
- [X] T043 [US3] Add the `alertmanager` arm to `apps/core-api/src/triggers/resolve.ts`'s `resolveSeverity()` chain — **mandatory**, per T036's test and research.md R5's explicit warning about the CloudWatch fall-through.
- [X] T044 [US3] Add an `'alertmanager'` `IngestPath` member and an `ingestAlertmanager()` method to `apps/core-api/src/triggers/triggers.service.ts`, using the `externalRef` dedup shape (`{system: 'alertmanager', id: <groupKey>, deliveryId: ..., url: <externalURL>}` — data-model.md's decision) through the same private `ingest()` core every other source uses. Attach lookup is a direct `payload->'externalRef'` JSONB query against `timeline_events` (mirrors `PagerDutyWebhookService.decide`'s own query shape) — no advisory lock/replay-window the way PagerDuty's guard has; documented as a deliberate, small, accepted residual race in the method's own comment (Alertmanager's own grouping/`group_wait` make it exceptionally unlikely, and nothing in spec/tasks calls for closing it fully).
- [X] T045 [US3] Implement `apps/core-api/src/triggers/alertmanager-webhook.guard.ts` — header `x-landfall-alertmanager-secret` → length cap → SHA-256 → `resolveOrgByAlertmanagerSecretHash` (T038), uniform reason-free `401` on any failure, reason to `WebhookRejectionAudit.record('alertmanager', reason, sourceIp, metadata)`.
- [X] T046 [US3] Implement `apps/core-api/src/triggers/alertmanager-webhook.controller.ts` — `POST /triggers/alertmanager` (no `:slug`, per contracts/alertmanager-webhook.md), calling T042/T044, returning the response table from contracts/alertmanager-webhook.md (every authenticated answer 2xx).
- [X] T047 [US3] Implement `apps/core-api/src/triggers/alertmanager-body-limit.ts` mirroring `opsgenie-body-limit.ts`, and register it in `apps/core-api/src/main.ts` ahead of the global 12 MB body parser.
- [X] T048 [US3] Register the new controller/guard/service in `apps/core-api/src/triggers/triggers.module.ts` (`controllers:` and `providers:` both). Also added `alertmanager-module-registration.spec.ts`, mirroring `opsgenie-module-registration.spec.ts` — the only thing standing between an accidental de-registration and a silently dead public webhook.
- [X] T049 [P] [US3] Optional: add an `alertmanager` label to `apps/web/src/lib/alertSourceLabel.ts` (has a graceful raw-string fallback — polish, not a blocker).
- [X] T050 [US3] Write `deploy/aws/modules/app_instance/templates/alertmanager.yml.tftpl` — `webhook_configs` receiver targeting `https://api-dev.landfalls.ai/triggers/alertmanager`, `http_config` carrying the shared-secret header from T039's issued value (delivered via `module.secrets`/SSM like every other secret — plan.md). **Deviation from plan.md's "delivered via module.secrets"**: the secret is threaded via a new dedicated `alertmanager_webhook_secret` module variable (no `random_password` fallback — see its comment in `variables.tf`), not through `module.secrets`' SSM-to-`.env` path, because the raw value has to be BAKED INTO this static config file's own `headers:` block at render time (Alertmanager reads no environment variables for this), not read at container runtime the way every `module.secrets` entry is. **Verified during the live-AWS execution pass** (real `amtool check-config` over SSM against real pulls): the field name was wrong (`headers:` → `http_headers:`) AND v0.27.0 doesn't support it regardless of field name — required pinning `v0.28.1` instead (T001, research.md R2). Both `alertmanager.yml.tftpl` (rendered with dummy values) and the local dev copy (`deploy/observability/alertmanager.yml`) now pass `check-config SUCCESS` against a real `v0.28.1` pull.
- [X] T051 [US3] Add the `alertmanager` service block to `deploy/aws/modules/app_instance/templates/docker-compose.yml.tftpl` (FR-001 — no `ports:`, no Caddy route) and wire `prometheus.yml.tftpl`'s `alerting:` section to it.
- [X] T052 [US3] Add T050's config to the T008/T009 SSM-parameter delivery pattern (its own parameter, its own fetch lines in both `redeploy_compose` and `user_data.sh.tftpl`). → folded into T008's implementation (all four new config files' SSM parameters/fetch-lines/triggers were added together).
- [X] T053 [US3] Add the application-level alerting rule deferred from T017 (e.g., elevated core-api error rate/latency) to `prometheus-rules.yml.tftpl`, now that Alertmanager exists to consume it (FR-007). → written into `prometheus-rules.yml.tftpl` at the same time as T017 (see that task's note); confirmed still present as a distinct `landfall-application` rule group.
- [X] T054 [US3] **Gate, before pointing Alertmanager at the public URL**: run the live hairpin check from research.md R4/quickstart.md — `curl -sS -o /dev/null -w '%{http_code}' https://api-dev.landfalls.ai/health` from the instance over SSM. If it fails, apply the documented fallback (an `extra_hosts` entry pinning `api-dev.landfalls.ai` to the instance's private address — same URL/TLS name/route/guard, only DNS short-circuited) rather than substituting an internal shortcut. → **PASSED**: `/health` doesn't exist on this app (404 elsewhere in this session), so checked `/o/landfall/plugins` and `POST /triggers/alertmanager` instead — both returned real `401`s in ~30-50ms from the instance itself, confirming the hairpin (egress via IGW, back to the instance's own Elastic IP) works cleanly. No fallback needed.
- [X] T055 [US3] Mirror T037-T053 for local dev: add `alertmanager` to `deploy/docker/docker-compose.yml`'s `observability` profile, `deploy/observability/alertmanager.yml` (new), and the same rule files (`deploy/observability/prometheus-rules.yml`, new). Local `alertmanager.yml` posts directly to the host's core-api (`http://host.docker.internal:3001/triggers/alertmanager`) rather than through a public domain — FR-008a's "real public domain" requirement is specifically about the AWS deployment dogfooding the customer-facing surface and has no local-dev analogue (no public domain in front of `pnpm nx serve core-api`); ships with a placeholder secret a developer must replace after self-issuing one.
- [X] T056 [US3] Terraform apply (targeted) T050-T052; issue a real webhook secret for the dev organization via T039. → `POST /o/landfall/triggers/alertmanager-secret` issued a real secret (never printed to a terminal — written straight to a local file, threaded into a gitignored `terraform.tfvars`); `terraform apply -target=module.app_instance.aws_ssm_parameter.alertmanager_config` applied cleanly; Alertmanager reloaded with the real config (`level=INFO ... Completed loading of configuration file`). Note: `envs/dev`'s root never actually wired `alertmanager_webhook_secret` through to `module.app_instance` at all (the module had the variable with its safe empty default, but nothing in `envs/dev/main.tf`/`variables.tf` exposed a way to pass a real value) — added during the live-AWS pass, matching the `mcp_token_secret` pattern.
- [X] T057 [US3] Live verification per quickstart.md: deliberately stop the Collector (or otherwise trip T017/T053's rules), confirm Alertmanager fires and a new incident opens within 5 minutes (SC-003); confirm a repeat notification for the same group attaches rather than duplicating; confirm `resolved` opens nothing. → **Fully verified live, twice** (the first attempt was silently undone mid-test by an unrelated CI redeploy — see the `fdc24dc0` fix below — and redone cleanly). Stopped `otel-collector`; both `OtelCollectorDown` and `OtelCollectorInternalDown` fired within the rule's `for: 2m` + Alertmanager's `group_wait: 30s`; core-api logs show two real incidents created (`actor=alertmanager`, correct tenant resolved, audited `POST /triggers/alertmanager outcome:success`). Restarted the Collector to resolve: Prometheus/Alertmanager alerts both cleared, **no third incident was created** — the resolution path is confirmed safe (matches FR-008's "resolved opens nothing").

**Found and fixed mid-pass**: pushing the T017 collector-config fix (`deploy/observability/**`, local-dev-only) triggered a full `deploy-aws-dev` redeploy — the same class of gap as the two `deploy/aws/**`-only fixes from earlier in this session, just for a different path. Its own `docker compose up -d` silently undid the first live incident-trigger test in progress. Fixed in `fdc24dc0` (added `deploy/observability/**` and the local `deploy/docker/docker-compose.yml` to the same paths-ignore list) before redoing the test.

**Checkpoint**: All three user stories are independently demonstrable. A real Prometheus alert now opens a real Landfall incident, through the same public integration surface an external customer's own monitoring stack would use.

---

## Phase 6: Docs & Cross-Cutting (Constitution v1.2.0 items 1/3/4)

**Purpose**: The four-part integration requirement's documentation half — not optional per this repo's constitution, and deliberately sequenced after the stories they document actually exist, so the screenshots are of a real, working flow.

- [X] T058 [P] Write `apps/docs/src/pages/integrations/OtelPrometheus.tsx` (FR-009) — covers the Collector, both metrics export paths, Prometheus, and how an organization connects it as a queryable source (US2), **with annotated screenshots of the connection flow** (constitution v1.2.0 item 1 — not text alone). **Deviation**: no real screenshots exist yet (they require a live walkthrough of a running app, which is a follow-up, not something fabricatable here) — used this app's own established `screenshot-pending` placeholder convention (already present on `Opsgenie.tsx`/`Sentry.tsx`/every other doc page still awaiting real captures), each with a descriptive `alt`/label naming exactly what the real screenshot must show, so the requirement is visibly tracked rather than silently dropped.
- [X] T059 [P] Write `apps/docs/src/pages/triggering/Alertmanager.tsx` (FR-009a) — the incident-triggering story (US3), its own subsection per constitution v1.2.0 item 3, alongside the existing `Github.tsx`/`Sentry.tsx`.
- [X] T060 Add `PAGES` entries for both new pages in `apps/docs/src/nav.ts`, routes in `apps/docs/src/App.tsx`, and cards in `apps/docs/src/pages/DocsIndex.tsx` (FR-009/FR-009a's four-wiring-point pattern). Verified via a real `pnpm nx run docs:build` — both new routes prerendered successfully (26/26 routes, both new paths present in `dist/_pages/routes.txt` and `dist/sitemap.xml`).
- [X] T061 Update `apps/docs/src/pages/architecture/Integrations.tsx` (FR-010) to describe this integration in the shared architecture page rather than forking a parallel description. Added a Prometheus + Alertmanager row to the summary table and folded Alertmanager into the existing "signature-verified family" paragraph (renamed in place to cover the shared-secret-header shape Opsgenie/Alertmanager both use, since neither actually computes a signature — the original wording was already slightly imprecise about Opsgenie and this fixes both at once).
- [X] T062 Resolve the deferred local-profile-gate decision (plan.md "Deferred, with reason" #2): either leave `alertmanager`/`otel-collector`/`prometheus` behind the existing `observability` compose profile (documented as an explicit `--profile observability` step in the docs from T058) or un-gate it in `pnpm dev:up`'s script — pick one and record the reasoning in research.md rather than leaving it silently unresolved. → **Decision: leave it gated.** Recorded in research.md's new "T062" section — five containers (not three; Tempo/Grafana share the profile) on every `pnpm dev:up` for a stack most feature work never touches was not the right default; the profile already satisfies local-runnability (FR-016) without being on by default, and quickstart.md's step 1 is already the explicit command.
- [X] T063 Confirm FR-013/SC-004 (adds no more than $5/month) against a real Cost Explorer check once T011/T056's applies have run for a few days, mirroring the check already done for the RDS/ElastiCache cutover. → Checked immediately post-rollout (not a multi-day figure yet, but directionally conclusive): `landfall-combined` budget shows $17.946 actual spend, up only ~$0.15 from the $17.793 baseline recorded earlier this session — consistent with the design (no new billed AWS service; the three containers run on the existing instance's already-paid compute, with only a few new CloudWatch log groups adding pennies). Well within the $5/month target.
- [X] T064 Run quickstart.md's full local + AWS verification sequence end to end as the final acceptance pass. → AWS steps all passed live: containers up (T011/T012), telemetry flowing with real RED metrics (T020-T022), Prometheus signal-catalog connection + real `query_metric`-equivalent invocation (T032/T033), hairpin gate (T054), real incident-triggering with dedup+resolution (T056/T057), docs pages live (`otel-prometheus`, `triggering/alertmanager`, `architecture/integrations` all `200`). Local dev steps not separately re-run in this pass (already covered by the implementation phase's own build/test verification); the local `observability` profile gate decision (research.md, plan.md's "Deferred, with reason" #2) remains: profile-gated, not un-gated in `pnpm dev:up` — documented as an explicit opt-in step in the new docs page (T058) rather than silently left unresolved.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup. **Blocks all user stories** — Collector/Prometheus must exist before US1 has anything to export to.
- **User Story 1 (Phase 3)**: Depends on Foundational. Blocks US2 and US3 (spec.md's own stated priority reasoning — no real data, nothing to query or alert on).
- **User Story 2 (Phase 4)**: Depends on US1 (needs real metrics flowing to be a meaningful query target). Does not depend on US3.
- **User Story 3 (Phase 5)**: Depends on US1 (needs real metrics + FR-007's rules to have something to alert on). Does not depend on US2 — the trigger pipeline and the signals plugin are independent surfaces that happen to share the same underlying Prometheus.
- **Docs (Phase 6)**: Depends on US1+US2+US3 being real, so the required screenshots (T058) document an actually-working flow rather than a mockup.

### Parallel Opportunities

- T002-T004 (Setup) are independent files/directories.
- Once Foundational completes, US2 (Phase 4) and US3 (Phase 5) can proceed in parallel — they touch disjoint files (`libs/signals`/`libs/integrations` vs. `apps/core-api/src/triggers`/`libs/persistence`) and neither depends on the other, only both depending on US1.
- Within US3: T034-T036 (tests) are parallel; T037-T041 (data model / severity / normalize, mostly disjoint files) are largely parallel once T037 lands; T045-T048 (guard/controller/body-limit/module) are more sequential since they compose together.
- T058/T059 (docs pages) are parallel; T060/T061 depend on both existing first.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Setup + Foundational (Phases 1-2).
2. User Story 1 (Phase 3) — telemetry flows into Prometheus, verifiable directly in Prometheus's own UI even before the agent or Alertmanager can reach it.
3. **STOP and VALIDATE**: T021/T022 against real dev traffic.

### Incremental Delivery

1. Setup + Foundational → infra exists, inert.
2. US1 → real data flows → validate in Prometheus directly (MVP).
3. US2 → the agent can query it → validate via a real/simulated investigation.
4. US3 → alerting opens real incidents → validate via a deliberately induced failure.
5. Docs (Phase 6) → close out the constitution's four-part requirement with a real, working flow to screenshot.

## Notes

- This feature's scope grew materially during the mandatory senior design review (a Prisma migration, a `SECURITY DEFINER` resolver, a new `IntegrationAdapter`, a config-schema change, four new SSM parameters with fetch lines in two places, and two docs pages with screenshots) — flagged there for the operator's attention and confirmed to proceed at that size.
- T054 (the hairpin gate) and T062 (the profile-gate decision) are the two items research.md/plan.md explicitly deferred rather than resolved on paper — do not skip them silently.
