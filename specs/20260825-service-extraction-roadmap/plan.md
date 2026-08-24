# Implementation Plan: Service Extraction Roadmap

**Branch**: `20260825-service-extraction-roadmap` | **Date**: 2026-08-25 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `/specs/20260825-service-extraction-roadmap/spec.md`

## Summary

Split core-api's correlated-load hot spots into three new deployables plus one no-new-service change, all behind per-story kill switches that default to today's behavior: (US1) diagnosis runs move to a JetStream-consumed `background-worker` via a new `DiagnosisLauncher` seam; (US2) the public webhook surface redeploys as `trigger-ingest`, same pipeline, isolated process, Caddy-routed; (US3) the Socket.IO namespace moves to `realtime-gateway`, with core-api publishing through the Redis emitter that matches the already-deployed Redis adapter; (US4) the outbox relay and nine cron sweeps consolidate into the same `background-worker` behind `BACKGROUND_ROLES`; (US5) web artifact uploads switch to single-use presigned grants (voice excluded per research R5). Full decisions with source evidence: [research.md](research.md).

## Technical Context

**Language/Version**: TypeScript 5.x / Node 20, NestJS 10 (house standard)
**Primary Dependencies**: existing `@landfall/*` libs (config, events, auth, persistence, observability), `nats` (JetStream via `NatsEventBus`, gaining a new `subscribeDurable` pull-consumer API), `socket.io` + `@socket.io/redis-adapter` + `@socket.io/redis-emitter` (all already installed; emitter proven in `cxi-grpc-server.main.ts`), AWS SDK v3 presigner (`@aws-sdk/s3-request-presigner`, the one genuinely new package, same family as the installed S3 client)
**Storage**: existing Postgres (RLS) via Prisma; one new table `artifact_upload_grants`; JetStream streams for the diagnosis job subject; Redis unchanged
**Testing**: Jest unit + Testcontainers integration (existing suites must stay green; new integration specs per story)
**Target Platform**: AWS dev compose stack + local dev (gating, per Clarifications); Fly/K8s best-effort
**Project Type**: monorepo backend services (three new Nx NestJS apps)
**Performance Goals**: SC-002 (no cross-degradation of API latency under N-times investigation concurrency); SC-004 (zero realtime disconnects on API deploys)
**Constraints**: no new infrastructure component classes; wire contracts to SPA/CLI/providers unchanged; every story independently revertible by config (SC-008); CLI repo untouched
**Scale/Scope**: 3 new apps, ~9 sweep-site edits, 2 launcher call-site edits, 1 new table + 2 endpoints, deploy wiring for 2 gating environments

## Constitution Check

*Gate evaluated against constitution v1.4.1 before Phase 0; re-checked after Phase 1 design.*

- **I. Buy/adopt over build (CNCF-first)**: PASS. Reuses deployed NATS JetStream, Redis, Socket.IO adapter family, Terminus, `@nestjs/schedule`. The only new packages are the Redis emitter (same family as the installed adapter) and the AWS presigner (same family as the installed S3 client). No queue, scheduler, or gateway is built from scratch. Evidence per decision in research.md.
- **II. Security & multi-tenant isolation**: PASS. No auth/tenancy/RLS change (spec FR-015 forbids it). Extracted services reuse the same guards, token verifier, RLS-scoped Prisma access. Upload grants are tenant-scoped, single-use, short-TTL, policy-checked at finalize; the public webhook surface keeps every fail-closed guard and body cap it has today.
- **III. Scale from day one**: PASS — this feature is that principle applied: stateless services, event-driven decoupling, horizontal-scale-ready workers.
- **IV. Event-sourced truth**: PASS. The timeline remains the source of truth; diagnosis steps and artifact events append through the existing paths; redelivery idempotency leans on existing run-lifecycle rows.
- **V. Human-in-the-loop / approval gates**: PASS (untouched).
- **VI. Monorepo + NestJS**: PASS. Three new `apps/` entries in NestJS monorepo mode, sandbox-worker as the scaffold precedent.
- **VII. Test-backed delivery**: PASS. Per-story integration specs (see tasks); existing suites are regression gates; kill-switch defaults mean untouched behavior is byte-identical until cutover.
- **Integration DoD (v1.2.0) + local-mock gate (v1.4.0)**: N/A — no new or materially changed externally-facing integration; provider-facing behavior is contractually unchanged (FR-005, FR-006). Recorded in research R9.
- **Senior design review (v1.3.0)**: scheduled between this plan and `/speckit-tasks`; findings will be recorded in `design-review.md` in this directory.

