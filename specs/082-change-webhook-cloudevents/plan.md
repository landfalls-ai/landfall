# Implementation Plan: Generic Inbound Change Webhook (CloudEvents)

**Branch**: `082-change-webhook-cloudevents` | **Date**: 2026-08-10 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/082-change-webhook-cloudevents/spec.md` (GitHub issue landfalls-ai/landfall#287, epic #284)

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Add one new, per-tenant, feature-flagged inbound endpoint that accepts a **CloudEvents 1.0** envelope (binary or structured content mode) from any CI/CD or GitOps tool the organization already runs, authenticates it with a reused per-tenant hashed ingest token (feature 002's existing mechanism), and turns it into the **existing, unchanged** `change.detected` timeline event — behind the `ChangeSourceRead` port / `change` capability that story #285 (`specs/077-change-source-capability/`) introduces. The endpoint follows feature 040's `POST /triggers/aws-sns` security posture almost exactly: cost-ascending rejection checks, a byte-identical refusal body for every rejection reason, and complete absence (not a guarded 403) when its flag is off. New work is: one small NestJS module (`apps/core-api/src/changes/`), one new Prisma table for pre-correlation staging + idempotency (`stored_changes`), and a docs-site setup guide (constitution v1.1.0's integration-documentation gate).

## Technical Context

**Language/Version**: TypeScript 5.x / Node.js (matches the rest of `apps/core-api`)
**Primary Dependencies**: NestJS (existing); `cloudevents` npm package (the official CNCF `cloudevents/sdk-javascript` SDK) — **new** dependency, evaluated in research.md R1; Zod (existing, already used for `ChangeDetectedPayloadSchema`); Prisma (existing)
**Storage**: PostgreSQL via the existing tenant-isolated, `FORCE ROW LEVEL SECURITY` Prisma/`withTenant` pattern — one new table, `stored_changes` (see data-model.md)
**Testing**: `node --test` / Jest unit tests for the pure envelope-parsing + rejection-ordering logic; a Testcontainers integration spec (`apps/core-api/test/integration/change-webhook.integration-spec.ts`) proving multi-replica idempotency, byte-identical rejections, and route absence when disabled — mirroring `apps/core-api/test/integration/timeline-watcher.integration-spec.ts` and feature 040's SNS integration spec
**Target Platform**: Linux server (existing `core-api` deployment — Fly.io / K8s / AWS EC2 paths, unchanged)
**Project Type**: Web service (NestJS backend module addition; no frontend beyond the existing admin integrations UI extended for FR-015)
**Performance Goals**: No new goal beyond the existing ingest endpoints' posture — this is a low-volume webhook (one event per deploy/config-change), not a high-throughput path
**Constraints**: A request failing the cheapest rejection check MUST cost zero DB/network I/O (FR-005/SC-004); every rejection response MUST be byte-identical (FR-004/SC-002); the route MUST NOT exist when `CHANGE_WEBHOOK_ENABLED` is unset (FR-012/SC-005)
**Scale/Scope**: Per-tenant; one endpoint, one new table, one new module; no change to `change.detected`'s existing consumers (scribe, postmortem, vetting, MCP brief) per FR-014/Assumptions

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. The envelope format itself is adopted (CNCF CloudEvents spec), and envelope parsing/validation is delegated to the official `cloudevents` SDK rather than hand-rolled (research.md R1 records the evaluation). The only "built" pieces are Landfall-specific: the tenant-credential guard (reusing feature 002's existing mechanism, not a new one) and the mapping into the existing `change.detected` event.
- **II. Security & Multi-Tenant Isolation** — PASS. Per-tenant credential, default-deny, byte-identical rejections (no cross-tenant or configuration oracle), `stored_changes` is tenant-scoped with `FORCE ROW LEVEL SECURITY` like every other tenant table since migration 0007.
- **III. Built for Scale & Statelessness** — PASS. Idempotency check (FR-007) is against durable Postgres state, not in-process memory, so it is correct across replicas by construction (mirrors feature 048's precedent, verified live in this plan's Story 3 acceptance test).
- **IV. Event-Sourced Truth & Auditability** — PASS. No new timeline event type; the endpoint is a new *producer* of the existing `change.detected` event. Rejections are recorded to the audit log (feature 040's `RejectionAudit` pattern) even though the HTTP response stays uniform.
- **V. Human-in-the-Loop** — N/A. This is a read-shaped ingestion path (it records information, it does not execute any state-changing action against an external system); no approval gate applies, consistent with how `change.detected` is treated everywhere else it's produced (the watcher).
- **VI. Monorepo & Framework Discipline** — PASS. New NestJS module under `apps/core-api/src/changes/`, `DynamicModule.register()` gated on an env var exactly like `SelfMonitoringModule`, no new service/app.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. This plan is itself the SDD artifact; FR-016 carries the constitution's integration-documentation requirement as an explicit functional requirement (docs-site guide is a task, not an afterthought).

No violations requiring Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/082-change-webhook-cloudevents/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/
│   └── change-webhook-ingest.md
└── tasks.md              # Phase 2 output (/speckit-tasks — not created here)
```

