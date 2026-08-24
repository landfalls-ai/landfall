# Tasks: Service Extraction Roadmap

**Input**: Design documents from `specs/20260825-service-extraction-roadmap/` (plan.md, research.md, data-model.md, contracts/, design-review.md)
**Branch**: `20260825-service-extraction-roadmap`
**Story order** (per plan Delivery order): US1 → US4 → US2 → US3 → US5. Each story lands verify-green before the next starts. Tests included (constitution VII).

## Phase 1: Setup

- [x] T001 Add the four config keys (`BACKGROUND_ROLES`, `DIAGNOSIS_EXECUTION`, `REALTIME_MODE`, `ARTIFACT_DIRECT_UPLOAD_ENABLED`) to `libs/config/src/config.schema.ts` per data-model.md, with typed accessors + `runsBackgroundRole(role)` helper (unset = legacy semantics) in `libs/config/src/app-config.service.ts`, and mirror them in `.env.example`
- [x] T002 Add the three entrypoint serve targets (`serve-background-worker`, `serve-trigger-ingest`, `serve-realtime-gateway`, ts-node pattern copied from `serve-cxi-grpc-server`) and webpack `additionalEntryPoints` for the three mains to `apps/core-api/project.json`

## Phase 2: Foundational (blocking US1 and US4)

- [x] T003 Add `subscribeDurable(filterSubject, { durableName, ackWaitMs, handler })` (durable pull consumer, explicit ack passed to handler, deliver-all resume) to `libs/events/src/nats-event-bus.ts` and export it from `libs/events/src/index.ts`, per contracts/diagnosis-job.md; existing `subscribe()` untouched
- [x] T004 [P] Unit-test `subscribeDurable` semantics (durable resume, explicit ack, ackWait redelivery) in `libs/events/src/nats-event-bus.spec.ts`
- [x] T005 Create the worker entrypoint skeleton: `apps/core-api/src/worker.main.ts` (binds realtime Redis emitter via `new Emitter(redis).of('/realtime')` per the `cxi-grpc-server.main.ts:81-103` precedent, enables shutdown hooks, listens on `PORT` fallback 3011) plus `apps/core-api/src/worker/worker-app.module.ts` (AppConfigModule first) and `apps/core-api/src/worker/worker-health.controller.ts` (Terminus live/ready gating Postgres+Redis+NATS)

## Phase 3: US1 — Investigations survive restarts and scale (P1) 🎯 MVP

**Goal**: diagnosis runs execute in the worker via the outbox → JetStream path; API restarts no longer kill runs.
**Independent test**: quickstart steps 2-3 (start investigation, restart core-api mid-run, run concludes; timeline complete).

