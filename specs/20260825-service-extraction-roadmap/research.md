# Research: Service Extraction Roadmap

**Feature**: `20260825-service-extraction-roadmap` | **Date**: 2026-08-25

Every decision below was checked against the live source in this worktree, not recalled from documentation. File references are the evidence.

## R1: Job transport for investigation runs — reuse the existing JetStream bus

**Decision**: US1 uses the existing `NatsEventBus` (`libs/events/src/nats-event-bus.ts`), which already speaks JetStream (`this.connection.jetstream()`, durable `consumerOpts`, at-least-once). A new subject `landfall.diagnosis.run.requested` carries run-request jobs; the background worker subscribes with a durable consumer and manual ack after the run reaches a terminal state.

**Rationale**: Three in-process subscribers already prove the pattern end to end (`demo-auto-archive.service.ts:32`, `workflow-step-runner.service.ts:58`, `org-memory-extraction.service.ts:70`, all on `INCIDENT_SUBJECT`). No new infrastructure class (constitution: buy/adopt over build), and the transactional outbox (`libs/events/src/outbox.service.ts`) already gives publish-after-commit semantics.

**Alternatives considered**: BullMQ/Redis queues (new dependency class, second queueing system beside JetStream, rejected); Postgres SKIP LOCKED job table (workable but duplicates what JetStream durable consumers already provide).

**Verified seam**: today exactly two call sites start runs by injecting `DiagnosisService` directly: `apps/core-api/src/triggers/triggers.service.ts:73` and `apps/core-api/src/demo/demo-connection.service.ts:33` (plus chat-reaction inside the diagnosis module itself). A thin `DiagnosisLauncher` provider replaces those direct calls and either runs inline (legacy mode) or enqueues (queue mode) per R6's kill switch.

**Redelivery idempotency**: `DiagnosisService` already maintains run-lifecycle rows on the timeline and refuses concurrent/duplicate runs (`isRunActive`, ConflictException). The worker consumer checks run state before starting: a redelivered job for a concluded run is acked and dropped. Ack wait must exceed `DIAGNOSIS_RUN_TIMEOUT_MS` (120s default) with margin; 180s.

## R2: Worker topology — one `background-worker` app with role flags

**Decision**: One new NestJS app `apps/background-worker` hosting three roles behind a `BACKGROUND_ROLES` config value (comma list: `diagnosis`, `relay`, `sweeps`): the diagnosis job consumer (R1), the outbox relay tick (today `libs/events/src/outbox-relay.worker.ts` runs in every core-api replica), and the nine `@Cron` sweeps.

**Rationale**: Clarification session decision (3 new apps). All three roles share the same process shape (queue/cron consumer, Postgres+NATS+Redis, no public surface). Role flags keep diagnosis-only replicas possible later without a fourth app.

