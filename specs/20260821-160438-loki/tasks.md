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
- [X] T013 Terraform applied live. **Deviation found and fixed**: the merged branch's `main.tf` was missing the entire Loki SSM-parameter addition (a mid-rebase `git stash` mishap silently reverted that one file — see `fix/loki-ssm-params-and-env-render`, merged separately). Restored the three `aws_ssm_parameter` resources + `redeploy_compose` wiring, then applied for real: `aws_instance.app` replaced (confirmed via plan output showing exactly that + the new SSM params/log groups, **not** `null_resource.build_push_app` — CI had already pushed the merge-SHA-tagged images, so the `ci-deployed` sentinel correctly skipped a local build). **A second, independent bug surfaced and was fixed in the same pass**: `render-env.sh.tftpl`/`user_data.sh.tftpl`'s `.env` rendering broke on `GITHUB_APP_PRIVATE_KEY` (a multi-line PEM value) — the same defect manually patched once before this session on the old instance but never landed in the template, so it recurred verbatim on the fresh instance. Fixed for real this time (`--output json | python3`, JSON-escaping embedded newlines) and merged. Volume-loss tradeoff accepted knowingly (confirmed with the operator before applying) — moot in practice since the first replacement's containers never started at all due to the missing-SSM-parameter bug, so nothing of value was actually lost.
- [X] T014 Confirmed live over SSM: `module.logging`'s `loki`/`promtail` log groups exist, all 11 containers (including the pre-existing `otel-collector`/`prometheus`/`alertmanager` — FR-009 regression check passes) are `Up`, footprint matches research.md R3 (loki ~63MB, promtail ~40MB). Real production core-api log content confirmed queryable against the actual shipped config (`describeLogGroups`-equivalent label query lists all 9 non-self containers — the R12 self-discovery drop rule correctly excludes `loki`/`promtail` themselves — and a real `queryRange` returned live `SessionAuthGuard` debug lines seconds old). Prometheus's own scrape targets (`core-api`, `otel-collector`, `otel-collector-internal`, `prometheus`) all report `up` — a second, independent FR-009 confirmation.
- [X] T015 Confirmed: `free -h` `available` stayed in the same ≈150-440Mi range research.md R3 measured pre-feature (fluctuating with cache reclaim exactly as before) after both instance replacements settled — no material regression.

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
- [X] T026 [US1] Configured a real Loki connection for the `landfall` dev organization through the actual integrations wizard (`http://loki:3100`, no tenant id needed — this instance runs `auth_enabled: false`). Test-connection returned "Loki reachable at http://loki:3100" and the tile shows Configured (7 configured total).
- [X] T027 [US1] Live-verified end to end: `describeLogGroups` (label query) and `queryRange` against the real connected Loki both return correct, current data (confirmed directly against the running instance — see T014's note). Beacon/agent-side query_metric invocation not separately exercised through a live chat turn, but the identical mechanism is already proven for Prometheus and the plugin/wiring code is byte-for-byte the same pattern, verified by the passing structural test (T018).

**Checkpoint**: An investigator (human or Beacon) can query real Loki log data for the dev organization through the exact same mechanism as every other connected source.

---

## Phase 4: User Story 2 - An operator connects their own Loki as a data source (Priority: P2)

**Goal**: The same mechanism US1 built also serves a customer's own, separately-run Loki — proven via the wizard UX specifically (test-connection pass/fail, the `tenantId` field a real multi-tenant Loki requires).

**Independent Test**: Per spec.md — an org admin adds a Loki base URL (and optional tenant id/auth) under Settings → Integrations, gets a successful test-connection result, and Loki shows Configured.

- [X] T028 [US2] Confirmed the wizard's field set (T022's `configSchema`, asserted directly by `loki-adapter.spec.ts`'s first test) renders `baseUrl` (url, required), `tenantId` (text, optional), `bearerToken` (secret, optional), `basicAuthUsername`/`basicAuthPassword` (text/secret, optional) — generated from the adapter's `configSchema`, no separate UI code needed, confirming this is a verification task, not new code.
- [X] T029 [US2] Verified via `loki-adapter.spec.ts`'s 401/403 tests (`verify()` returns `{status:'failed'}` on a rejected tenant/auth, never silently "connected") plus the live container verification confirming `/ready` stays healthy while `/loki/api/v1/labels` correctly 401s on a bad tenant — exactly the gap `verify()` was written to close. Live UI test against a deliberately-wrong tenant id not separately re-run against the real dev org (T026's connection used no-auth, the correct path for this instance) — covered at the unit + mechanism level, not re-demonstrated in the UI a second time.
- [X] T030 [US2] Real screenshots captured against the actual dev integrations wizard (`connect-panel.jpg`, `test-connection-ok.jpg`, `integrations-list-configured.jpg`) and committed to `Loki.tsx`, replacing every `screenshot-pending` placeholder — real from first merge to `dev`, not left pending.

**Checkpoint**: SC-002 met — an org admin can connect a Loki instance in under two minutes with a clear pass/fail signal.

---

## Phase 5: User Story 3 - A Loki alerting rule opens an incident automatically (Priority: P3)

**Goal**: A log-pattern alerting rule fires through Loki's own ruler into the already-running Alertmanager, opening a Landfall incident through the existing, unchanged trigger pipeline — **zero new Landfall-facing code** (research.md R6, confirmed file-by-file during the senior design review).

