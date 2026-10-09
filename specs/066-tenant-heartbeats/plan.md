# Implementation Plan: Heartbeat Registration + Ping Endpoint

**Branch**: `199-tenant-heartbeats` | **Date**: 2026-09-11 (re-verified; originally drafted 2026-08-08 on stale branch `066-tenant-heartbeats`) | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/066-tenant-heartbeats/spec.md` (GitHub Story #224, part of Epic #199)

## Summary

Story #224 adds the dead-man's-switch primitive Opsgenie is known for: a new tenant-scoped,
RLS-protected `heartbeats` table (name/interval/grace/last-seen — NOT event-sourced, since a
heartbeat's state must update idempotently in place per FR-010) behind gated CRUD reusing the
`SessionAuthGuard`/`PoliciesGuard`/`@RequirePermission` chain, per-method (`member` for reads,
`admin` for writes) matching the most recently-shipped sibling (`maintenance-windows.controller.
ts`), plus a token-authenticated `POST /o/:slug/heartbeats/:name/ping` that reuses the *exact same*
`resolveOrgByIngestTokenHash` function `POST /triggers` already calls — not a new SQL lookup — with
an added equality check against the route's `:slug`. The three ways a ping can fail (bad token,
right-token-wrong-tenant, unknown heartbeat name) are collapsed to one byte-identical rejection
shape, extending the no-enumeration-oracle pattern already established by feature 040's SNS
endpoint and feature 054's ingest hardening. A new tenant-ID-keyed throttle guard is required —
re-verification found no existing precedent keyed on a resolved tenant id (only JWT-`sub`-keyed
guards exist today), so this feature is the first. This story deliberately stops at recording
`last_seen_at`; the silence-detection sweep that turns a quiet heartbeat into a real incident is
sibling story #226 (`specs/067-heartbeat-sweep/`), planned alongside this one on the same branch.

**Re-verification note**: this plan supersedes the 2026-08-08 draft on stale branch
`066-tenant-heartbeats` (never merged — see the epic-level reconciliation report). The scope and
the shape of the requirements are unchanged; three implementation specifics changed on re-check
against current `dev` (see research.md): (1) migration number `0030`→`0064` (highest on `dev` is
now `0063`), (2) the ping guard reuses `resolveOrgByIngestTokenHash` verbatim instead of a new
per-slug SQL lookup, (3) admin-gating is per-method (`member`/`admin`) matching
`maintenance-windows.controller.ts`, not uniformly admin-only.

## Technical Context

**Language/Version**: TypeScript (NestJS), matching `apps/core-api`.
**Primary Dependencies**: `@nestjs/throttler` (already adopted) — no new package.
**Storage**: PostgreSQL — one new table, `heartbeats`, migration `0064_heartbeats` (confirm still
free at implementation time), RLS-protected identically to `voice_recordings`/`integration_configs`.
**Testing**: Jest unit tests for validation + the ping guard's verification-order logic; a
Testcontainers integration spec (`heartbeats.integration-spec.ts`) proving CRUD, member/admin
gating, RLS isolation, ping idempotency, and the byte-identical three-way rejection.
**Target Platform**: Linux server (core-api container).
**Project Type**: Web service (NestJS monorepo) — backend-only; no web/UI change (not named in
this story's acceptance criteria).
**Performance Goals**: N/A beyond existing throttled-endpoint characteristics — a single
`UPDATE ... WHERE tenant_id = $1 AND name = $2` per ping, no read-then-write.
**Constraints**: MUST NOT accumulate per-ping history (FR-010); MUST NOT let the ping endpoint
distinguish bad-token/wrong-tenant/unknown-name failures (FR-008/FR-009); MUST NOT implement the
silence sweep or incident-opening (sibling story #226's scope, `specs/067-heartbeat-sweep/`).
**Scale/Scope**: One new table, one new migration, one gated CRUD controller/service, one new
ping guard + one new throttle guard, zero new timeline event types, zero new npm dependencies.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design against constitution
v2.2.0 (ratified 2026-07-21, last amended 2026-09-06).*

- **I. Buy/Adopt Over Build**: Reuses the already-adopted `@nestjs/throttler` and the existing
  `PoliciesGuard`/RBAC chain; no new authz or rate-limiting library. PASS.
- **II. Security & Multi-Tenant Isolation First**: RLS on the new table from day one; gated CRUD
  via the established permission chain; the ping guard fails closed with a no-oracle,
  byte-identical rejection across all three failure modes (FR-008/FR-009); cross-tenant access is
  rejected identically to not-found (FR-005). PASS.
- **III. Built for Scale & Statelessness From Day One**: The ping handler is a single stateless
  `UPDATE ... WHERE` — no in-memory state, safe under N replicas; the new throttle guard's tracker
  keys on the resolved tenant id via the shared Redis-backed `ThrottlerStorage`
  (`apps/core-api/src/rate-limit/redis-throttler-storage.ts`), not in-process state, so it is safe
  under multiple replicas too — no code path assumes it is the only instance. PASS.
- **IV. Event-Sourced Truth & Immutable Auditability**: A deliberate, justified exception — a
  heartbeat's `last_seen_at` is ordinary mutable tenant state, not a timeline projection, because
  FR-010 explicitly forbids per-ping accumulation. Mirrors `integration_configs` (feature 041),
  already ordinary mutable tenant configuration in this codebase — not a new category of
  exception; no Complexity Tracking entry needed. PASS.
- **V. Human-in-the-Loop**: N/A for this story — registering a heartbeat is admin/member-gated
  configuration, not a state-changing action against an external system; pinging is an external
  system informing Landfall of its own status. The sibling sweep story (#226), which DOES open an
  incident, is where this principle bears — unchanged, existing incident semantics (a sweep or
  recovery hook never touches incident status) — out of scope here.
- **VI. Monorepo & Framework Discipline**: Ordinary NestJS controller/service/guard inside
  `apps/core-api`; Prisma model + migration inside `libs/persistence`. No new service. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: FR-001–FR-013 and SC-001–SC-005 are each directly
  testable; a Testcontainers suite covers RLS isolation and the no-oracle rejection property
  specifically. PASS.

No violations requiring a Complexity Tracking entry.

### Quality Gates: Integration Definition-of-Done (CLAUDE.md "Engineering foundations," item 3)

**S10 (senior design review)**: this section was silently absent from the original draft — corrected
here, as its own heading (distinct from Principle VI above, per the review's nit).

1. **Docs-site setup guide** — REQUIRED, not N/A (FR-013, added by this review pass): unlike sibling
   story #226 (nothing further to configure), this story's ping endpoint IS the externally-facing
   surface a customer configures their own scheduled job against — the URL shape, the bearer-token
   header, and the registration flow all need a docs page (`apps/docs`) with annotated screenshots,
   per the constitution's binding requirement.
2. **Dynamic agent discovery** — N/A, with reasoning: a heartbeat's last-seen state is ordinary
   tenant configuration (research.md R1), not a telemetry stream the investigator agent queries;
   there is no signal-catalog entry a heartbeat registration could sensibly add. (The sibling sweep,
   #226, is the half of this epic that reaches the agent through the ordinary incident/timeline
   surfaces — this story stops at recording `last_seen_at`.)
3. **Incident-triggering from its own signal** — N/A for THIS story specifically (explicitly out of
   scope — spec.md Assumptions: "the silence-detection sweep... are NOT implemented here"); this is
   sibling story #226's item to satisfy, not a gap in this one.
4. **Docs site "Integrations Architecture" page** — N/A, with reasoning: that page documents
   third-party integration architecture; a heartbeat is a native platform primitive, not a
   third-party connector, so there is no parallel architecture description forked by omitting it.

## Project Structure

### Documentation (this feature)

```text
specs/066-tenant-heartbeats/
├── plan.md              # This file
├── research.md          # Phase 0 output (re-verified 2026-09-11)
├── data-model.md         # Phase 1 output (re-verified 2026-09-11)
├── quickstart.md        # Phase 1 output (re-verified 2026-09-11)
├── contracts/
│   └── heartbeats.md    # (re-verified 2026-09-11)
└── tasks.md             # Phase 2 output (/speckit-tasks — not produced by this plan)
```

### Source Code (repository root)

```text
libs/persistence/prisma/
├── schema.prisma                          # MODIFY: add `model Heartbeat`
└── migrations/0064_heartbeats/             # NEW: migration.sql (table + RLS + constraints)

