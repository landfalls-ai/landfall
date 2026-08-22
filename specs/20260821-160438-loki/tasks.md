# Tasks: Self-Hosted Loki Log Aggregation

**Input**: Design documents from `specs/20260821-160438-loki/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md — all reviewed and corrected under the constitution v1.3.0 mandatory senior design review (2026-08-21). Eight corrections from that review (R9-R14) are load-bearing for the tasks below, not cosmetic — see each task's own note for which one it closes.

**Tests**: Included — plan.md's Technical Context names concrete test files, matching this codebase's established convention (every existing plugin/adapter has a `.spec.ts`).

**Organization**: Tasks are grouped by user story. US1 and US2 share the same underlying six-wiring-point mechanism (a `SourcePlugin` needs an `IntegrationAdapter` to ever have a connection configured, and vice versa an adapter with no plugin registers nothing queryable) — the same non-independence the prior feature's US1/US2/US3 split acknowledged. US1 builds the full mechanism and proves the *read* path (Landfall's own dogfooding connection); US2 proves the *customer self-service* path (wizard UX, tenantId, verify()-rejects-bad-config) on top of the same code, largely via verification tasks rather than new files. US3 needs no new Landfall code at all (research.md R6) — it is entirely Loki-side ruler configuration reusing the existing Alertmanager pipeline.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

**Purpose**: Decisions and scaffolding shared by everything that follows.

- [ ] T001 Pin `grafana/loki:3.2.1` and `grafana/promtail:3.2.1` (research.md R2 — both confirmed live to publish `linux/arm64` manifests, matching this instance's Graviton/t4g architecture) as the image tags used everywhere below.
- [ ] T002 [P] Create `deploy/aws/modules/app_instance/templates/loki-config.yaml.tftpl`, `promtail-config.yaml.tftpl`, `loki-rules.yml.tftpl` as empty placeholder files (populated in Phase 2/5).
- [ ] T003 [P] Create `libs/signals/src/plugins/loki/` directory.
- [ ] T004 [P] Create `deploy/observability/loki-config.yaml`, `promtail-config.yaml`, `loki-rules.yml` as empty placeholder files (local-dev mirrors).

**Checkpoint**: Directories and file placeholders exist; no behavior changed yet.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Get Loki and Promtail running (AWS + local dev), ingesting real container logs, with retention actually enforced — infrastructure exists and is provably working, but nothing yet queries it as a signals source or alerts from it. Every user story needs this.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T005 Write `deploy/aws/modules/app_instance/templates/loki-config.yaml.tftpl` — single-binary mode, filesystem storage. MUST set explicitly (do not inherit defaults): `auth_enabled: false` (research.md R11 — the setting that decided R2's live test succeeded, never itself recorded until this review), `server.log_level: warn` (research.md R12 — Loki's default `info` narrates every push/query, which becomes a CloudWatch-ingest and self-discovery feedback-loop problem per T010), `compactor.retention_enabled: true` + `delete_request_store: filesystem` alongside `limits_config.retention_period: 24h` (research.md R4 — **mandatory**: `retention_period` alone deletes nothing, so skipping this ships FR-003 unmet, silently), `ruler.alertmanager_url: http://alertmanager:9093` + `ruler.enable_alertmanager_v2: true` (research.md R10 — `enable_alertmanager_v2` is mandatory, not optional; left at its `false` default, Loki's ruler posts to Alertmanager's removed v1 API and every notification silently 404s), `ruler.storage.local.directory: /etc/loki/rules`.
- [ ] T006 Write `deploy/aws/modules/app_instance/templates/promtail-config.yaml.tftpl` — `docker_sd_configs` against `unix:///var/run/docker.sock`, relabel `container`/`job` (research.md R2's proven config). MUST add a `relabel_configs` **drop** rule for container names matching `loki`/`promtail` (research.md R12 — Promtail's Docker SD discovers *all* containers including itself and Loki, which without this drop rule ships Loki's own push-rejection log lines back into Loki, logged again by Promtail — a feedback loop, not hypothetical: R2 already observed the underlying rejection pattern live). Also set `server.log_level: warn` (research.md R12).
- [ ] T007 [P] Add `loki` and `promtail` service blocks to `deploy/aws/modules/app_instance/templates/docker-compose.yml.tftpl` — **no `ports:` mapping on either** (only `caddy` publishes host ports today). `promtail` needs a **read-only bind mount of `/var/run/docker.sock`** — a terse comment MUST note this is functionally root on the host despite `:ro` (research.md R13 — `:ro` constrains the socket file, not the Docker API reachable through it; this is the only container on this instance needing that access). `loki`'s rule file (T005's `ruler` config references it) mounts at the **tenant-scoped path `/etc/loki/rules/fake/rules.yml`**, not the directory root (research.md R10 — `fake` is the literal tenant id under `auth_enabled: false`; a file at the root loads zero rule groups, silently). Add a `loki-data:` named volume.
- [ ] T008 In `deploy/aws/modules/app_instance/main.tf`, add one `aws_ssm_parameter` per new config file under `/landfall-compose/${environment}/*` (research.md R8's established pattern — comment-stripped, `tier = "Advanced"`; confirmed live during review that ~3.6KB of the 8192-char ceiling remains free after comment-stripping, so two more service blocks fit comfortably), add each to `null_resource.redeploy_compose`'s `depends_on` and its SSM fetch commands, and a `sha256(...)` trigger per file.
- [ ] T009 Add the same fetch lines to `deploy/aws/modules/app_instance/templates/user_data.sh.tftpl` for first boot. **This is not incidental** (research.md R8/R9): `aws_instance.app` sets `user_data_replace_on_change = true` (main.tf:277), so this specific change forces a **full dev app instance replacement** on the next apply, not a targeted `redeploy_compose`. Confirm this consequence is understood before T012 (see quickstart.md's AWS section, rewritten around this).
- [ ] T010 In `deploy/aws/envs/dev/main.tf`, add `"loki"` and `"promtail"` to `module "logging"`'s `services` list (research.md R9 — **corrected from the plan's original "no new variables expected"**, which was wrong in the way that produces a dead deployment: `awslogs-create-group: "false"` means a container whose log group isn't already a Terraform-managed group **never starts at all**, and this fails silently as "the container won't come up," not as an obvious logging misconfiguration). Also add `retention_days = { loki = 3, promtail = 3 }` (research.md R9/R12 — the "volume, not value" tier the rest of the observability stack already uses; not fatal to omit, but doubles CloudWatch cost for telemetry-about-telemetry otherwise).
- [ ] T011 [P] Mirror T005-T007 in local dev: `deploy/observability/loki-config.yaml`, `deploy/observability/promtail-config.yaml`, `deploy/observability/loki-rules.yml` (same `fake/` tenant-path requirement for the bind mount), and add `loki`/`promtail` service blocks to `deploy/docker/docker-compose.yml` behind the existing `observability` profile (no new profile-gate decision — inherited from the prior feature).
- [ ] T012 [P] Add a Loki datasource entry to `deploy/observability/grafana/provisioning/datasources/datasources.yaml` (5 lines, mirrors the existing Prometheus/Tempo entries) — small completeness win for local Grafana Explore, not gated on any FR.
- [ ] T013 Terraform apply (full plan, not targeted — T009 forces an instance replacement this time, which isn't a targetable operation the way the prior feature's config-only rollout was). Follow quickstart.md's rewritten AWS section: confirm `git log HEAD..origin/dev` is empty first (CLAUDE.md's standing guardrail against an unwanted local Docker build/push), read the plan output and confirm it shows `aws_instance.app` (replace) + the new SSM parameters/log groups and **not** `null_resource.build_push_app`, and confirm the volume-loss tradeoff (research.md R9: `prometheus-data`/`alertmanager-data`/`nats-data`/new `loki-data` are lost; RDS/ElastiCache/Caddy's ACME volume survive) is understood before applying. **DEFERRED to the live-AWS execution pass.**
- [ ] T014 Over SSM, confirm `module.logging`'s new log groups exist and both containers are `Up` and within the measured footprint (research.md R3: ≈40-75MB Loki, ≈40-50MB Promtail; a large deviation is worth investigating, not assumed away), and confirm real production log content is queryable (`{container="landfall-core-api-1"}` against the shipped config, not research.md R2's throwaway one — R2 itself flags that its own config was never captured, so this is the first real confirmation against the committed file). **Also confirm the pre-existing `otel-collector`/`prometheus`/`alertmanager` containers are `Up` and healthy** (FR-009) — T013 is a full instance *replacement*, not an incremental redeploy, so all three are re-provisioned from scratch alongside the two new containers, unlike the prior feature's targeted rollout where this risk didn't exist. **DEFERRED to the live-AWS execution pass.**
- [ ] T015 Confirm `free -h`'s `available` figure hasn't materially regressed from the pre-feature baseline (research.md R3: ≈243-325Mi) after T013/T014. **DEFERRED to the live-AWS execution pass.**

**Checkpoint**: Loki and Promtail run on both AWS dev and local dev, ingesting real core-api logs with 24h retention actually enforced. Nothing yet makes Loki reachable by the investigator agent (US1/US2) or capable of opening incidents (US3).

---

## Phase 3: User Story 1 - An investigator's agent reads logs during an incident (Priority: P1) 🎯 MVP

**Goal**: Loki becomes a queryable `@landfall/signals` source with zero agent-side special-casing, proven against Landfall's own dogfooding connection.

**Independent Test**: Per spec.md — connect Loki as a source, declare an incident, confirm the agent's normal signal-catalog tool call returns real log lines for the incident's time window.

### Tests for User Story 1

- [ ] T016 [P] [US1] Plugin test `libs/signals/test/loki.plugin.spec.ts` (mirroring where `prometheus.plugin.spec.ts`/`github.plugin.spec.ts` actually live, confirmed against the live source, not necessarily co-located under `plugins/loki/`) — covers `operations()`'s advertised list, `invoke()`'s raw-passthrough + throw-on-failure behavior, and specifically that `describeLogGroups` reads `logGroupNamePrefix` (not `label`) and filters by it (research.md R5 — the corrected, load-bearing param name; the test should assert this explicitly rather than only exercising the happy path, since `PrometheusPlugin.listMetrics` shipped the equivalent bug unnoticed).
- [ ] T017 [P] [US1] Adapter test `libs/integrations/src/loki-adapter.spec.ts` — covers `verify()` calling `/loki/api/v1/labels` (not `/ready` — research.md R11) and correctly attaching `X-Scope-OrgID` when `tenantId` is present.
- [ ] T018 [P] [US1] Integration test confirming the six wiring points actually let a configured connection reach the agent's capability list — structural, in the spirit of `apps/core-api/src/signals/sc010-no-bespoke-wiring.spec.ts` (no file under `libs/diagnosis-agent/` or `apps/core-api/src/diagnosis/` in this feature's diff). Mirror `prometheus-source.spec.ts`'s exact shape.