### Source Code (repository root)

```text
apps/core-api/src/changes/                     # NEW module
├── change-webhook.module.ts                   # DynamicModule.register(), CHANGE_WEBHOOK_ENABLED-gated
├── change-webhook.controller.ts                # POST /triggers/changes/ingest (no org slug — tenant from token; binary + structured CE modes)
├── change-webhook-token.guard.ts                # ChangeWebhookIngestTokenGuard — structural copy of triggers/ingest-token.guard.ts
├── change-webhook.service.ts                   # CloudEvent → changeType mapping, idempotency check, persistence
├── change-webhook-rejection-audit.ts           # Mirrors apps/core-api/src/selfmon/rejection-audit.ts
├── stored-change.repository.ts                 # Tenant-scoped CRUD over `stored_changes`, retroactive-correlation query
└── change-webhook-config.controller.ts          # Admin (session-authed): GET/rotate the ingest token + show the URL (FR-015), under /o/:slug/changes/webhook-config

apps/core-api/src/incidents/watcher/
└── watcher.service.ts                          # UNCHANGED by this feature — retroactive correlation reads
                                                 # `stored_changes` via the SAME `ChangeSourceRead` port from #285,
                                                 # this feature only ever writes into that store, never bypasses the port

libs/contracts/src/trigger-events.ts             # UNCHANGED — `change.detected` / `ChangeDetectedPayloadSchema` as-is

libs/integrations/src/change-source.ts           # From #285 (dependency, not built here) — this feature's
                                                  # `GenericWebhookChangeSource` registers against that port

libs/persistence/prisma/schema.prisma            # + `StoredChange` model
libs/persistence/prisma/migrations/00NN_stored_changes/  # NEW migration

apps/core-api/test/integration/
└── change-webhook.integration-spec.ts           # Testcontainers: byte-identical rejections, cost-ascending I/O,
                                                  # multi-replica idempotency, route absence when disabled,
                                                  # retroactive correlation window

apps/docs/                                       # FR-016 — customer-facing setup guide (AWS/Coralogix pattern)
├── src/pages/integrations/change-webhook.tsx    # NEW
├── src/nav.ts                                   # + registry entry
└── src/pages/DocsIndex.tsx                      # + card
```

**Structure Decision**: A new, self-contained `apps/core-api/src/changes/` module — not folded into `apps/core-api/src/triggers/` (which owns *incident-opening* ingestion: PagerDuty/Opsgenie/generic triggers) and not into `apps/core-api/src/incidents/watcher/` (which owns *reading* change sources for correlation, per #285). This endpoint is neither — it's a third thing, an inbound *writer* into the change-source data #285's port later reads, exactly mirroring how `apps/core-api/src/selfmon/` is its own module rather than being folded into `triggers/` despite also being a public, signature-verified, incident-relevant public endpoint. Reuses feature 002's `IngestTokenGuard`-adjacent credential pattern rather than the SNS-signature pattern, since there is no AWS-style public-key infrastructure to verify against here — the trust primitive is a per-tenant shared secret, exactly as trigger ingestion already uses.

## Complexity Tracking

*No Constitution Check violations — table intentionally empty.*