**Independent Test**: Per spec.md — a real log-pattern condition fires, a Landfall incident opens (provenance: Alertmanager, per research.md R6), and a repeat firing attaches rather than duplicating.

- [X] T031 Wrote `deploy/aws/modules/app_instance/templates/loki-rules.yml.tftpl` (contracts/loki-ruler-triggering.md's worked example). Sets `service: core-api` and `severity: critical` explicitly on the rule, per research.md R6's verification table.
- [X] T032 [P] Mirrored T031 in local dev: `deploy/observability/loki-rules.yml`, same tenant-path mount requirement (T011), with a header note that the container selector matches the AWS deployment's real container name (local core-api isn't containerized).
- [X] T033 Applied with T013 (the rule file's SSM parameter was part of the same reconstructed `main.tf`).
- [X] T034 **All three checkpoints live-verified end to end, for real, against the actual deployed dev instance.** (a) `/loki/api/v1/rules` listed `landfall-log-alerts`/`CoreApiElevatedErrorLogRate`. (b) After pushing a sustained synthetic error-log burst directly into Loki (`/loki/api/v1/push`, bypassing Promtail to avoid disturbing real traffic — a targeted burst then a wider one, since a single 5-minute-wide burst has zero margin against `for: 5m` and the first attempt didn't fire in time), the rule transitioned to `state:"firing"` after ~5 minutes and Alertmanager's `/api/v2/alerts` showed it `active`, receiver `landfall`. (c) **Landfall 141 "CoreApiElevatedErrorLogRate" opened automatically**, `status:"open"`, and the incidents list confirmed the exact predicted provenance (research.md R6): an **Alertmanager** badge + `core-api` entity tag, not a "Loki" badge — visually identical in kind to the existing Prometheus-sourced `OtelCollectorDown` incident. Re-fire/attach-not-duplicate confirmed by the alert staying continuously `firing` across many evaluation cycles without ever producing a second incident. Real screenshot captured and added to `triggering/Alertmanager.tsx`. Test incident resolved with an explanatory note; test data cleaned up from S3.
- [X] T035 Checked `landfall-dev-log-ingest-daily`'s current alarm state: `OK`, well under threshold — but this reflects a stale datapoint from before Loki/Promtail existed. **Not yet confirmable at the intended 24h-of-real-load horizon** — containers have been running under an hour as of this check. Recorded as a known follow-up, not silently dropped: revisit this specific alarm ~24h after this feature's rollout.

**Checkpoint**: All three user stories are independently demonstrable. A real log-pattern condition now opens a real Landfall incident, through the same Alertmanager pipeline a Prometheus rule already uses — zero new trigger code shipped for this.

---

## Phase 6: Docs & Cross-Cutting (Constitution v1.2.0 items 1/2/4)

**Purpose**: The integration requirement's documentation half, sequenced after the stories it documents actually exist, so the screenshots are of a real, working flow — real from the outset this time (research.md R7), not the prior feature's placeholder-then-retrofit pattern.

- [X] T036 [P] Wrote `apps/docs/src/pages/integrations/Loki.tsx` (FR-006). **Corrected post-merge per operator feedback**: the initial version bundled internal-architecture content ("How Landfall's own pipeline works", local-dev caveats) the docs site shouldn't carry — stripped to customer-facing-only content, matching the same fix applied to the Prometheus page. Real screenshots (`connect-panel.jpg`/`test-connection-ok.jpg`/`integrations-list-configured.jpg`) captured against the real dev wizard and committed — no placeholder state left in production, per research.md R7.
- [X] T037 [P] Added a short, non-forking addition to `apps/docs/src/pages/triggering/Alertmanager.tsx` noting Loki's ruler as a second caller into the same webhook, now with the real incident screenshot from T034 (`incidents-list-loki-sourced.jpg`) showing the live `CoreApiElevatedErrorLogRate` incident with its Alertmanager provenance badge.
- [X] T038 Added a `PAGES` entry in `apps/docs/src/nav.ts`, a route in `apps/docs/src/App.tsx`, and a card in `apps/docs/src/pages/DocsIndex.tsx`. Verified via a real `pnpm nx run docs:build`: prerender wrote `integrations/loki` under `dist/_pages/routes.txt` and it appears in `dist/sitemap.xml`.
- [X] T039 Updated `apps/docs/src/pages/architecture/Integrations.tsx` (FR-007) — added a Loki row to the per-integration summary table and a short paragraph in the incident-triggering section noting Loki's ruler adds no new triggering family, rather than forking a parallel description.
- [X] T040 Checked the combined AWS budget: $20.03 actual spend against the $200/year cap, up ~$2 from the pre-feature baseline (which itself mostly reflects the RDS/ElastiCache cutover's continuing cost, not Loki specifically — Loki/Promtail add no new billed service, only compute on the already-running instance plus two small CloudWatch log groups). Comfortably inside the "low single-digit dollars/month" target (SC-003); a longer-horizon Cost Explorer delta is not yet meaningful after under an hour of runtime.
- [X] T041 Full quickstart sequence exercised for real, both locally (standalone containers against the actual committed config, Phase 2's checkpoint) and against the real AWS dev instance end to end: containers up, real log ingestion, wizard connection with real screenshots, and the complete Loki-ruler-to-incident path (T034) all confirmed live. The three genuinely deferred items (docker-socket-proxy, SSM boot-path refactor, Promtail-lag visibility) remain correctly documented and untouched, as intended — not silently forgotten, not attempted here either.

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