### Implementation for User Story 1

- [ ] T019 [US1] Implement `libs/signals/src/plugins/loki/loki.plugin.ts` — a `SourcePlugin` (contracts/loki-signal-plugin.md) with `source: 'loki'` and operations `describeLogGroups` (reads `logGroupNamePrefix` per T016; `label` defaults to `container`), `queryRange`, `queryInstant`, `listLabels`, all raw passthrough via `rawResult()`. `LokiPluginConfig` carries an optional `tenantId`, sent as `X-Scope-OrgID` on every request when present (research.md R11).
- [ ] T020 [US1] Export the plugin and its config type from `libs/signals/src/plugins/index.ts`.
- [ ] T021 [US1] Add a `loki?: LokiPluginConfig` member to `SignalsProxyConfig` and the corresponding `if (config.loki) registry.register(...)` arm in `createPluginRegistry()`, `libs/signals/src/proxy/proxy.ts`.
- [ ] T022 [US1] Implement `libs/integrations/src/loki-adapter.ts` — an `IntegrationAdapter` with a `configSchema` (`baseUrl` required; optional `tenantId` + bearer/basic auth) and a `verify()` calling `GET /loki/api/v1/labels` (research.md R11 — **not** `/ready`, which cannot detect the tenant/auth failure spec.md US2 acceptance scenario 2 forbids shipping unverified). Export it from `libs/integrations/src/index.ts`.
- [ ] T023 [US1] Register the adapter — `.register(new LokiIntegrationAdapter())` on the `IntegrationRegistry` in `apps/core-api/src/integrations/integrations.service.ts`, with `VERIFY_BEFORE_SAVE` (the `/loki/api/v1/labels` call is cheap).
- [ ] T024 [US1] Add a `loki: 'loki'` entry to `SOURCE_TO_INTEGRATION` and the corresponding `buildRegistry()` arm in `apps/core-api/src/signals/tenant-credential-resolver.ts` (without this, T019-T023 register a plugin no organization can ever configure).
- [ ] T025 [P] [US1] Optional: add a Loki entry to `apps/web/src/lib/sourceMeta.ts` (has a graceful raw-string fallback — polish, not a blocker).
- [ ] T026 [US1] Configure a real Loki connection for the dev organization (`baseUrl: http://loki:3100`, no `tenantId` needed — Landfall's own instance runs `auth_enabled: false`).
- [ ] T027 [US1] Live verification per quickstart.md: confirm the Loki source appears in the dev org's capability listing, and that a real or simulated incident's query against `source: 'loki'` (`describeLogGroups` and `queryRange`) returns real core-api log lines for that time window (SC-001).

**Checkpoint**: An investigator (human or Beacon) can query real Loki log data for the dev organization through the exact same mechanism as every other connected source.

---

## Phase 4: User Story 2 - An operator connects their own Loki as a data source (Priority: P2)

**Goal**: The same mechanism US1 built also serves a customer's own, separately-run Loki — proven via the wizard UX specifically (test-connection pass/fail, the `tenantId` field a real multi-tenant Loki requires).

**Independent Test**: Per spec.md — an org admin adds a Loki base URL (and optional tenant id/auth) under Settings → Integrations, gets a successful test-connection result, and Loki shows Configured.

- [ ] T028 [US2] Confirm the wizard's field set (from T022's `configSchema`) renders `baseUrl` (required), `tenantId` (optional), and bearer/basic auth (optional, mutually exclusive with bearer taking precedence) — this is generated from the adapter's `configSchema`, not a separate UI to build, so this task is a verification, not new code.
- [ ] T029 [US2] Live verification: attempt a connection with a deliberately wrong `tenantId` (or none, against a Loki that requires one) and confirm the save is **refused with a clear reason**, not stored as "configured but unverified" — the exact failure mode research.md R11 identified `/ready` as unable to catch, now exercised against the corrected `verify()` from T022.
- [ ] T030 [US2] Live verification: a correctly configured connection (matching T026's dogfooding case, or a second throwaway Loki instance if one is easy to stand up for the test) saves successfully and shows Configured in the integrations list. **Screenshot this** (`connect-panel.jpg`, `test-connection-ok.jpg`, `integrations-list-configured.jpg` — same three-shot pattern as `OtelPrometheus.tsx`) for the docs page, real from the outset (FR-006/research.md R7 — no placeholder state at any point, unlike the prior feature's initial ship).