**Post-Phase-1 re-check**: PASS unchanged; the one deviation (worker mounts feature-module controllers) is recorded in Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/20260825-service-extraction-roadmap/
├── plan.md              # This file
├── research.md          # Phase 0 (complete)
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/           # Phase 1
│   ├── diagnosis-job.md
│   ├── ingest-routing.md
│   ├── realtime-emitter.md
│   └── artifact-grants.md
├── design-review.md     # v1.3.0 gate output (pre-tasks)
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
# REVISED at task-generation time (recorded as design-review.md F13): the three
# deployables are ADDITIONAL ENTRYPOINTS of the core-api project, not separate
# apps/ directories. Rationale: their modules (RealtimeModule, IncidentsModule,
# TriggersModule, the sweep modules) live in apps/core-api/src and a separate
# Nx app cannot import another app's source; core-api already ships a second
# entrypoint this exact way (apps/core-api/src/edge/cxi-grpc-server.main.ts +
# project.json serve target). Same compiled artifact, different command per
# compose service — still three independently deployed, routed, health-checked
# services (the Clarification's "3 new apps" as deployables), and zero new
# container images.
apps/
├── core-api/src/worker.main.ts                   # NEW entrypoint — background-worker
│   └── worker/{worker-app.module.ts, worker-health.controller.ts, diagnosis-consumer.service.ts}
├── core-api/src/trigger-ingest.main.ts           # NEW entrypoint — public webhook surface
│   └── ingest/{ingest-app.module.ts, ingest-health.controller.ts}
├── core-api/src/realtime-gateway.main.ts         # NEW entrypoint — Socket.IO gateway
│   └── realtime/{gateway-app.module.ts}          # readiness: Postgres + Redis (F8)
├── core-api/
│   └── src/
│       ├── diagnosis/diagnosis-launcher.ts       # NEW seam (inline|queue)
│       ├── diagnosis/diagnosis.service.ts        # + awaitable executeRun for the worker (F6)
│       ├── diagnosis/diagnosis.controller.ts     # call-site → launcher (F3: the human start path)
│       ├── triggers/triggers.service.ts          # call-site → launcher
│       ├── demo/demo-connection.service.ts       # call-site → launcher
│       ├── realtime/realtime.publisher.ts        # + emitter backend (REALTIME_MODE)
│       ├── realtime/realtime.module.ts           # conditional gateway mount
│       ├── artifacts/                            # + grant/finalize endpoints
│       └── <nine sweep services>                 # + role guard first line
libs/
├── config/src/config.schema.ts                   # + BACKGROUND_ROLES, REALTIME_MODE,
│                                                 #   DIAGNOSIS_EXECUTION, ARTIFACT_DIRECT_UPLOAD_ENABLED
├── events/src/{outbox-relay.worker.ts,nats-event-bus.ts,index.ts}  # role gate; NEW subscribeDurable (durable pull consumer, F1)
└── persistence/prisma/schema.prisma              # + artifact_upload_grants
deploy/aws/modules/app_instance/
    ├── templates/docker-compose.yml.tftpl         # + 3 service stanzas (core-api image, command
    │                                              #   override per entrypoint, explicit healthcheck — F12/F13)
    └── templates/Caddyfile.tftpl                  # /socket.io + public webhook route cutover
                                                   # images.tf UNCHANGED (no new images — F13)
apps/web/src/...                                   # artifact upload grant path (US5)
```

**Structure Decision**: monorepo backend extension; three new apps mirror `apps/sandbox-worker`'s Nx scaffolding; all cross-service communication rides existing Postgres/NATS/Redis, no service-to-service HTTP.

## Delivery order

Story order is priority order and each lands green before the next starts: US1 (launcher + worker app + queue mode) → US4 (roles into the same worker; smallest increment once the app exists) → US2 (trigger-ingest app + Caddy) → US3 (realtime-gateway + emitter) → US5 (grants + SPA). Rationale: US4 rides US1's app; US2/US3 are independent edges; US5 is orthogonal.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| background-worker mounts feature-module controllers it never serves publicly | The nine sweeps live inside feature modules alongside controllers; importing the module is the only non-invasive way to get their DI graphs | Stripping controllers would require converting nine static modules to dynamic `register()` variants, a large blast radius for zero user-visible gain; worker has no public route and the same guards apply (research R2) |
| Spec FR-004 amended from "durably enqueues" to "isolated ingest surface" | Guards need Postgres for secret verification either way; a queue adds an acknowledged-then-lost failure mode | Recorded in research R3 and the spec's own amendment note; outcomes (SC-003) unchanged |
| When MCP/selfmon flags are on, background-worker also mounts their controllers (MCP OAuth surface, SNS endpoint) on its unrouted listener | `McpSweepService`/`SelfMonReconcileService` exist only inside those flags' `register()` branches (design-review F7); the worker shares core-api's rendered `.env`, so sweep existence tracks the environment exactly as today | Extracting the two sweeps out of their gated modules would split flag ownership across apps and desynchronize sweep existence from the surfaces they sweep |
