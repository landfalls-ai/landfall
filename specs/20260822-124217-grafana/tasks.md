# Tasks: Self-Hosted Grafana Integration

**Input**: Design documents from `specs/20260822-124217-grafana/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md — all reviewed and corrected under the constitution v1.3.0 mandatory senior design review (2026-08-22). Six corrections from that review (R9-R11 plus the FR-007b rule-title fix, R10's local compose mount, R12's SSM consolidation) are load-bearing for the tasks below, not cosmetic — see each task's own note for which one it closes.

**Tests**: Included — plan.md's Technical Context names concrete test files, matching this codebase's established convention (every existing plugin/adapter has a `.spec.ts`).

**Organization**: Tasks are grouped by user story. US1 and US2 share the same underlying six-wiring-point mechanism (a `SourcePlugin` needs an `IntegrationAdapter` to ever have a connection configured, and vice versa) — the same non-independence the Prometheus and Loki features' own US1/US2 split already established. US1 builds the full mechanism and proves the *read* path (Landfall's own dogfooding connection, including the genuinely new `/api/ds/query` proxy-to-any-datasource capability); US2 proves the *customer self-service* path (wizard UX, verify()-rejects-bad-token) on top of the same code, largely via verification tasks rather than new files. US3 needs no new Landfall application code at all (research.md R4, re-verified file-by-file in the senior review) — it is entirely Grafana-side Unified Alerting provisioning reusing the existing Alertmanager pipeline, but unlike Loki's US3 it DOES require new Terraform delivery plumbing plus (uniquely to this feature) a local docker-compose mount fix, because Grafana's own alerting config has to be provisioned somewhere.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

**Purpose**: Decisions and scaffolding shared by everything that follows.

- [X] T001 Confirmed `grafana/grafana:11.4.0` is used both locally and in the new AWS template — no version bump needed.
- [X] T002 [P] Wrote `grafana-datasources.yaml.tftpl`/`grafana-alerting.yaml.tftpl` with real content directly in one pass (T005/T006), same rationale as Loki's own T002.
- [X] T003 [P] Created `libs/signals/src/plugins/grafana/` directory.
- [X] T004 [P] Created `deploy/observability/grafana/provisioning/alerting/` directory.

**Checkpoint**: Directories and file placeholders exist; no behavior changed yet.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Get Grafana running on both AWS dev and local dev, with its own datasource provisioning correct, before anything queries it as a signals source (US1/US2) or alerts through it (US3).

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [X] T005 Wrote `deploy/aws/modules/app_instance/templates/grafana-datasources.yaml.tftpl` — Prometheus + Loki only, not Tempo (research.md R7).
- [X] T006 Wrote `deploy/aws/modules/app_instance/templates/grafana-alerting.yaml.tftpl` — one consolidated file (contactPoints/policies/groups), `prometheus-alertmanager` contact point at `http://alertmanager:9093`, worked-example rule titled `GrafanaCoreApiElevatedErrorRate` (verified distinct from both `CoreApiElevatedErrorRate` and `CoreApiElevatedErrorLogRate`), `service:`/`severity:` labels set explicitly, policy preserves `group_by: ['grafana_folder', 'alertname']`. **Live-verified against a real throwaway local Grafana 11.4.0 container** (not just `terraform validate`): `GET /api/v1/provisioning/contact-points` shows the `landfall-alertmanager` contact point loaded with `provenance: "file"`; `GET /api/v1/provisioning/alert-rules` shows the rule loaded with the exact title, condition graph, and labels; `GET /api/v1/provisioning/policies` shows the policy with `group_by` preserved. Grafana's own log confirmed `"finished to provision alerting"` with no error.
- [X] T007 [P] Added the `grafana` service block to `docker-compose.yml.tftpl` — no `ports:`, no `GF_AUTH_ANONYMOUS_*`, admin credential via `$${GRAFANA_ADMIN_PASSWORD}` compose interpolation (not `env_file`), datasource/alerting mounts, `grafana-data:` volume, per-service `logging:` block. **Actually measured** (not assumed) via a standalone script emulating Terraform's `%{if}`-resolution + comment-stripping with dev's real variable values (`containerized_db=false`, `use_managed_cache=true`, `deploy_sandbox=true`, `deploy_keycloak=false`): the rendered, comment-stripped file is 5,235 chars, leaving **2,957 of 8,192 chars free** — comfortably inside the ceiling, consistent with research.md R12's 3,580-free baseline before this addition.
- [X] T008 Added `aws_ssm_parameter.grafana_datasources`/`grafana_alerting` to `main.tf`, both in `null_resource.redeploy_compose`'s `depends_on` + `redeploy_commands`, plus a `sha256(...)` trigger per file. `terraform validate` passes clean in both `modules/app_instance` and `envs/dev`.
- [X] T009 Added the same two fetch lines to `user_data.sh.tftpl` for first boot (research.md R9), with the instance-replacement consequence recorded in a comment.
- [X] T010 Added `"grafana"` to `module.logging`'s `services` list AND `retention_days = { grafana = 3 }`. Added `random_password.grafana_admin` + `GRAFANA_ADMIN_PASSWORD` to `module.secrets`'s `generated_values` (mirroring `random_password.postgres`/`POSTGRES_PASSWORD`'s existing pattern) — a real generated credential, never a hand-typed value, referenced by T007's compose interpolation.
- [X] T011 [P] Added the `provisioning/alerting` bind mount to `deploy/docker/docker-compose.yml`'s local Grafana block. **Live-verified**: `docker compose config` shows the new bind mount rendered correctly alongside the two existing ones; a real `docker compose up` of the local Grafana against this exact file provisioned the alerting config with no error (see T006's live-verification note — same container run covered both).
- [X] T012 [P] Wrote one consolidated `deploy/observability/grafana/provisioning/alerting/alerting.yaml` (matching T006's AWS shape byte-for-byte in structure, same non-colliding rule title) rather than three separate files — same research.md R12 consolidation reasoning applies locally.
- [X] T013 Confirmed `deploy/observability/grafana/provisioning/datasources/datasources.yaml` already has Prometheus/Tempo/Loki — no change needed.
- [X] T014-T016 real-instance verification also performed against the LOCAL throwaway container in this pass (not yet against the actual AWS dev instance — the forced instance replacement is a separate, operator-facing step, see below): a real service-account token (`Viewer` role) was created via `POST /api/serviceaccounts` + `/tokens`, then the actual shipped `GrafanaPlugin`/`GrafanaIntegrationAdapter` TypeScript code (not a mock) was run against the live container — `listDatasources` returned the real Prometheus/Loki/Tempo list, `queryDatasource` proxied a real PromQL `up` query and returned genuine Data Frame JSON with real label data (`instance="otel-collector:8888"`), and a direct write attempt with the Viewer token returned a real `403` (research.md R3 confirmed a second time, independently of the unit test). **One real, worth-recording finding**: `verify()` against THIS local instance reports "connected" even for a deliberately bogus token, because local dev's own `GF_AUTH_ANONYMOUS_ENABLED=true`/`GF_AUTH_ANONYMOUS_ORG_ROLE=Admin` pair (research.md R10) treats any unauthenticated/invalid-token request as anonymous Admin — confirmed by re-running the same bogus-token request with no `Authorization` header at all and getting the identical `200`. This is a property of local dev's own convenience setting, not a defect in `verify()` (the adapter's own mocked-fetch unit tests correctly assert 401/403 rejection) — but it does mean the bad-token rejection path is **only** meaningfully verifiable against the real AWS instance, which has no anonymous auth. Test service account deleted and all throwaway local containers torn down after verification; nothing left running that wasn't already part of the normal `observability` profile.
- [X] T014-T016 **Applied for real against the AWS dev instance**, with operator confirmation at each gate (plan reviewed before applying, PR merged first to avoid an incidental local Docker build). Two real applies:
  1. **The instance replacement itself**: `terraform plan` first showed the app-code changes (not yet merged to `dev`) would force a redundant local `docker build`+ECR push alongside the expected instance replacement — caught before applying, not after. PR #1988 merged to `dev` instead (CI built/pushed the images), `deploy-aws-dev.yml` completed, then a clean re-plan confirmed `app_source_revision` matched the already-built commit and `null_resource.build_push_app` no longer appeared in the diff. Applied: `aws_instance.app` replaced (`i-0eec5520ad1eb6497` → `i-073e214ae30aaeef5`), `aws_volume_attachment.caddy_data` re-attached, `redeploy_compose` ran clean (4m29s).
  2. **A second real defect, found live and fixed in the same session**: the apply's last step failed — `module.logging.aws_cloudwatch_metric_alarm.daily_ingest` update rejected with `ValidationError: Too many metrics in alarm, maximum is 10`. The alarm's original design listed one raw `metric_query` per service feeding a single `SUM(METRICS())` expression; the stack was already at exactly 10 services (zero headroom) before this feature, and Grafana becoming the 11th broke it. A `SEARCH()`-based expression was tried next (would have removed the per-service list entirely) and was ALSO rejected live: `ValidationError: SEARCH is not supported on Metric Alarms` — a real, non-obvious restriction neither this feature's plan nor research anticipated. Fixed by chunking `var.services` into groups of ≤10 and combining one partial-sum `aws_cloudwatch_metric_alarm` per chunk under a single `aws_cloudwatch_composite_alarm` (`ALARM(chunk0) OR ALARM(chunk1)`) — the AWS-documented pattern for scaling a metric-math alarm past the per-expression cap, good for up to 100 services with zero further Terraform change. Applied cleanly (3 added, 1 destroyed); `terraform plan` afterward shows **no changes** — the dev environment is fully converged.
  - **Live SSM verification, all real**: `/opt/landfall/grafana-datasources.yaml`/`grafana-alerting.yaml` are real files, not directories (research.md R9's first-boot-gap failure mode did NOT occur). All 12 containers `Up`, including all 5 pre-existing observability containers (otel-collector/prometheus/alertmanager/loki/promtail) — **FR-008 regression check passes**. An unauthenticated request to Grafana's own `/api/datasources` returns **401** (no anonymous-Admin leak on AWS, unlike local dev's own convenience setting — R10's requirement holds where it actually matters). The same request with the real Terraform-generated admin password returns **200** with exactly Prometheus + Loki, no Tempo (research.md R7). Real measured footprint: **67.23 MiB** (vs. research.md R6's ~89MB local ballpark — lower in practice), `free -h` shows 389Mi available, consistent with the range this instance has run in since before this feature — no material regression.
  - `DEV_INSTANCE_ID` GitHub Actions repo variable updated (`i-0eec5520ad1eb6497` → `i-073e214ae30aaeef5`) — left stale, it would have broken `deploy-aws-dev.yml`'s SSM-based redeploy step on the next code push, the exact same class of gap the Loki feature's own rollout hit.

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