**Checkpoint**: SC-002 met — an org admin can connect a Loki instance in under two minutes with a clear pass/fail signal.

---

## Phase 5: User Story 3 - A Loki alerting rule opens an incident automatically (Priority: P3)

**Goal**: A log-pattern alerting rule fires through Loki's own ruler into the already-running Alertmanager, opening a Landfall incident through the existing, unchanged trigger pipeline — **zero new Landfall-facing code** (research.md R6, confirmed file-by-file during the senior design review).

**Independent Test**: Per spec.md — a real log-pattern condition fires, a Landfall incident opens (provenance: Alertmanager, per research.md R6), and a repeat firing attaches rather than duplicating.

- [ ] T031 Write `deploy/aws/modules/app_instance/templates/loki-rules.yml.tftpl` (contracts/loki-ruler-triggering.md's worked example — an elevated `level="error"` log rate for `container="landfall-core-api-1"`). MUST set `service:`/`job:` and `severity:` labels explicitly on the rule (research.md R6's verification table: `normalizeAlertmanager` derives the entity hint from `service`→`job`, and Prometheus attaches `job` automatically from its scrape target but a LogQL aggregation has no such default — omitting this ships an incident with empty `entityHints`; `alertmanagerSeverity` floors to `sev3` when the label is absent).
- [ ] T032 [P] Mirror T031 in local dev: `deploy/observability/loki-rules.yml`, same tenant-path mount requirement (T011).
- [ ] T033 Terraform apply (targeted this time — T031 alone doesn't touch `user_data.sh.tftpl`) T031's rule file's SSM parameter and redeploy. **DEFERRED to the live-AWS execution pass.**
- [ ] T034 Live verification per quickstart.md and contracts/loki-ruler-triggering.md's three ordered checkpoints (**do not skip the ordering** — a misconfigured ruler fails silently, and checking in order localizes which stage broke): (a) `GET <loki>/loki/api/v1/rules` lists the `landfall-log-alerts` group (catches a tenant-path mistake), (b) `GET <alertmanager>/api/v2/alerts` shows the alert arriving (catches a missed `enable_alertmanager_v2`), (c) a real Landfall incident opens, attributed to **Alertmanager** (not a new "Loki" provenance value — research.md R6), with the rule's own `service`/`summary` distinguishing it as log-origin. Re-fire and confirm attach-not-duplicate (SC-004). **Screenshot the resulting incident** in the incidents list, same pattern as the existing Alertmanager-sourced incident screenshot on `Alertmanager.tsx`.
- [ ] T035 After ~24h of real running, check `landfall-dev-log-ingest-daily`'s alarm state (research.md R12 — this environment's CloudWatch ingest budget has been tripped once before by a different service's log verbosity; confirm T006/T005's self-discovery drop rule and `log_level: warn` are actually suppressing the feedback loop R2/R12 identified, not only present in the committed config).