**Semantics of `BACKGROUND_ROLES`** (back-compat is the kill switch, FR-013):
- unset (default) → legacy behavior: relay and sweeps run in-process wherever their modules load (today's behavior, byte-identical; core-api unchanged until the operator opts in).
- `none` → this process runs no background roles (what core-api's AWS env sets after cutover).
- explicit list → run exactly those roles (what background-worker sets).

Each sweep service gets a first-line `if (!this.config.runsBackgroundRole('sweeps')) return;` guard at its tick; the relay worker and diagnosis consumer gate the same way at `onModuleInit`. The nine sweep sites (verified by grep): `slo-evaluator`, `voice-retention`, `escalation-sweep`, `oncall-handoff-sweep`, `selfmon-reconcile`, `mcp-sweep`, `cli-handoff-sweep`, `provisional-sweep`, `domain-claim`.

**Accepted tradeoff, recorded**: the worker app imports feature modules that also declare controllers (e.g. `VoiceModule`, `SloModule`), so those REST routes exist on the worker's HTTP listener too. The worker is not publicly routed (no Caddy route; only `/health/*` is consumed), the same guards protect every route, and stripping controllers per-module would mean invasive dynamic-module rewrites across nine modules. Deviation noted in plan Complexity Tracking.

**Existing per-sweep locks stay**: `voice-retention`'s Redis lock and `slo-evaluator`'s single-flight remain as written; they are harmless under single-worker execution and still correct if someone scales the worker to two replicas.

## R3: Trigger ingest — same pipeline, isolated deployable (spec FR-004 wording amended)

**Decision**: `apps/trigger-ingest` is a second deployment of the existing trigger pipeline, not a new queue producer. It mounts exactly the public webhook surface: the PagerDuty/Opsgenie/GitHub/Alertmanager controllers + guards from `apps/core-api/src/triggers/` (plus the multi-source controller's public paths and `selfmon`'s SNS controller), with the same route-scoped body caps, and executes the same `TriggersService` → incidents pipeline against the same Postgres. Caddy routes only the exact public webhook paths to it; the authenticated per-org trigger-admin routes (e.g. `POST /o/:slug/triggers/alertmanager-secret`) stay on core-api.

**Rationale (this amends the spec's original "durably enqueues" wording)**: the guards already require Postgres to verify per-tenant secrets (verified: `opsgenie-webhook.guard.ts:163-200` injects `PrismaService` and resolves the org by secret hash), and the incident event store *is* the durable record. Inserting a JetStream envelope between guard and pipeline would (a) not remove the Postgres dependency, (b) change every controller's response semantics across five providers, and (c) add a failure mode (queue down = alert lost after acknowledgment) without adding availability. Process isolation alone delivers the spec's actual outcomes: intake survives core-api deploys/outages (SC-003) and bursts land on an isolated service (US2 scenario 4). The spec's FR-004 and US2 scenario texts are updated to match; recorded in the spec's Clarifications.

**Alternatives considered**: full envelope-queue design (rejected above); keeping ingest in core-api with more replicas (rejected: doesn't survive deploys of the shared binary, and keeps public burst traffic on the same event loop as war rooms).

## R4: Realtime gateway — Socket.IO emitter seam

**Decision**: `apps/realtime-gateway` hosts `RealtimeModule` (gateway + Redis adapter, from `apps/core-api/src/realtime/`). In core-api, `RealtimePublisher` (verified: a DI leaf that requires a bound in-process Socket.IO `Server`, `realtime.publisher.ts:26-50`) gains a second backend: when `REALTIME_MODE=remote`, core-api mounts no gateway and the publisher emits through `@socket.io/redis-emitter` over the same Redis instance/channels the existing `@socket.io/redis-adapter` already uses, so the gateway's Socket.IO server delivers to rooms exactly as a second replica would today. Wire contract to the SPA is unchanged (same namespace, rooms `tenant:<t>:incident:<i>`, same event names).

**Rationale**: the Redis adapter protocol is the already-proven cross-instance fan-out (`redis-io.adapter.ts`, US8/FR-034); the emitter is the same family/protocol published for exactly this topology. Session auth reuses `libs/auth`'s token verifier, already shared.

**Kill switch**: `REALTIME_MODE` defaults to `local` (today's in-process gateway, byte-identical). `remote` activates the split. Caddy's `/socket.io/*` route moves from `core-api:3001` to `realtime-gateway` only when dev cuts over; the Caddyfile's own comment block (lines 87-94) records the history of this exact route silently pointing at a service with no Socket.IO server, so the cutover ships with a live end-to-end check (FR-009).

**New dependency**: `@socket.io/redis-emitter` (same maintainer/family as the adapter already in use). Buy-over-build: yes, adopted not built.

## R5: US5 narrows to artifacts; voice uploads excluded (conflict with shipped invariants)

**Decision**: Presigned direct upload applies to **artifacts only**, and only on the web SPA path. Voice audio keeps its current API-proxied path entirely.

**Rationale (live-source conflict found during this research)**: feature 051 baked two deliberate invariants into voice: the ledger row exists before any byte and every upload advances the ledger atomically FIRST, object write SECOND (FR-006), and bytes are proxied through the API, never a presigned URL (FR-013) (`voice-recording.service.ts:1-8`). Presigning voice uploads would invert FR-006's ordering and contradict FR-013's recorded posture. Overturning a shipped safety decision is its own spec, not a rider on this one. The artifacts path has no such invariant: bytes already land in the S3-compatible object store via `object-store`, and the CLI/edge base64 route (`POST .../artifacts`, capped 5 MiB) stays unchanged so the separately-versioned CLI needs no release.

**Shape**: `POST /o/:slug/incidents/:id/artifacts/grant` issues a single-use, short-TTL presigned PUT plus a pending grant record; `POST .../artifacts/finalize` verifies the object (existence, size ≤ cap, content type), then appends the same `artifact.shared` timeline event as today. Config-gated `ARTIFACT_DIRECT_UPLOAD_ENABLED`, default off (FR-013). LocalStack S3 supports presigned PUT, so local dev and the guided demo keep working.

**Spec impact**: FR-012 and US5 acceptance text updated to scope voice out, with this file as the recorded reason.

## R6: Rollout & kill switches (FR-013) — one switch per story

| Story | Switch | Default | Effect when on |
|-------|--------|---------|----------------|
| US1 | `DIAGNOSIS_EXECUTION=queue` | `inline` | Launcher enqueues to JetStream instead of running in-process |
| US2 | Caddy route cutover (infra), service always-on once deployed | routes stay on core-api | Public webhook paths proxy to trigger-ingest |
| US3 | `REALTIME_MODE=remote` | `local` | core-api emits via Redis emitter; gateway serves WS |
| US4 | `BACKGROUND_ROLES=none` on core-api | unset (legacy) | core-api stops relay+sweeps; worker owns them |
| US5 | `ARTIFACT_DIRECT_UPLOAD_ENABLED=true` | `false` | SPA offered grant-based upload; base64 path still accepted |

Every switch reverts today's behavior with a config change and compose restart (`redeploy_compose` target), no image rebuild (SC-008).

## R7: Deploy wiring (gating: AWS dev + local)

**Verified mechanism**: images are declared in `deploy/aws/modules/app_instance/images.tf` (`sandbox-worker = "deploy/docker/sandbox-worker.Dockerfile"` at line 53 is the pattern), ECR repo per app in `main.tf`, service stanzas in `templates/docker-compose.yml.tftpl` (sandbox-worker at line 128 with awslogs), routing in `templates/Caddyfile.tftpl`. Three additions follow the sandbox-worker pattern verbatim: Dockerfile, ECR repo, compose stanza with health check + awslogs group, env from the same rendered `.env`. `deploy-aws-dev.yml` builds whatever `images.tf` declares; CI's nx-affected verify picks new apps up automatically. Local dev: three new `pnpm nx serve` targets plus docker-compose additions in the dev stack. Fly.io/K8s manifests: best-effort additions, non-gating (Clarification).

## R8: New app scaffolding

Follow `apps/sandbox-worker` for project.json/webpack/Jest and `apps/core-api/src/health/` (Terminus) for `/health/live` + `/health/ready` (readiness gates on each app's real dependencies: worker → Postgres/Redis/NATS; trigger-ingest → Postgres/NATS; realtime-gateway → Redis). All three take `AppConfigModule.forRoot()` first in imports (the validate-flag ordering invariant).

## R9: Constitution gates

- Integration DoD items 1-4 (docs page, signal catalog, incident triggering, architecture page) and the v1.4.0 local-mock gate: **N/A** — this feature adds no new externally-facing integration; it relocates existing surfaces. The docs-site "Integrations Architecture" page is untouched because provider-facing behavior is unchanged.
- v1.3.0 senior design review: runs after plan, before tasks; findings recorded in this directory.
- CLAUDE.md Active-plan pointer: per standing operator convention it is updated when a feature ships, not per-plan; deliberately not touched here.
