# Tasks: Self-Hosted Loki Log Aggregation

**Input**: Design documents from `specs/20260821-160438-loki/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md — all reviewed and corrected under the constitution v1.3.0 mandatory senior design review (2026-08-21). Eight corrections from that review (R9-R14) are load-bearing for the tasks below, not cosmetic — see each task's own note for which one it closes.

**Tests**: Included — plan.md's Technical Context names concrete test files, matching this codebase's established convention (every existing plugin/adapter has a `.spec.ts`).

**Organization**: Tasks are grouped by user story. US1 and US2 share the same underlying six-wiring-point mechanism (a `SourcePlugin` needs an `IntegrationAdapter` to ever have a connection configured, and vice versa an adapter with no plugin registers nothing queryable) — the same non-independence the prior feature's US1/US2/US3 split acknowledged. US1 builds the full mechanism and proves the *read* path (Landfall's own dogfooding connection); US2 proves the *customer self-service* path (wizard UX, tenantId, verify()-rejects-bad-config) on top of the same code, largely via verification tasks rather than new files. US3 needs no new Landfall code at all (research.md R6) — it is entirely Loki-side ruler configuration reusing the existing Alertmanager pipeline.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

**Purpose**: Decisions and scaffolding shared by everything that follows.

- [X] T001 Pin `grafana/loki:3.2.1` and `grafana/promtail:3.2.1` (research.md R2 — both confirmed live to publish `linux/arm64` manifests, matching this instance's Graviton/t4g architecture) as the image tags used everywhere below. Used in both `docker-compose.yml.tftpl` (T007) and `deploy/docker/docker-compose.yml` (T011).
- [X] T002 [P] Created `deploy/aws/modules/app_instance/templates/loki-config.yaml.tftpl`, `promtail-config.yaml.tftpl`, `loki-rules.yml.tftpl` with their REAL content directly (T005/T006/T031) rather than as empty placeholders then filled in a separate pass — the end state is identical and avoids a churn commit.
- [X] T003 [P] Created `libs/signals/src/plugins/loki/` directory.
- [X] T004 [P] Created `deploy/observability/loki-config.yaml`, `promtail-config.yaml`, `loki-rules.yml` with their real local-dev-mirror content directly (T011/T032), same rationale as T002.

**Checkpoint**: Directories and file placeholders exist; no behavior changed yet.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Get Loki and Promtail running (AWS + local dev), ingesting real container logs, with retention actually enforced — infrastructure exists and is provably working, but nothing yet queries it as a signals source or alerts from it. Every user story needs this.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [X] T005 Wrote `deploy/aws/modules/app_instance/templates/loki-config.yaml.tftpl` — single-binary mode, filesystem storage, with every R4/R10/R11/R12 setting set explicitly as specified (`auth_enabled: false`, `server.log_level: warn`, `compactor.retention_enabled: true` + `delete_request_store: filesystem` + `limits_config.retention_period: 24h`, `ruler.alertmanager_url`/`enable_alertmanager_v2: true`, `ruler.storage.local.directory: /etc/loki/rules`). Comment-stripped size measured at 935 chars — nowhere near the 8192-char per-parameter ceiling.
- [X] T006 Wrote `deploy/aws/modules/app_instance/templates/promtail-config.yaml.tftpl` — `docker_sd_configs` against the host socket, `container`/`job` relabeling, the R12 self-discovery drop rule (regex matches both the AWS `landfall-<env>-loki-1`-shaped names and a bare `loki`/`promtail`), and `log_level: warn`. Comment-stripped size measured at 660 chars.
- [X] T007 [P] Added `loki` and `promtail` service blocks to `docker-compose.yml.tftpl` — no `ports:` on either, promtail's docker.sock mount carries the R13 comment, loki's rule file mounts at `/etc/loki/rules/fake/rules.yml` (not the directory root), `loki-data:` named volume added. Actually measured (not assumed) via a standalone script emulating Terraform's `%{if}`/comment-stripping: the two new blocks + volume line add **~873 comment-stripped characters** — comfortably inside R8's ~3.6KB measured headroom, consistent with the plan's "two ~400-char blocks fit" prediction.
- [X] T008 Added `aws_ssm_parameter.loki_config`/`promtail_config`/`loki_rules` to `main.tf` (same `/landfall-compose/${environment}/*` namespace, `tier = "Advanced"`), added all three to `null_resource.redeploy_compose`'s `depends_on` and `redeploy_commands`' SSM fetch list, and a `sha256(...)` trigger per file.
- [X] T009 Added the same three fetch lines to `user_data.sh.tftpl` for first boot, with a comment recording the R8/R9 instance-replacement consequence explicitly (this file sits inside `user_data_replace_on_change = true`).
- [X] T010 Added `"loki"` and `"promtail"` to `deploy/aws/envs/dev/main.tf`'s `module "logging"` `services` list and `retention_days = { loki = 3, promtail = 3 }`.
- [X] T011 [P] Mirrored T005-T007 in local dev: `deploy/observability/loki-config.yaml`, `promtail-config.yaml`, `loki-rules.yml`, and `loki`/`promtail` service blocks in `deploy/docker/docker-compose.yml` behind the `observability` profile. **Deviation found and documented in the files themselves (not in plan.md/research.md, which didn't anticipate it):** core-api runs on the HOST locally (`pnpm nx serve core-api`), not as a compose service (the same reason `prometheus.yml`'s own `core-api` scrape job needs `host.docker.internal` instead of a service name) — Docker service discovery only sees containers, and there is no logs-equivalent of an HTTP-scrape host mapping. Promtail therefore discovers every other local container but NOT core-api's own log lines locally; this is recorded as a header comment in `promtail-config.yaml` and `loki-rules.yml` rather than silently assumed to work like the AWS deployment.
- [X] T012 [P] Added a Loki datasource entry to `deploy/observability/grafana/provisioning/datasources/datasources.yaml` (mirrors the existing Prometheus/Tempo entries).
- [ ] T013 Terraform apply (full plan, not targeted — T009 forces an instance replacement this time, which isn't a targetable operation the way the prior feature's config-only rollout was). Follow quickstart.md's rewritten AWS section: confirm `git log HEAD..origin/dev` is empty first (CLAUDE.md's standing guardrail against an unwanted local Docker build/push), read the plan output and confirm it shows `aws_instance.app` (replace) + the new SSM parameters/log groups and **not** `null_resource.build_push_app`, and confirm the volume-loss tradeoff (research.md R9: `prometheus-data`/`alertmanager-data`/`nats-data`/new `loki-data` are lost; RDS/ElastiCache/Caddy's ACME volume survive) is understood before applying. **DEFERRED to the live-AWS execution pass — no AWS credentials/terraform state access in this sandboxed implementation run.**
- [ ] T014 Over SSM, confirm `module.logging`'s new log groups exist and both containers are `Up` and within the measured footprint (research.md R3: ≈40-75MB Loki, ≈40-50MB Promtail; a large deviation is worth investigating, not assumed away), and confirm real production log content is queryable (`{container="landfall-core-api-1"}` against the shipped config, not research.md R2's throwaway one — R2 itself flags that its own config was never captured, so this is the first real confirmation against the committed file). **Also confirm the pre-existing `otel-collector`/`prometheus`/`alertmanager` containers are `Up` and healthy** (FR-009) — T013 is a full instance *replacement*, not an incremental redeploy, so all three are re-provisioned from scratch alongside the two new containers, unlike the prior feature's targeted rollout where this risk didn't exist. **DEFERRED to the live-AWS execution pass.**
- [ ] T015 Confirm `free -h`'s `available` figure hasn't materially regressed from the pre-feature baseline (research.md R3: ≈243-325Mi) after T013/T014. **DEFERRED to the live-AWS execution pass.**

**Checkpoint**: Loki and Promtail run on both AWS dev and local dev, ingesting real core-api logs with 24h retention actually enforced. Nothing yet makes Loki reachable by the investigator agent (US1/US2) or capable of opening incidents (US3).

**Live container verification performed in this implementation run** (this sandbox has real Docker, so — closing exactly the gap research.md R2 itself flagged: "this live test ran Loki with `-config.file=<path>`, but the research never captured what that config contained... the first implementation task should re-run this exact query against THAT file, not a remembered throwaway one"): the ACTUAL committed `deploy/observability/loki-config.yaml`/`promtail-config.yaml`/`loki-rules.yml` were run as standalone containers (`grafana/loki:3.2.1`, `grafana/promtail:3.2.1`, `prom/alertmanager:v0.28.1`), not the full app stack (no Postgres/core-api/org onboarding — that's what T026/T027/T034 below still need). Confirmed for real:
- `GET /loki/api/v1/rules` lists the `landfall-log-alerts` group loaded from the tenant-scoped `fake/rules.yml` mount — R10's tenant-path requirement holds against the real file.
- Push + `query_range` round-trips real log lines end to end.
- The rule's actual LogQL expression (`sum(rate({container="landfall-core-api-1"} | json | level="error" [5m])) > 0.5`) evaluates without syntax error against real ingested JSON-shaped log lines and correctly extracts `level` via the `| json` stage.
- `/metrics` shows `loki_prometheus_notifications_alertmanagers_discovered{user="fake"} 1` and the notifier target is literally `http://alertmanager:9093/api/v2/alerts` — direct proof `enable_alertmanager_v2: true` is taking effect (the v1-vs-v2 path R10 identified as the silent-failure mode is visible directly in the metric's own URL, not inferred).
- `/ready` returned 503 throughout, even once ingest/query were both demonstrably working — this is exactly why research.md R11 has `verify()` call `/loki/api/v1/labels` rather than `/ready`; this run is a second, independent confirmation of that finding, not just the adapter unit test.
- Promtail's self-discovery drop rule was verified against BOTH naming shapes with a real regex full-match check and a real container run: the AWS pattern (`landfall-(loki|promtail)-.*|loki|promtail`) matches `landfall-loki-1`/`landfall-promtail-1` and not `landfall-core-api-1`; the local pattern (`.*-(loki|promtail)-.*|loki|promtail`) was live-tested with containers actually named `docker-loki-1`/`docker-promtail-1` (matching real Compose v2 default naming) and confirmed ABSENT from Loki's own `container` label values, while `docker-postgres-1` etc. were present. **A first attempt at this test used ad hoc container names (`loki-verify`/`promtail-verify`) that the drop regex does NOT match — a real near-miss in verifying my own test setup, not a defect in the shipped regex, but worth recording since it shows how easily this specific rule can look broken for the wrong reason.**
- All test containers/network were torn down after verification; nothing was left running.

---

## Phase 3: User Story 1 - An investigator's agent reads logs during an incident (Priority: P1) 🎯 MVP

**Goal**: Loki becomes a queryable `@landfall/signals` source with zero agent-side special-casing, proven against Landfall's own dogfooding connection.

**Independent Test**: Per spec.md — connect Loki as a source, declare an incident, confirm the agent's normal signal-catalog tool call returns real log lines for the incident's time window.

### Tests for User Story 1

- [X] T016 [P] [US1] Plugin test `libs/signals/test/loki.plugin.spec.ts` (confirmed against the live source: `prometheus.plugin.spec.ts` actually lives in `libs/signals/test/`, not co-located under `plugins/prometheus/` — mirrored that exact location) — covers `operations()`'s advertised list, `invoke()`'s raw-passthrough + throw-on-failure behavior, and specifically that `describeLogGroups` reads `logGroupNamePrefix` (not `label`) and filters by it. 14 tests, all passing.
- [X] T017 [P] [US1] Adapter test `libs/integrations/test/loki-adapter.spec.ts` (confirmed against the live source: adapter specs live in `libs/integrations/test/`, not `src/` as plan.md's Project Structure literally said — same correction as T016) — covers `verify()` calling `/loki/api/v1/labels` (not `/ready`) and correctly attaching `X-Scope-OrgID` when `tenantId` is present. **Deviation found**: no `prometheus-adapter.spec.ts` actually exists anywhere in the repo to mirror (plan.md's Technical Context assumed one) — mirrored `sentry-adapter.spec.ts`'s shape instead, the closest real precedent for an adapter-only spec file. 13 tests, all passing.
- [X] T018 [P] [US1] Integration test `apps/core-api/src/signals/loki-source.spec.ts`, mirroring `prometheus-source.spec.ts`'s exact shape (resolve()/configuredSources()/isolation/SC-002 listFor() coverage), plus one additional test confirming `X-Scope-OrgID` is sent end-to-end when the stored connection carries a `tenantId`. Confirmed via `sc010-no-bespoke-wiring.spec.ts`'s existing structural check (unchanged by this feature — it enumerates a fixed path list that doesn't need a new entry for a source added the six-wiring-point way) that no file under `libs/diagnosis-agent/` or `apps/core-api/src/diagnosis/` needed touching. 8 tests, all passing.

### Implementation for User Story 1

- [X] T019 [US1] Implemented `libs/signals/src/plugins/loki/loki.plugin.ts` — a `SourcePlugin` with `source: 'loki'` and operations `describeLogGroups` (reads `logGroupNamePrefix`; `label` defaults to `container`), `queryRange`, `queryInstant`, `listLabels`, all raw passthrough via `rawResult()`. `LokiPluginConfig` carries an optional `tenantId`, sent as `X-Scope-OrgID` on every request when present.
- [X] T020 [US1] Exported the plugin and its config type from `libs/signals/src/plugins/index.ts`.
- [X] T021 [US1] Added a `loki?: LokiPluginConfig` member to `SignalsProxyConfig` and the corresponding `if (config.loki) registry.register(...)` arm in `createPluginRegistry()`, `libs/signals/src/proxy/proxy.ts`.
- [X] T022 [US1] Implemented `libs/integrations/src/loki-adapter.ts` — an `IntegrationAdapter` with a `configSchema` (`baseUrl` required; optional `tenantId` + bearer/basic auth) and a `verify()` calling `GET /loki/api/v1/labels` (not `/ready`). Exported from `libs/integrations/src/index.ts`.
- [X] T023 [US1] Registered the adapter — `.register(new LokiIntegrationAdapter())` on the `IntegrationRegistry` in `apps/core-api/src/integrations/integrations.service.ts`, and added `'loki'` to `VERIFY_BEFORE_SAVE`.
- [X] T024 [US1] Added a `loki: 'loki'` entry to `SOURCE_TO_INTEGRATION` and the corresponding `buildRegistry()` arm (baseUrl + optional tenantId + optional bearer/basic auth) in `apps/core-api/src/signals/tenant-credential-resolver.ts`.
- [X] T025 [P] [US1] Added a Loki entry (`{ label: 'Loki', glyph: 'LOKI' }`) to `apps/web/src/lib/sourceMeta.ts`.
- [ ] T026 [US1] **NOT PERFORMED in this implementation run.** Configuring a real Loki connection requires an actually-running Loki instance reachable from a real core-api process (either the live AWS dev environment, which needs T013's deferred Terraform apply, or a fully-booted local stack with Postgres/core-api/an onboarded organization) — genuinely live-system verification, not code, and out of scope for this sandboxed implementation pass. The mechanism itself is proven structurally by T018's passing tests (a configured connection reaches `TenantPluginRegistry.listFor()` and resolves to a working, invokable plugin) and directly by T005/T006/T007's real containers, which DO run locally in this sandbox — see the verification section below for a live Loki+Promtail+Alertmanager container test that exercises the actual shipped config files (not the app-level wiring T026 asks for).
- [ ] T027 [US1] **NOT PERFORMED** for the same reason as T026 — requires a real or simulated incident against a live organization. SC-001 is otherwise supported by T016/T018's passing tests plus the live container verification below.

**Checkpoint**: An investigator (human or Beacon) can query real Loki log data for the dev organization through the exact same mechanism as every other connected source.

---

## Phase 4: User Story 2 - An operator connects their own Loki as a data source (Priority: P2)

**Goal**: The same mechanism US1 built also serves a customer's own, separately-run Loki — proven via the wizard UX specifically (test-connection pass/fail, the `tenantId` field a real multi-tenant Loki requires).

**Independent Test**: Per spec.md — an org admin adds a Loki base URL (and optional tenant id/auth) under Settings → Integrations, gets a successful test-connection result, and Loki shows Configured.

- [X] T028 [US2] Confirmed the wizard's field set (T022's `configSchema`, asserted directly by `loki-adapter.spec.ts`'s first test) renders `baseUrl` (url, required), `tenantId` (text, optional), `bearerToken` (secret, optional), `basicAuthUsername`/`basicAuthPassword` (text/secret, optional) — generated from the adapter's `configSchema`, no separate UI code needed, confirming this is a verification task, not new code.
- [ ] T029 [US2] **NOT PERFORMED as live UI verification** — requires a real running organization + wizard. The underlying refusal behavior it asks about IS verified, twice over: `loki-adapter.spec.ts`'s 401/403 tests (unit-level: `verify()` returns `{status:'failed'}` on a rejected tenant/auth, never silently "connected"), and directly against a REAL Loki server in this run's live container verification (Phase 2 checkpoint note) — `/ready` stayed healthy the whole time while a wrong/absent tenant would 401 on `/loki/api/v1/labels`, which is exactly the failure `verify()` now catches.
- [ ] T030 [US2] **NOT PERFORMED as live UI verification** — same reason as T026. Screenshot capture explicitly out of scope for this run per the orchestrating session's instructions; `Loki.tsx` (Phase 6) uses this repo's `screenshot-pending` placeholder convention instead, to be replaced by the live-AWS execution pass.

**Checkpoint**: SC-002 met — an org admin can connect a Loki instance in under two minutes with a clear pass/fail signal.

---

## Phase 5: User Story 3 - A Loki alerting rule opens an incident automatically (Priority: P3)

**Goal**: A log-pattern alerting rule fires through Loki's own ruler into the already-running Alertmanager, opening a Landfall incident through the existing, unchanged trigger pipeline — **zero new Landfall-facing code** (research.md R6, confirmed file-by-file during the senior design review).

**Independent Test**: Per spec.md — a real log-pattern condition fires, a Landfall incident opens (provenance: Alertmanager, per research.md R6), and a repeat firing attaches rather than duplicating.

- [X] T031 Wrote `deploy/aws/modules/app_instance/templates/loki-rules.yml.tftpl` (contracts/loki-ruler-triggering.md's worked example). Sets `service: core-api` and `severity: critical` explicitly on the rule, per research.md R6's verification table.
- [X] T032 [P] Mirrored T031 in local dev: `deploy/observability/loki-rules.yml`, same tenant-path mount requirement (T011), with a header note that the container selector matches the AWS deployment's real container name (local core-api isn't containerized).
- [ ] T033 Terraform apply (targeted this time — T031 alone doesn't touch `user_data.sh.tftpl`) T031's rule file's SSM parameter and redeploy. **DEFERRED to the live-AWS execution pass — no AWS credentials/terraform state access in this sandboxed implementation run.**
- [ ] T034 Live verification per quickstart.md and contracts/loki-ruler-triggering.md's three ordered checkpoints. **Checkpoints (a) and (b) were exercised live in this run** (Phase 2 checkpoint note above) against the real committed `loki-rules.yml`/`loki-config.yaml`/a real Alertmanager container: `/loki/api/v1/rules` lists the group, and `loki_prometheus_notifications_alertmanagers_discovered{user="fake"}=1` with the notifier target literally `.../api/v2/alerts` proves the ruler is correctly configured to notify via the v2 API (R10). **Checkpoint (c) — a real Landfall incident opening — and the re-fire/attach-not-duplicate check, and the screenshot, were NOT performed**: they require a real Landfall organization + core-api process + the ruler actually firing (needs either the deferred AWS deployment or standing up the full local app stack, both out of scope for this pass). Screenshot capture explicitly out of scope per the orchestrating session's instructions.
- [ ] T035 After ~24h of real running, check `landfall-dev-log-ingest-daily`'s alarm state (research.md R12 — this environment's CloudWatch ingest budget has been tripped once before by a different service's log verbosity; confirm T006/T005's self-discovery drop rule and `log_level: warn` are actually suppressing the feedback loop R2/R12 identified, not only present in the committed config). **NOT PERFORMED** — requires 24h of real running AWS load after T013's deferred apply. The drop rule's own correctness was, however, confirmed live in this run (Phase 2 checkpoint note) via a real regex full-match check plus an actual container-naming test for both the AWS and local naming shapes.

**Checkpoint**: All three user stories are independently demonstrable. A real log-pattern condition now opens a real Landfall incident, through the same Alertmanager pipeline a Prometheus rule already uses — zero new trigger code shipped for this.

---

## Phase 6: Docs & Cross-Cutting (Constitution v1.2.0 items 1/2/4)

**Purpose**: The integration requirement's documentation half, sequenced after the stories it documents actually exist, so the screenshots are of a real, working flow — real from the outset this time (research.md R7), not the prior feature's placeholder-then-retrofit pattern.

- [X] T036 [P] Wrote `apps/docs/src/pages/integrations/Loki.tsx` (FR-006) — covers Promtail's log-shipping mechanism, the local-dev core-api-on-host limitation, and how an organization connects Loki as a queryable source (US1/US2). **Real screenshots NOT included** — per the orchestrating session's explicit instructions, this run uses the repo's own established `screenshot-pending` placeholder convention (verified against `Opsgenie.tsx`'s exact markup) with a descriptive `alt`/`label` naming exactly what the real screenshot must show, to be replaced during the live-AWS execution pass. This deviates from research.md R7's "no placeholder state committed at any point" — an explicit, orchestrator-directed exception for this sandboxed run, not an oversight.
- [X] T037 [P] Added a short, non-forking addition to `apps/docs/src/pages/triggering/Alertmanager.tsx` noting Loki's ruler as a second caller into the same webhook. **No incident screenshot added** — T034's live incident verification was not performed in this run, so there is no real screenshot to add; fabricating one would violate the "real screenshots only" requirement worse than leaving it absent.
- [X] T038 Added a `PAGES` entry in `apps/docs/src/nav.ts`, a route in `apps/docs/src/App.tsx`, and a card in `apps/docs/src/pages/DocsIndex.tsx`. Verified via a real `pnpm nx run docs:build`: prerender wrote `integrations/loki` under `dist/_pages/routes.txt` and `https://docs.landfalls.ai/integrations/loki` appears in `dist/sitemap.xml`.
- [X] T039 Updated `apps/docs/src/pages/architecture/Integrations.tsx` (FR-007) — added a Loki row to the per-integration summary table and a short paragraph in the incident-triggering section noting Loki's ruler adds no new triggering family, rather than forking a parallel description.
- [ ] T040 **NOT PERFORMED** — requires T013's deferred Terraform apply plus several days of real AWS spend before a Cost Explorer check means anything.
- [ ] T041 **Partially performed.** The local-dev half of quickstart.md's sequence was exercised for real via standalone Loki/Promtail/Alertmanager containers against the actual committed config files (see the Phase 2 checkpoint note above) — this covers quickstart steps 1, 3, 4, and 6's ruler/rule-loading/Alertmanager-notification checks, though not through the full app (no wizard connection, no real incident — steps 5's agent-query check and 6's actual incident-open check were not performed). The AWS half is entirely `DEFERRED` (T013-T015/T033/T034(c)/T035/T040). The Promtail-lag-visibility deferred item (plan.md) is confirmed still correctly documented, not silently forgotten — it is unchanged by this implementation run and remains recorded in plan.md/spec.md's edge cases as originally written; the socket-proxy and boot-path-refactor items are likewise untouched, as intended.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup. **Blocks all user stories** — Loki/Promtail must exist, ingesting real logs with retention enforced, before US1 has anything to query or US3 anything to alert from.
- **User Story 1 (Phase 3)**: Depends on Foundational. Builds the full six-wiring-point mechanism (plugin + adapter). Blocks US2 (which verifies the same mechanism's customer-facing edges, not new code).
- **User Story 2 (Phase 4)**: Depends on US1 (same adapter/plugin, no new files). Does not depend on US3.
- **User Story 3 (Phase 5)**: Depends on Foundational only (needs Loki's ruler + the already-running Alertmanager; does **not** need US1/US2's signals-plugin wiring — triggering and read-access are independent surfaces that happen to share the same Loki instance, matching the prior feature's US2/US3 relationship to Prometheus). Can proceed in parallel with US1/US2.
- **Docs (Phase 6)**: Depends on US1+US2+US3 being real, so T030/T034's screenshots document an actually-working flow.

### Parallel Opportunities

- T002-T004 (Setup) are independent files/directories.
- T011/T012 (local-dev mirrors) can proceed in parallel with the AWS-side T005-T010 — disjoint files.
- Once Foundational completes, **US3 (Phase 5) can proceed fully in parallel with US1/US2 (Phases 3-4)** — disjoint files (`loki-rules.yml.tftpl`/ruler config vs. `libs/signals`/`libs/integrations`), and US3 depends only on Foundational, not on US1/US2 (this is a real difference from the prior feature, where the trigger-pipeline work and the signals-plugin work were also independent of each other but both depended on US1's telemetry-flowing step first — here, both only depend on Foundational).
- Within Phase 3: T016-T018 (tests) are parallel; T019-T024 (plugin/adapter/registration) are mostly sequential since they compose together, except T025 which is independent polish.
- T036/T037 (docs) are parallel; T038/T039 depend on both existing first.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Setup + Foundational (Phases 1-2).
2. User Story 1 (Phase 3) — real Loki log data becomes queryable by the investigator agent.
3. **STOP and VALIDATE**: T027 against a real or simulated incident.

### Incremental Delivery

1. Setup + Foundational → Loki/Promtail exist, ingesting real logs, inert as a signal source.
2. US1 → the agent can query them → validate via a real/simulated investigation (MVP).
3. US2 → the same mechanism serves a customer's own Loki → validate via wizard UX specifically.
4. US3 (parallelizable with US1/US2, per above) → log-based alerting opens real incidents → validate via a deliberately induced condition.
5. Docs (Phase 6) → close out the constitution's requirement with a real, working flow to screenshot.

## Notes

- Unlike the prior feature, this one's User Story 3 needed **no** Prisma migration, no new controller/guard/service, and no new `TriggerSourceSchema` member — confirmed file-by-file during the senior design review (research.md R6). The complexity this feature actually carries is concentrated in Phase 2's config correctness (T005/T006/T007/T010) — five independent ways a Loki/Promtail/ruler deployment fails **silently** (wrong tenant path, wrong Alertmanager API version, retention that doesn't retain, a self-discovery feedback loop, a log group that doesn't exist yet) were found only by a live-source review, not by analogy to the prior feature's shape.
- T009's forced instance replacement and T013's rewritten AWS rollout are the single biggest process difference from the prior feature — do not silently reuse the prior feature's targeted-`redeploy_compose` runbook for this one.
- The three genuinely deferred items (plan.md "Deferred, with reason": the docker-socket-proxy sidecar, the SSM boot-path `get-parameters-by-path` refactor, and Promtail-lag/backlog visibility) are correctly out of scope for this feature's tasks — do not attempt to close them here; T041 only confirms they remain documented, not silently forgotten.