libs/contracts/src/
└── heartbeats.ts                           # NEW: HeartbeatCreateSchema/HeartbeatUpdateSchema/
                                              # HeartbeatView zod schemas + types, mirroring
                                              # maintenance-windows.ts's shape; exported from index.ts

apps/core-api/src/heartbeats/               # NEW module
├── heartbeats.module.ts
├── heartbeats.service.ts                   # CRUD (withTenant-wrapped) + recordPing()
├── heartbeats.controller.ts                # member/admin-gated CRUD routes
├── heartbeat-ping.controller.ts            # the ping route: @UseGuards(HeartbeatPingThrottleGuard,
                                              # HeartbeatPingGuard) — throttle guard FIRST (research.md S5) —
                                              # plus @SkipThrottle({default:true}) (research.md S6)
├── heartbeat-ping.guard.ts                 # reuses resolveOrgByIngestTokenHash + slug check (research.md
                                              # R2/R3); audits every rejection via a best-effort
                                              # AuditService.record() call (research.md S4)
└── heartbeat-ping-throttle.guard.ts         # NEW: guard-local `heartbeat-ping` throttler (own options,
                                              # never the global THROTTLER_OPTIONS — research.md S6),
                                              # getTracker() keyed on request.params.slug directly, with
                                              # no dependency on guard declaration order (research.md S5)

apps/docs/src/                              # NEW docs page (FR-013, S10): heartbeats setup guide —
                                              # page component + route + nav.ts entry + DocsIndex card,
                                              # with annotated screenshots of the registration flow

apps/core-api/test/integration/
└── heartbeats.integration-spec.ts          # NEW
```

**Structure Decision**: Single project (NestJS monorepo), a new small
`apps/core-api/src/heartbeats/` module plus one Prisma migration. No new deployable app, no new
npm dependency. The ping route is split into its own controller (different guard chain from the
session-authenticated CRUD routes) — mirrors how `POST /triggers` lives separately from
session-authenticated routes.

## Complexity Tracking

None.
