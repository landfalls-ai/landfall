# Tasks: Self-Hosted Grafana Integration

**Input**: Design documents from `specs/20260822-124217-grafana/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md — all reviewed and corrected under the constitution v1.3.0 mandatory senior design review (2026-08-22). Six corrections from that review (R9-R11 plus the FR-007b rule-title fix, R10's local compose mount, R12's SSM consolidation) are load-bearing for the tasks below, not cosmetic — see each task's own note for which one it closes.

**Tests**: Included — plan.md's Technical Context names concrete test files, matching this codebase's established convention (every existing plugin/adapter has a `.spec.ts`).

**Organization**: Tasks are grouped by user story. US1 and US2 share the same underlying six-wiring-point mechanism (a `SourcePlugin` needs an `IntegrationAdapter` to ever have a connection configured, and vice versa) — the same non-independence the Prometheus and Loki features' own US1/US2 split already established. US1 builds the full mechanism and proves the *read* path (Landfall's own dogfooding connection, including the genuinely new `/api/ds/query` proxy-to-any-datasource capability); US2 proves the *customer self-service* path (wizard UX, verify()-rejects-bad-token) on top of the same code, largely via verification tasks rather than new files. US3 needs no new Landfall application code at all (research.md R4, re-verified file-by-file in the senior review) — it is entirely Grafana-side Unified Alerting provisioning reusing the existing Alertmanager pipeline, but unlike Loki's US3 it DOES require new Terraform delivery plumbing plus (uniquely to this feature) a local docker-compose mount fix, because Grafana's own alerting config has to be provisioned somewhere.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

**Purpose**: Decisions and scaffolding shared by everything that follows.

- [ ] T001 Pin `grafana/grafana:11.4.0` (research.md R6 — confirmed live to publish a `linux/arm64` manifest, matching this instance's Graviton/t4g architecture; already the tag local dev's compose file uses) as the image tag used everywhere below — no version bump needed, just confirm AWS matches local dev.
- [ ] T002 [P] Create `deploy/aws/modules/app_instance/templates/grafana-datasources.yaml.tftpl` and `grafana-alerting.yaml.tftpl` as empty-but-real-shaped placeholders (filled with real content in T005/T006/T00xxx below — Loki's own T002 precedent of writing real content directly in one pass is preferred here too, to avoid a churn commit).
- [ ] T003 [P] Create `libs/signals/src/plugins/grafana/` directory.
- [ ] T004 [P] Create `deploy/observability/grafana/provisioning/alerting/` directory (research.md R10 — does not exist yet; the existing local Grafana service mounts only `datasources` and `dashboards`).

**Checkpoint**: Directories and file placeholders exist; no behavior changed yet.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Get Grafana running on both AWS dev and local dev, with its own datasource provisioning correct, before anything queries it as a signals source (US1/US2) or alerts through it (US3).

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T005 Write `deploy/aws/modules/app_instance/templates/grafana-datasources.yaml.tftpl` — Prometheus + Loki only, **not** Tempo (research.md R7 — no trace store runs in AWS). Both datasources point at the existing compose-internal hostnames (`http://prometheus:9090`, `http://loki:3100`).
- [ ] T006 Write `deploy/aws/modules/app_instance/templates/grafana-alerting.yaml.tftpl` — ONE consolidated file carrying `contactPoints:`, `policies:`, and `groups:` (research.md R12's recommended consolidation — Grafana's provisioning format accepts all three keys in a single file; splitting into three costs an SSM parameter + 2 fetch lines + a trigger + a depends_on each). Contact point is the `prometheus-alertmanager` type pointed at `http://alertmanager:9093` (contracts/grafana-alertmanager-triggering.md). The worked-example rule's title MUST be `GrafanaCoreApiElevatedErrorRate`, explicitly NOT `CoreApiElevatedErrorRate` (research.md R4 / FR-007b — a shared title with `prometheus-rules.yml.tftpl`'s existing rule would permanently attach instead of open). Set `service: core-api` and `severity: critical` labels explicitly. Notification policy preserves `group_by: ['grafana_folder', 'alertname']` (contracts/grafana-alertmanager-triggering.md's note that a provisioned root policy REPLACES Grafana's own default).
- [ ] T007 [P] Add a `grafana` service block to `deploy/aws/modules/app_instance/templates/docker-compose.yml.tftpl` — NO `ports:` mapping, NO `GF_AUTH_ANONYMOUS_*` pair (research.md R10 — both are local-dev-only conveniences that must not carry over). Admin credential via `environment: { GF_SECURITY_ADMIN_PASSWORD: $${GRAFANA_ADMIN_PASSWORD} }` (research.md R11 — compose interpolation from `.env`, matching Postgres's own `$${POSTGRES_PASSWORD}` shape), explicitly NOT `env_file: [.env]`, which would inject every Landfall secret into a third-party container. Mount `grafana-datasources.yaml`/`grafana-alerting.yaml` read-only at Grafana's provisioning paths. Add a `grafana-data:` named volume and the per-service awslogs `logging:` block with the `*logopts` anchor. Confirm the rendered file stays within the 8192-char SSM ceiling (research.md R12 measured 3,580 free before this addition).
- [ ] T008 Add `aws_ssm_parameter.grafana_datasources`/`grafana_alerting` to `main.tf` (same `/landfall-compose/${environment}/*` namespace, `tier = "Advanced"`), add both to `null_resource.redeploy_compose`'s `depends_on` and `redeploy_commands`' SSM fetch list, and a `sha256(...)` trigger per file.
- [ ] T009 Add the same two fetch lines to `user_data.sh.tftpl` for first boot (research.md R9, the senior review's central correction — the plan originally assumed this file needed no change; it does, since all four existing OTel/Prometheus/Alertmanager files and Loki's three are already fetched here too, and omitting Grafana's would leave a silent first-boot gap that aborts every later `redeploy_compose` under `set -e` once Docker auto-creates a directory at the missing bind-mount path). Comment records that this file sits inside `user_data_replace_on_change = true`, so this feature forces a dev app-instance replacement.
- [ ] T010 Add `"grafana"` to `deploy/aws/envs/dev/main.tf`'s `module "logging"` `services` list AND `retention_days = { grafana = 3 }` (research.md R9 — both entries, not just the first; the 7-day default runs against a live 34 MB/day ingest alarm). Add the Grafana admin password parameter to `module.secrets` (research.md R11) — no new fetch line needed anywhere, since `/landfall/${environment}/*` is already a recursive wildcard fetch in both `render-env.sh.tftpl` and `user_data.sh.tftpl`.
- [ ] T011 [P] Add the `provisioning/alerting` bind mount to `deploy/docker/docker-compose.yml`'s existing local Grafana service block (research.md R10 — MISSING FROM THE ORIGINAL PLAN; without it, User Story 3 is not locally exercisable at all, unmet constitution item 5 / spec.md FR-011). The existing block's `GF_AUTH_ANONYMOUS_ENABLED=true`/`GF_AUTH_ANONYMOUS_ORG_ROLE=Admin` pair and `3300:3000` port mapping stay as local-dev-only conveniences — do not remove them, just confirm (T007's comment) they never get copied to the AWS template.
- [ ] T012 [P] Write local-dev mirrors: `deploy/observability/grafana/provisioning/alerting/contactpoints.yaml`, `policies.yaml`, `rules.yaml` (or one consolidated file, matching T006's AWS shape) — same `landfall-alertmanager` contact point pointed at the local Alertmanager, same non-colliding rule title `GrafanaCoreApiElevatedErrorRate`.
- [ ] T013 Confirm `deploy/observability/grafana/provisioning/datasources/datasources.yaml` already has Prometheus/Tempo/Loki (research.md R10 — verified against the real file; no change needed for local dev specifically, since Tempo IS real locally unlike AWS).
- [ ] T014 Apply Terraform live. **Expect and confirm `aws_instance.app` replacement** (research.md R9 — this is correct and expected, not a signal to back out; quickstart.md step 0). Before applying: `git fetch && git log --oneline HEAD..origin/dev` to avoid triggering an incidental local Docker build via `app_source_revision` drift, and `terraform plan` reviewed to confirm it shows only the expected replacement plus the two new SSM parameters. Confirm with the operator before applying, per the same "hard to reverse" pattern used for Loki's own instance replacement.
- [ ] T015 Confirm live over SSM: every Grafana config path under `/opt/landfall/` is a real **file**, not a directory (research.md R9's first-boot-gap failure mode); the new `grafana` container is `Up`; the pre-existing OTel Collector/Prometheus/Alertmanager/Loki/Promtail containers are all still `Up` and healthy (FR-008 regression check); Grafana's own datasource provisioning loaded correctly (`GET /api/datasources` — Prometheus and Loki only, not Tempo); the deployed Grafana does **not** accept an unauthenticated request as Admin (confirming local dev's anonymous-Admin pair was not copied, research.md R10).
- [ ] T016 Record the real measured RAM footprint (research.md R6: ≈89MB local ballpark — confirm or correct against the real instance) and confirm `free -h` `available` shows no material regression from the pre-feature baseline the Loki feature last measured.

**Checkpoint**: Grafana runs on both AWS dev and local dev, with correct datasource provisioning and no regression to existing containers. Nothing yet makes Grafana reachable by the investigator agent (US1/US2) or capable of opening incidents (US3).

---

## Phase 3: User Story 1 - An investigator's agent queries through Grafana to any of its datasources (Priority: P1) 🎯 MVP

**Goal**: Grafana becomes a queryable `@landfall/signals` source with zero agent-side special-casing, proven against Landfall's own dogfooding connection — specifically proving the genuinely new capability (querying a datasource through Grafana's own proxy, not just a datasource Landfall already has a native plugin for).

**Independent Test**: Per spec.md — connect Grafana as a source, declare an incident, confirm the agent's normal signal-catalog tool call can list Grafana's configured datasources and query through at least one of them.

### Tests for User Story 1

- [X] T017 [P] [US1] Plugin test `libs/signals/test/grafana.plugin.spec.ts` (matching Loki's/Prometheus's own real location, `libs/signals/test/`, not co-located under `plugins/grafana/`) — covers `operations()`'s advertised list (`listDatasources`, `queryDatasource`), `invoke()`'s raw-passthrough + throw-on-failure behavior, and an explicit assertion that `queryDatasource`'s response is passed through as Grafana's own Data Frame shape without reinterpretation (research.md R1).
- [X] T018 [P] [US1] Adapter test `libs/integrations/test/grafana-adapter.spec.ts` (matching Loki's real location, `libs/integrations/test/`) — covers `verify()` calling `GET /api/datasources` (**not** `/api/health`, research.md R2 — the same trap Loki's `verify()` avoided by not using `/ready`) and correctly attaching `Authorization: Bearer <token>`.
- [X] T019 [P] [US1] Integration test `apps/core-api/src/signals/grafana-source.spec.ts`, mirroring `loki-source.spec.ts`'s shape (resolve()/configuredSources()/isolation coverage). Confirmed via `sc010-no-bespoke-wiring.spec.ts`'s existing structural check (unchanged by this feature) that no file under `libs/diagnosis-agent/` or `apps/core-api/src/diagnosis/` needs touching.

### Implementation for User Story 1

- [X] T020 [US1] Implement `libs/signals/src/plugins/grafana/grafana.plugin.ts` — a `SourcePlugin` with `source: 'grafana'` and operations `listDatasources` (`GET /api/datasources`, params `{}`) and `queryDatasource` (`POST /api/ds/query`, params `{ datasourceUid, datasourceType, query, from?, to? }`), both raw passthrough via `rawResult()`. `GrafanaPluginConfig` carries `baseUrl` + `serviceAccountToken`, sent as `Authorization: Bearer <token>` on every request. `listDatasources` is deliberately NOT named to match either hardcoded shortcut tool (research.md R5) — it's reachable only through the generic `query_metric` tool.
- [X] T021 [US1] Export the plugin and its config type from `libs/signals/src/plugins/index.ts`.
- [X] T022 [US1] Add a `grafana?: GrafanaPluginConfig` member to `SignalsProxyConfig` and the corresponding `if (config.grafana) registry.register(...)` arm in `createPluginRegistry()`, `libs/signals/src/proxy/proxy.ts`.
- [X] T023 [US1] Implement `libs/integrations/src/grafana-adapter.ts` — an `IntegrationAdapter` with `id = 'grafana'`, `name = 'Grafana'`, `capabilities = ['telemetry'] as const`, `docsPath = 'integrations/grafana'`, a `configSchema` (`baseUrl` type `url` required, `serviceAccountToken` type `secret` required), and a `verify(config, ctx)` calling `GET /api/datasources` through `ctx.fetchImpl ?? globalThis.fetch`. Exported from `libs/integrations/src/index.ts`.
- [X] T024 [US1] Register the adapter — `.register(new GrafanaIntegrationAdapter())` on the `IntegrationRegistry` in `apps/core-api/src/integrations/integrations.service.ts`, and add `'grafana'` to `VERIFY_BEFORE_SAVE`.
- [X] T025 [US1] Add a `grafana: 'grafana'` entry to `SOURCE_TO_INTEGRATION` and the corresponding `buildRegistry()` arm (baseUrl + serviceAccountToken) in `apps/core-api/src/signals/tenant-credential-resolver.ts`.
- [X] T026 [P] [US1] Add a Grafana entry to `apps/web/src/lib/sourceMeta.ts` (optional per contracts/grafana-signal-plugin.md's seventh wiring point — has a graceful fallback, but adding it renders better than the plain `GR`/id fallback).
- [ ] T027 [US1] Configure a real Grafana connection for the `landfall` dev organization through the actual integrations wizard (`http://grafana:3000`, the compose-internal hostname). Confirm test-connection succeeds and the tile shows Configured.
- [ ] T028 [US1] Live-verify end to end: `listDatasources` returns the real Prometheus+Loki list (name/type/uid), and `queryDatasource` against the Prometheus-type datasource returns real, current data proxied through Grafana — the genuinely new capability this feature exists to prove, not merely a repeat of what a direct Prometheus connection already gives.

**Checkpoint**: An investigator (human or Beacon) can discover and query Grafana's configured datasources through the exact same mechanism as every other connected source.

---

## Phase 4: User Story 2 - An operator connects their own Grafana as a data source (Priority: P2)

**Goal**: The same mechanism US1 built also serves a customer's own, separately-run Grafana — proven via the wizard UX specifically (test-connection pass/fail on a real service-account token).

**Independent Test**: Per spec.md — an org admin creates a Grafana service-account token, adds it plus a base URL under Settings → Integrations, gets a successful test-connection result, and Grafana shows Configured.

- [ ] T029 [US2] Confirm the wizard's field set (T023's `configSchema`) renders `baseUrl` (url, required) and `serviceAccountToken` (secret, required) — generated from the adapter's `configSchema`, no separate UI code needed, confirming this is a verification task, not new code.
- [ ] T030 [US2] Verified via `grafana-adapter.spec.ts`'s 401/403 tests (`verify()` returns `{status:'failed'}` on an unreachable URL or an invalid/revoked token, never silently "connected") — FR-004's read-only guarantee is defense-in-depth: confirm live that Grafana's own `Viewer` role rejects a write call with a real 403 independent of what Landfall itself calls (research.md R3).
- [ ] T031 Create a real service-account token against the real deployed Grafana (`Administration → Service accounts → Add service account`, role `Viewer`, then `Add service account token`). **Screenshot the token-creation screen, then immediately redact the token value** (a solid black rectangle over the token text, applied to the image file before it is saved anywhere durable) — the only screenshot in this observability sequence showing a real, live, unmasked secret at capture time. This is NOT the first such screenshot in the docs site (research.md R8's correction — Coralogix/PagerDuty/Datadog/GitHub already ship real credential-creation screenshots), but IS the first in this observability sequence, and Coralogix's own `create-key-reveal.jpg` is the precedent to follow, not a "this is new" claim — that image shipped unmasked and had to be fixed retroactively in commit `2ff7ef9`, the mistake this task must not repeat. Save as `apps/docs/public/images/grafana/create-service-account-token.jpg`.
- [ ] T032 [US2] Configure the connection for the real `landfall` organization through the real integrations wizard using the token from T031. Confirm test-connection succeeds and the integration shows Configured. Screenshot connect-panel, test-connection-ok, integrations-list-configured (the same three-shot pattern as every prior feature).

**Checkpoint**: SC-002 met — an org admin can connect a Grafana instance in under three minutes with a clear pass/fail signal, including the token-creation step.

---

## Phase 5: User Story 3 - A Grafana alert rule opens an incident automatically (Priority: P3)

**Goal**: A Grafana Unified Alerting rule fires through its own `prometheus-alertmanager` contact point into the already-running Alertmanager, opening a Landfall incident through the existing, unchanged trigger pipeline — **zero new Landfall-facing code** (research.md R4, confirmed file-by-file during the senior design review).

**Independent Test**: Per spec.md — a real Grafana alert rule fires against a real condition, a Landfall incident opens automatically (provenance: Alertmanager), and a repeat firing attaches rather than duplicating.

- [ ] T033 T006/T012 already wrote the AWS and local-dev provisioning for this story (Foundational phase) — this phase is verification only, since (uniquely for this feature, unlike Loki's US3) the provisioning files had to exist before Phase 2's Terraform apply could complete at all.
- [ ] T034 **Verify the rule title is distinct before firing, not after** (spec.md FR-007b, contracts/grafana-alertmanager-triggering.md) — confirm `GrafanaCoreApiElevatedErrorRate` appears nowhere in `prometheus-rules.yml.tftpl` or `loki-rules.yml.tftpl`. This check must happen BEFORE T035's live fire, since the dedup query has no time bound and a collision is permanent once the first incident exists.
- [ ] T035 Live-verify end to end against the real deployed dev instance: trip the worked-example rule's real condition, confirm it transitions to firing in Grafana's own Unified Alerting UI, confirm Alertmanager's `/api/v2/alerts` shows it `active` with receiver `landfall`, and confirm a **new** Landfall incident opens (outcome `opened`, not `attached` — SC-004's corrected pass condition) with the Alertmanager provenance badge and the rule's own `service`/`summary` distinguishing it as Grafana-authored. Re-fire and confirm the second firing attaches rather than duplicating. Screenshot the resulting incident in the incidents list, matching the pattern already established for the Prometheus- and Loki-sourced incidents on the same page.

**Checkpoint**: All three user stories are independently demonstrable. A real Grafana-authored alert rule now opens a real Landfall incident, through the same Alertmanager pipeline Prometheus's and Loki's rules already use — zero new trigger code shipped for this.

---

## Phase 6: Docs & Cross-Cutting (Constitution v1.2.0/v1.4.0 items 1/2/3/4)

**Purpose**: The integration requirement's documentation half, sequenced after the stories it documents actually exist, so the screenshots are of a real, working flow.

- [ ] T036 [P] Write `apps/docs/src/pages/integrations/Grafana.tsx` (FR-005) — customer-facing-only content from the outset (per the operator's own correction applied retroactively to the Prometheus/Loki pages, applied here proactively instead of needing a second pass): no internal-architecture or local-dev-only sections. Include the real screenshots from T031/T032 (`create-service-account-token.jpg` redacted, `connect-panel.jpg`, `test-connection-ok.jpg`, `integrations-list-configured.jpg`). No placeholder state committed at any point.
- [ ] T037 [P] Add a short, non-forking addition to `apps/docs/src/pages/triggering/Alertmanager.tsx` noting Grafana's Unified Alerting as a third caller into the same webhook (contracts/grafana-alertmanager-triggering.md), with the real incident screenshot from T035.
- [ ] T038 Add a `PAGES` entry in `apps/docs/src/nav.ts`, a route in `apps/docs/src/App.tsx`, and a card in `apps/docs/src/pages/DocsIndex.tsx`. Verify via a real `pnpm nx run docs:build` that `integrations/grafana` appears under `dist/_pages/routes.txt` and in `dist/sitemap.xml`.
- [ ] T039 Update `apps/docs/src/pages/architecture/Integrations.tsx` (FR-006) — add a Grafana row to the per-integration summary table and a short paragraph in the incident-triggering section noting Grafana's Unified Alerting adds no new triggering family, rather than forking a parallel description.
- [ ] T040 Check the combined AWS budget against the $200/year cap and confirm the increment stays within the "low single-digit dollars/month" target (SC-003) — Grafana adds no new billed AWS service, only compute on the already-running instance plus one small CloudWatch log group.
- [ ] T041 Full quickstart sequence exercised for real, both locally and against the real AWS dev instance end to end: containers up, real datasource-proxy query (US1), real wizard connection with real screenshots including the masked token-creation shot (US2), and the complete Grafana-alert-to-incident path (US3) all confirmed live. Update this tasks.md's checkboxes to [X] with real verification notes as each is completed, matching the Loki feature's own documentation discipline.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup. **Blocks all user stories** — unlike Loki's Foundational phase, this one already includes the full alerting provisioning (T006/T012) because Grafana's datasource and alerting config both had to exist before the forced instance replacement (T014) could be applied at all; there is no cheaper "just get Grafana running" intermediate step for this feature the way Loki had one.
- **User Story 1 (Phase 3)**: Depends on Foundational. Builds the full six-wiring-point mechanism (plugin + adapter). Blocks US2 (which verifies the same mechanism's customer-facing edges, not new code).
- **User Story 2 (Phase 4)**: Depends on US1 (same adapter/plugin, no new files). Does not depend on US3.
- **User Story 3 (Phase 5)**: Depends on Foundational only (the provisioning already landed there) — does NOT depend on US1/US2's signals-plugin wiring. This phase is almost entirely live verification, since — unlike Loki's US3, where the ruler config was written and applied independently of the datasource wiring — this feature's alerting provisioning had to ship in the same Terraform apply as the datasource provisioning (T006/T007 are the same service block, same instance replacement).
- **Docs (Phase 6)**: Depends on US1+US2+US3 being real, so T031/T032/T035's screenshots document an actually-working flow.

### Parallel Opportunities

- T002-T004 (Setup) are independent files/directories.
- T011/T012/T013 (local-dev mirrors) can proceed in parallel with the AWS-side T005-T010 — disjoint files.
- T034/T035 (US3 verification) can proceed in parallel with Phase 3/4 (US1/US2) once Foundational completes — disjoint concerns (Grafana's own alerting UI vs. the signals plugin), though both need the same Phase 2 instance to exist first.
- Within Phase 3: T017-T019 (tests) are parallel; T020-T025 (plugin/adapter/registration) are mostly sequential since they compose together, except T026 which is independent polish.
- T036/T037 (docs) are parallel; T038/T039 depend on both existing first.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Setup + Foundational (Phases 1-2) — including the forced instance replacement.
2. User Story 1 (Phase 3) — real Grafana-proxied datasource queries become available to the investigator agent.
3. **STOP and VALIDATE**: T028 against a real datasource Grafana proxies to.

### Incremental Delivery

1. Setup + Foundational → Grafana exists on AWS + local dev, with datasource and alerting provisioning both already in place (a real difference from Loki: this feature cannot defer alerting provisioning to a later phase the way Loki's US3 was staged after its own Foundational phase, because both provisioning files ship in the same instance-replacing apply).
2. US1 → the agent can query any Grafana-configured datasource → validate via a real proxy-to-Prometheus query (MVP).
3. US2 → the same mechanism serves a customer's own Grafana → validate via wizard UX + the masked token-creation screenshot specifically.
4. US3 (verification-only, parallelizable with US1/US2) → a Grafana-authored alert opens a real incident → validate via a deliberately induced condition, confirming the non-colliding title produces `opened` not `attached`.
5. Docs (Phase 6) → close out the constitution's four-part requirement with a real, working flow to screenshot.

## Notes

- Unlike Loki's US3, this feature's alerting provisioning is NOT independently stageable after a cheaper "just stand up the container" Foundational phase — Grafana's datasource and alerting config are delivered by the same Terraform apply, the same forced instance replacement, and (locally) the same compose-file edit. This is the single biggest structural difference from the Loki feature's task shape, and is deliberate given research.md R9's finding, not an oversight.
- T009/T014's forced instance replacement is, like Loki's own T009/T013, the single biggest process risk in this feature — do not attempt a targeted `redeploy_compose`-only apply to avoid it; plan.md's "Deferred, with reason" explains why that interim state is worse than the status quo, not better.
- T034's rule-title-collision check is a hard gate, not a nice-to-have — research.md R4 and contracts/grafana-alertmanager-triggering.md both stress that a collision is silent and permanent once the first incident exists, so verify before firing, never diagnose after.
- The SSM boot-path refactor (single `get-parameters-by-path` loop replacing the name-by-name fetch list) remains correctly out of scope for this feature's tasks, same as Loki's — plan.md's "Deferred, with reason" now records this as the *third* consecutive feature to defer it, with the argument for doing it next time strengthened, not weakened.