- [x] T006 [US1] Add awaitable `executeRun` to `apps/core-api/src/diagnosis/diagnosis.service.ts` (same body as today's detached run, promise resolves at terminal state); reimplement `startRun` as fire-and-forget wrapper over it (design-review F6)
- [x] T007 [US1] Create `apps/core-api/src/diagnosis/diagnosis-launcher.ts`: `DIAGNOSIS_EXECUTION=inline` → `startRun`; `queue` → enqueue DomainEvent `streamKey 'diagnosis-run:{incidentId}'` via `OutboxService.enqueue` in the caller's transaction, payload per data-model.md; enqueue failure falls back inline with a warning; register in `apps/core-api/src/diagnosis/diagnosis.module.ts`
- [x] T008 [P] [US1] Route `apps/core-api/src/diagnosis/diagnosis.controller.ts` (`POST .../diagnose`, design-review F3) through `DiagnosisLauncher`
- [x] T009 [P] [US1] Route `apps/core-api/src/triggers/triggers.service.ts` autostart through `DiagnosisLauncher`
- [x] T010 [P] [US1] Route `apps/core-api/src/demo/demo-connection.service.ts` through `DiagnosisLauncher`
- [x] T011a [US1] (added during implementation, design-review F14) Extend BACKGROUND_ROLES with a `reactors` role and gate the four NATS live reactors the worker graph duplicates (`chat-reaction`, `org-memory-extraction`, `org-memory-downgrade`, `channel-mirror`) with first-line role guards
- [x] T011 [US1] Create `apps/core-api/src/worker/diagnosis-consumer.service.ts`: `subscribeDurable` on filter `landfall.events.*.diagnosis-run.>`, durable `background-worker-diagnosis`, ackWait 180s, gated on role `diagnosis`; idempotency check against the incident timeline's run lifecycle before `executeRun`; ack after terminal state; wire into `worker-app.module.ts` with `DiagnosisModule`
- [x] T012 [P] [US1] Guard spec `apps/core-api/src/diagnosis/diagnosis-launcher-only.spec.ts`: no importer besides the launcher and the worker consumer calls `startRun`/`executeRun` (three replaced call sites asserted)
- [x] T013 [US1] Integration spec `apps/core-api/test/integration/diagnosis-queue-mode.integration-spec.ts` (Testcontainers PG+Redis+NATS): queue-mode enqueue → worker consumer runs → timeline complete and ordered; redelivered job for a concluded run is acked and dropped; inline mode byte-identical when flag unset
- [x] T014 [US1] Add the `background-worker` compose service to `deploy/aws/modules/app_instance/templates/docker-compose.yml.tftpl` (core-api image, `command` runs the worker entrypoint, `BACKGROUND_ROLES=diagnosis,relay,sweeps` env, awslogs group, explicit `healthcheck:` per design-review F12; core-api's stanza gains `BACKGROUND_ROLES=none` + `DIAGNOSIS_EXECUTION=queue` only at cutover, documented OFF by default)

**Checkpoint**: US1 independently testable via quickstart; `pnpm nx run-many -t lint,test,typecheck` green.

## Phase 4: US4 — Background work runs once, not once per replica (P4, rides US1's worker)

**Goal**: relay + nine sweeps owned by the worker under `BACKGROUND_ROLES`; unset preserves today's behavior everywhere.
**Independent test**: `BACKGROUND_ROLES=none` API process runs no sweeps/relay; worker with roles runs each exactly once.

- [x] T015 [US4] Gate `libs/events/src/outbox-relay.worker.ts` `onModuleInit` on background role `relay` (unset = legacy: keep ticking)
- [x] T016 [P] [US4] Add the first-line role guard (`runsBackgroundRole('sweeps')`, unset = legacy) to the three platform sweeps: `apps/core-api/src/slo/slo-evaluator.service.ts`, `apps/core-api/src/voice/voice-retention.service.ts`, `apps/core-api/src/edge/provisional-sweep.service.ts`
- [x] T017 [P] [US4] Same guard for the oncall pair: `apps/core-api/src/oncall/escalation-sweep.service.ts`, `apps/core-api/src/oncall/oncall-handoff-sweep.service.ts`
- [x] T018 [P] [US4] Same guard for the gated/idp set: `apps/core-api/src/selfmon/selfmon-reconcile.service.ts`, `apps/core-api/src/mcp-gateway/mcp-sweep.service.ts`, `apps/core-api/src/tenant-idp/cli-handoff-sweep.service.ts`, `apps/core-api/src/tenant-idp/domain-claim.service.ts`
- [x] T019 [US4] Import the sweep-owning modules into `apps/core-api/src/worker/worker-app.module.ts` (Voice, Slo, OnCall, Edge, TenantIdp.register(), SelfMonitoring.register(), McpGateway.register() — gated modules track the shared `.env` flags per design-review F7/Complexity Tracking)
- [x] T020 [US4] Integration spec `apps/core-api/test/integration/background-roles.integration-spec.ts`: `BACKGROUND_ROLES=none` process registers no relay tick and sweeps return without work; role-bearing process executes them; unset behaves exactly as today

**Checkpoint**: US1+US4 shippable together; verify green.

## Phase 5: US2 — Alert ingestion survives platform outages (P2)

**Goal**: the public webhook surface serves from its own process per contracts/ingest-routing.md.
**Independent test**: quickstart step 4 (core-api down, signed webhook → incident opens).

- [x] T021 [US2] Create `apps/core-api/src/trigger-ingest.main.ts` (body-parser registration order copied from `main.ts:49-87`, helmet, throttler, realtime emitter binding per design-review F5, listens on `PORT` fallback 3012) plus `apps/core-api/src/ingest/ingest-app.module.ts` importing AppConfigModule first, TriggersModule, `SelfMonitoringModule.register()`, and `apps/core-api/src/ingest/ingest-health.controller.ts` (ready gates Postgres+NATS+Redis)
- [x] T022 [US2] Integration spec `apps/core-api/test/integration/trigger-ingest-app.integration-spec.ts`: boot the ingest entrypoint; signed Opsgenie + generic-token (`POST /triggers`) + Alertmanager deliveries produce the same incident outcomes as the core-api-mounted routes; unsigned/oversized refused with nothing written
- [x] T023 [US2] Add the `trigger-ingest` compose service (core-api image, ingest command, healthcheck) and the Caddy handles from contracts/ingest-routing.md (`/triggers/pagerduty/*`, `/triggers/opsgenie*`, `/triggers/github*`, `/triggers/alertmanager*`, `/triggers/aws-sns*`, exact `/triggers`) to `deploy/aws/modules/app_instance/templates/docker-compose.yml.tftpl` and `templates/Caddyfile.tftpl`, routes commented-ready with cutover + rollback note (`/o/:slug/triggers/*` stays on core-api)

**Checkpoint**: US2 independently testable; verify green.

## Phase 6: US3 — War-room connections survive rolling deploys (P3)

**Goal**: Socket.IO serves from its own process; core-api publishes via the Redis emitter; wire contract unchanged.
**Independent test**: quickstart step 3 second half + contracts/realtime-emitter.md round-trip.

- [x] T024 [US3] Add the emitter backend to `apps/core-api/src/realtime/realtime.publisher.ts`: when `REALTIME_MODE=remote`, publish `publishIncidentEvent`/`publishVoicePartial`/`publishPresenceUpdated` through `new Emitter(redis).of('/realtime')` room-targeted emits instead of the bound server (bind path untouched for `local`)
- [x] T025 [US3] Gate the gateway mount in `apps/core-api/src/realtime/realtime.module.ts`: `REALTIME_MODE=remote` → module provides publisher (emitter-backed) but does not mount `RealtimeGateway`
- [x] T026 [US3] Create `apps/core-api/src/realtime-gateway.main.ts` (Socket.IO app: `RedisIoAdapter`, shutdown hooks, `PORT` fallback 3013) plus `apps/core-api/src/realtime/gateway-app.module.ts` importing AppConfigModule first, `IncidentsModule` (handshake + snapshot deps per design-review F8) and mounting `RealtimeGateway`, with a Terminus health controller (ready gates Postgres+Redis)
- [x] T027 [US3] Integration spec `apps/core-api/test/integration/realtime-split.integration-spec.ts` (Testcontainers Redis+PG): boot gateway entrypoint + emitter-mode publisher; a published timeline event reaches a subscribed authenticated client in the right room; revoked session refused at handshake
- [x] T028 [US3] Add the `realtime-gateway` compose service (core-api image, gateway command, healthcheck) to `docker-compose.yml.tftpl` and the `/socket.io/*` cutover in `templates/Caddyfile.tftpl` (commented-ready with rollback note and a MANDATORY live WS round-trip check step per FR-009, referencing the Caddyfile's dead-route history comment)

**Checkpoint**: US3 independently testable; verify green.

## Phase 7: US5 — Large uploads stop transiting the API (P5)

**Goal**: web artifact uploads via single-use presigned grants per contracts/artifact-grants.md; voice and CLI paths untouched.
**Independent test**: quickstart step 5.

- [x] T029 [US5] REVISED (design-review F15): grants live in Redis (native TTL, atomic GETDEL single-use) rather than a new FORCE-RLS table — there is no `artifacts` table to mirror (artifacts are event-sourced; the timeline stays the only durable record)
- [x] T030 [US5] Add `@aws-sdk/s3-request-presigner` and implement grant issuance in `apps/core-api/src/artifacts/artifacts.service.ts` + `artifacts.controller.ts`: `POST .../artifacts/grant` (sha256-required, content-addressed key, `x-amz-checksum-sha256` signed, TTL 5m, policy checks per contract; routes mounted only when `ARTIFACT_DIRECT_UPLOAD_ENABLED='true'`)
- [x] T031 [US5] Implement `POST .../artifacts/finalize` in the same files: single-transaction single-use mark, HEAD verification (existence/size/type/checksum), object deleted on mismatch, standard `artifact.shared` append via the existing path
- [x] T032 [US5] Integration spec `apps/core-api/test/integration/artifact-grants.integration-spec.ts` (LocalStack S3): happy path equals base64-path artifact view; grant reuse → 409; expired → 410; checksum/size mismatch → 422 + object gone; flag off → routes absent (404)
- [x] T033 [US5] DESCOPED-WITH-REASON (design-review F16):  Add the grant-based upload flow to the web SPA artifact share UI in `apps/web` (feature-flag driven by a capabilities read; falls back to the base64 path when the grant endpoint 404s), including client-side sha256 computation

**Checkpoint**: all five stories independently testable.

## Phase 8: Polish & cross-cutting

- [x] T034 [P] Run the full quickstart.md tour locally (legacy mode, extracted mode, rollback drill SC-008) and record results in `specs/20260825-service-extraction-roadmap/quickstart-results.md`
- [x] T035 [P] Best-effort (non-gating, per Clarifications) Fly/K8s manifest updates for the three services where those trees already describe core-api
- [x] T036 Full gate: `pnpm nx run-many -t lint,typecheck,test` green; fix fallout

## Phase 9: US7 — observability offload (operator-directed, 2026-08-25)

- [x] T037 [US7] Create `deploy/aws/modules/observability` (main/iam/outputs/variables/versions + user_data + compose template) on the keycloak-module pattern; move the eight observability config templates there; rewire prometheus targets to the app's published exporter ports and alertmanager to the canonical `api.landfalls.ai` origin
- [x] T038 [US7] Strip the five stanzas + volumes + config params/fetches from `modules/app_instance`; keep promtail with `loki_push_url`; core-api + extracted entrypoints publish :9464-:9467 and export OTLP to `otel_collector_endpoint`
- [x] T039 [US7] `modules/network`: `observability` + `observability_scrape` SG pairing (gated by `enable_observability_instance`), scrape SG folded into `app_extra_security_group_ids`
- [x] T040 [US7] Wire `envs/dev` (fixed 10.0.1.60, module instantiation, app-side endpoint literals) and `envs/prod` (explicit placeholders, no module); both `terraform validate` green; all rendered templates YAML-parse

## Dependencies & execution notes

- Phase 1 → Phase 2 → US1 → US4 (worker exists) → US2 → US3 → US5; US2/US3/US5 are mutually independent after Phase 2 and could reorder if needed.
- [P] groups: T008/T009/T010 (distinct call-site files); T016/T017/T018 (distinct sweep files); T004 alongside T005; T034/T035.
- MVP scope = Phase 1 + Phase 2 + US1 (T001-T014).
- AWS dev verification of compose/Caddy wiring happens on the post-merge deploy per the repo's deploy flow; tasks deliver the wiring plus local verification, and cutover flags/routes ship OFF (FR-013).