**Checkpoint**: All three user stories are independently demonstrable. A real log-pattern condition now opens a real Landfall incident, through the same Alertmanager pipeline a Prometheus rule already uses — zero new trigger code shipped for this.

---

## Phase 6: Docs & Cross-Cutting (Constitution v1.2.0 items 1/2/4)

**Purpose**: The integration requirement's documentation half, sequenced after the stories it documents actually exist, so the screenshots are of a real, working flow — real from the outset this time (research.md R7), not the prior feature's placeholder-then-retrofit pattern.

- [ ] T036 [P] Write `apps/docs/src/pages/integrations/Loki.tsx` (FR-006) — covers Promtail's log-shipping mechanism (briefly — the interesting-to-an-operator part is that it works without changing core-api's own logging, research.md R1), and how an organization connects Loki as a queryable source (US1/US2), **with the real screenshots from T030**.
- [ ] T037 [P] Add a short, non-forking addition to the existing `apps/docs/src/pages/triggering/Alertmanager.tsx` noting Loki's ruler as a second caller into the same webhook (contracts/loki-ruler-triggering.md) — **not** a new triggering page (constitution item 4's "own subsection" is satisfied because the delivering system genuinely is unchanged), with the real incident screenshot from T034.
- [ ] T038 Add a `PAGES` entry for the new page in `apps/docs/src/nav.ts`, a route in `apps/docs/src/App.tsx`, and a card in `apps/docs/src/pages/DocsIndex.tsx` (FR-006's four-wiring-point pattern). Verify via a real `pnpm nx run docs:build` that the new route prerenders and appears in the sitemap.
- [ ] T039 Update `apps/docs/src/pages/architecture/Integrations.tsx` (FR-007) to describe Loki's place in the pipeline in the shared architecture page, rather than forking a parallel description.
- [ ] T040 Confirm SC-003 (adds no more than a small, documented cost increment — target low single-digit dollars/month) against a real Cost Explorer check once T013's apply has run for a few days, mirroring the check already done for the prior feature.
- [ ] T041 Run quickstart.md's full local + AWS verification sequence end to end as the final acceptance pass, including the deferred-item checks from plan.md's "Deferred, with reason" that are verifiable now (the socket-proxy and boot-path-refactor items are genuinely deferred to a future feature — not part of this pass — but the Promtail-lag-visibility item should be confirmed as a real, understood, documented gap rather than an accidental one).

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
