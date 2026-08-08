# Implementation Plan: Heartbeat Registration + Ping Endpoint

**Branch**: `066-tenant-heartbeats` | **Date**: 2026-08-08 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/066-tenant-heartbeats/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Story #224 adds the dead-man's-switch primitive Opsgenie is known for: a new tenant-scoped,
RLS-protected `heartbeats` table (name/interval/grace/last-seen — NOT event-sourced, since a
heartbeat's state must update idempotently in place per FR-010, unlike everything else in this
codebase) behind admin-gated CRUD reusing the exact `SessionAuthGuard`/`PoliciesGuard`/
`@RequirePermission('admin', ...)` chain `integrations.controller.ts` already uses, plus a
token-authenticated `POST /o/:slug/heartbeats/:name/ping` that reuses the existing per-tenant
`Organization.triggerIngestTokenHash` (the same credential `POST /triggers` already verifies),
adapted rather than reused verbatim because the ping route names its tenant in the path while
`POST /triggers` derives it from the token alone. The three ways a ping can fail (bad token,
wrong tenant, unknown heartbeat name) are collapsed to one byte-identical rejection shape,
extending a no-enumeration-oracle pattern already established twice in this codebase (feature
040's SNS endpoint, feature 054's ingest hardening). This story deliberately stops at recording
`last_seen_at`; the silence-detection sweep that turns a quiet heartbeat into a real incident is
explicitly sibling story #226, not built here.

## Technical Context

**Language/Version**: TypeScript (NestJS), matching `apps/core-api`.
**Primary Dependencies**: `@nestjs/throttler` (already adopted, used the same way
`session-throttle.guard.ts`/`mcp-throttle.guard.ts` already use it) — no new package.
**Storage**: PostgreSQL — one new table, `heartbeats`, migration `0030_heartbeats` (or next free
number at implementation time), RLS-protected identically to `voice_recordings`/
`integration_configs`.
**Testing**: Jest unit tests for validation + the ping guard's verification-order logic; a
Testcontainers integration spec (`heartbeats.integration-spec.ts`) proving CRUD, admin-gating,
RLS isolation, ping idempotency, and the byte-identical three-way rejection.
**Target Platform**: Linux server (core-api container).
**Project Type**: Web service (NestJS monorepo) — backend-only; no web/UI change in this story
(a UI for managing heartbeats is not named in the story's acceptance criteria).
**Performance Goals**: N/A beyond the existing throttled-endpoint characteristics — a single
`UPDATE ... WHERE tenant_id = $1 AND name = $2` per ping, no read-then-write.
**Constraints**: MUST NOT accumulate per-ping history (FR-010); MUST NOT let the ping endpoint
distinguish bad-token / wrong-tenant / unknown-name failures (FR-008/FR-009); MUST NOT implement
the silence sweep or incident-opening (explicitly sibling story #226's scope).
**Scale/Scope**: One new table, one new migration, one admin-gated CRUD controller/service, one
new ingest-token-adjacent ping guard, zero new timeline event types, zero new npm dependencies.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: Reuses the already-adopted `@nestjs/throttler` and the existing
  `PoliciesGuard`/RBAC chain; no new authz or rate-limiting library. PASS.
- **II. Security & Multi-Tenant Isolation First**: RLS on the new table from day one; admin-only
  CRUD via the established permission chain; the ping guard fails closed with a no-oracle,
  byte-identical rejection across all three failure modes (FR-008/FR-009); cross-tenant access is
  rejected identically to not-found (FR-005). PASS.
- **III. Built for Scale & Statelessness**: The ping handler is a single stateless
  `UPDATE ... WHERE` — no in-memory state, safe under multiple replicas; rate-limiting is keyed
  per-tenant so no cross-tenant interference. PASS.
- **IV. Event-Sourced Truth & Auditability**: A deliberate, justified exception — a heartbeat's
  `last_seen_at` is ordinary mutable tenant state, not a timeline projection, because FR-010
  explicitly forbids per-ping accumulation (the opposite of what an event-sourced approach would
  produce). This mirrors how `integration_configs` (feature 041) is already ordinary mutable
  tenant configuration, not an event stream — not a new category of exception. No Complexity
  Tracking entry needed since this follows an already-established precedent in the same codebase
  rather than introducing a new architectural pattern.
- **V. Human-in-the-Loop**: N/A for this story — registering a heartbeat is admin configuration
  (already human-gated by `PoliciesGuard`), not a state-changing action against an external
  system; pinging is an external system informing Landfall of its own status, not Landfall acting
  on anything. The sibling sweep story (#226), which DOES open an incident, is where a
  human-in-the-loop consideration would apply to the resulting *incident* lifecycle (unchanged,
  existing incident semantics) — out of scope here.
- **VI. Monorepo & Framework Discipline**: Ordinary NestJS controller/service/guard inside
  `apps/core-api`; Prisma model + migration inside `libs/persistence`. No new service. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: FR-001–FR-012 and SC-001–SC-005 are each directly
  testable; a Testcontainers suite is planned covering RLS isolation and the no-oracle rejection
  property specifically (not just happy-path CRUD). PASS.

No violations requiring a Complexity Tracking entry.

## Project Structure

### Documentation (this feature)

```text
specs/066-tenant-heartbeats/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md         # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
│   └── heartbeats.md
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/persistence/prisma/
├── schema.prisma                          # MODIFY: add `model Heartbeat`
└── migrations/0030_heartbeats/             # NEW: migration.sql (table + RLS + constraints)

apps/core-api/src/heartbeats/               # NEW module
├── heartbeats.module.ts
├── heartbeats.service.ts                   # CRUD (withTenant-wrapped) + recordPing()
├── heartbeats.controller.ts                # admin CRUD routes (SessionAuthGuard/PoliciesGuard)
├── heartbeat-ping.controller.ts            # the ping route (separate controller: different guard chain)
└── heartbeat-ping.guard.ts                 # adapted ingest-token verification (research.md R2/R3)

apps/core-api/test/integration/
└── heartbeats.integration-spec.ts          # NEW
```

**Structure Decision**: Single project (NestJS monorepo), a new small `apps/core-api/src/heartbeats/`
module plus one Prisma migration. No new deployable app, no new npm dependency. The ping route is
split into its own controller (rather than living on `heartbeats.controller.ts`) because it needs
a fundamentally different guard chain (ingest-token, not session) — mirrors how `POST /triggers`
already lives in its own controller separate from session-authenticated routes.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

None.
