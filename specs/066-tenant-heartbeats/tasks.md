# Tasks: Heartbeat Registration + Ping Endpoint

**Input**: Design documents from `/specs/066-tenant-heartbeats/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/heartbeats.md, quickstart.md

**Tests**: Requested — plan.md's Testing section names a unit suite plus a Testcontainers
integration suite explicitly; tasks below include both.

**Organization**: Grouped by user story (US1 registration, US2 ping), per spec.md priorities
(both P1). Foundational tasks (schema/migration/module scaffold) block both.

## Format: `[ID] [P?] [Story] Description`

## Path Conventions

Single project (NestJS monorepo) — `apps/core-api/src/heartbeats/`,
`libs/persistence/prisma/`, `apps/docs/`.

---

## Phase 1: Setup

- [x] T001 Confirm migration number `0064_heartbeats` is still free: `/bin/ls libs/persistence/prisma/migrations | sort | tail -5` (research.md R1).

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The `heartbeats` table, RLS, and module scaffold every user story needs.

- [x] T002 Add `model Heartbeat` to `libs/persistence/prisma/schema.prisma` per data-model.md (`id`, `tenantId`, `name`, `expectedIntervalSeconds`, `graceSeconds`, `lastSeenAt` nullable, `createdAt`, `updatedAt`, `@@unique([tenantId, name])`).
- [x] T003 Write `libs/persistence/prisma/migrations/0064_heartbeats/migration.sql` — table + `UNIQUE(tenant_id, name)` + `CHECK(expected_interval_seconds > 0)` + `CHECK(grace_seconds >= 0)` + `FORCE ROW LEVEL SECURITY` + tenant-isolation policy + grants, copying `0062_maintenance_windows/migration.sql`'s exact RLS shape.
- [x] T004 [P] Add `HeartbeatCreateSchema`/`HeartbeatUpdateSchema`/`HeartbeatView` zod schemas + inferred types to a new `libs/contracts/src/heartbeats.ts`, mirroring `libs/contracts/src/maintenance-windows.ts`'s shape (name non-empty + bounded length; `expectedIntervalSeconds > 0`; `graceSeconds >= 0`); export from `libs/contracts/src/index.ts`.
- [x] T005 Run `pnpm nx run persistence:db:generate` to regenerate the Prisma client for the new model.
- [x] T006 Create `apps/core-api/src/heartbeats/heartbeats.module.ts` scaffold (empty providers/controllers arrays to start) and register it in `apps/core-api/src/app.module.ts`'s imports.

**Checkpoint**: Schema + module scaffold exist; both user stories can now proceed.

---

## Phase 3: User Story 1 - An administrator registers a heartbeat (Priority: P1) 🎯 MVP

**Goal**: Admin-gated CRUD for heartbeat registrations, member-gated reads, full tenant isolation.

**Independent Test**: Register a heartbeat via `POST`, see it in `GET` list with `lastSeenAt: null`; duplicate name rejected; non-admin/cross-tenant rejected — no ping involved.

### Tests for User Story 1

- [x] T007 [P] [US1] Unit tests for registration validation (interval/grace bounds, name bounds) in `apps/core-api/src/heartbeats/heartbeats.service.spec.ts`.
- [x] T008 [US1] Integration test in `apps/core-api/test/integration/heartbeats.integration-spec.ts`: register → list shows `lastSeenAt: null` (SC-001); duplicate name → rejected, no second row (FR-002); non-member (list/read) and non-admin/cross-tenant (write) → rejected (FR-004/FR-005, SC-005); RLS enforced via a raw cross-tenant query returning zero rows.

### Implementation for User Story 1

- [x] T009 [US1] Implement `HeartbeatsService` CRUD (`create`, `update`, `remove`, `list`, `findOne`) in `apps/core-api/src/heartbeats/heartbeats.service.ts` — `withTenant`-wrapped, `resolveTenantIdBySlug` for slug→id, audit record on create/update/delete (mirrors `maintenance-windows.service.ts`).
- [x] T010 [US1] Implement `HeartbeatsController` in `apps/core-api/src/heartbeats/heartbeats.controller.ts` — `@Controller('o/:slug/heartbeats')`, `@UseGuards(SessionAuthGuard, PoliciesGuard)`, per-method `@RequirePermission` (`member` for `GET`/`GET :name`, `admin` for `POST`/`PATCH`/`DELETE`), `ZodValidationPipe` on bodies (contracts/heartbeats.md).
- [x] T011 [US1] Wire `HeartbeatsService`/`HeartbeatsController` into `heartbeats.module.ts` (T006).
- [x] T012 [US1] Add FR-013 docs setup guide page under `apps/docs/` (page component + route + `nav.ts` entry + `DocsIndex` card) covering registration + the ping URL/auth-header shape — screenshots deferred to the deployed walkthrough (matches sibling epics' pattern of a placeholder note where a live screenshot isn't yet captured).

**Checkpoint**: User Story 1 fully functional and testable independently (no ping yet).

---

## Phase 4: User Story 2 - A scheduled job pings its heartbeat (Priority: P1)

**Goal**: A token-authenticated ping endpoint that idempotently records `lastSeenAt`, with a uniform no-oracle rejection and tenant-keyed rate limiting.

**Independent Test**: Register a heartbeat (US1), ping it with a valid token, see `lastSeenAt` update; bad token / wrong tenant / unknown name all produce the byte-identical rejection; a flood is rate-limited.

### Tests for User Story 2

- [x] T013 [P] [US2] Unit tests for `HeartbeatPingGuard`'s verification-order logic against a fake Prisma client in `apps/core-api/src/heartbeats/heartbeat-ping.guard.spec.ts` — assert the three failure modes (missing/malformed token, right-token-wrong-tenant, unknown name) return byte-identical responses, and that a rejection triggers a best-effort audit call (research.md S4).
- [x] T014 [P] [US2] Unit tests for `HeartbeatPingThrottleGuard.getTracker()` in `apps/core-api/src/heartbeats/heartbeat-ping-throttle.guard.spec.ts` — asserts the tracker key is derived from `request.params.slug` alone, with NO dependency on `request.triggerOrg` being set (research.md S5).
- [x] T015 [US2] Integration test (extends `heartbeats.integration-spec.ts`, T008): valid ping → `lastSeenAt` updates, visible on next list/read (SC-002); rapid repeated pings → still exactly one row (FR-010); bad token / right-token-wrong-tenant / unknown heartbeat name → three byte-identical rejection responses (SC-003); rate-limit isolation — tenant A's pings exceeding its throttle window are rejected while tenant B's concurrent pings still succeed (SC-004).

### Implementation for User Story 2

- [x] T016 [US2] Add `recordPing(tenantId, name)` to `HeartbeatsService` — single `UPDATE ... WHERE tenant_id = $1 AND name = $2 RETURNING id` (FR-010, no read-then-write).
- [x] T017 [US2] Implement `HeartbeatPingGuard` in `apps/core-api/src/heartbeats/heartbeat-ping.guard.ts` — extracts bearer token, SHA-256 hashes it, calls `resolveOrgByIngestTokenHash` (reused verbatim, research.md R2), checks resolved `slug` against `request.params.slug`, checks `:name` exists for that tenant; every rejection path calls a best-effort `AuditService.record()` (research.md S4); all rejections throw the SAME `UnauthorizedException` body/status (FR-008/FR-009).
- [x] T018 [US2] Implement `HeartbeatPingThrottleGuard` in `apps/core-api/src/heartbeats/heartbeat-ping-throttle.guard.ts` — `extends ThrottlerGuard`, own `throttlers: [{ name: 'heartbeat-ping', ... }]` passed to `super()` (never the global `THROTTLER_OPTIONS`), `getTracker()` returns `` `heartbeat-ping:${request.params?.slug ?? 'unknown'}` `` computed directly from the raw request (research.md S5/S6), using the shared Redis-backed `ThrottlerStorage`.
- [x] T019 [US2] Implement `HeartbeatPingController` in `apps/core-api/src/heartbeats/heartbeat-ping.controller.ts` — `POST o/:slug/heartbeats/:name/ping`, `@UseGuards(HeartbeatPingThrottleGuard, HeartbeatPingGuard)` in that declared order (throttle first — research.md S5), `@SkipThrottle({ default: true })` (research.md S6), calls `heartbeats.recordPing`, returns `204`.
- [x] T020 [US2] Wire `HeartbeatPingController`/`HeartbeatPingGuard`/`HeartbeatPingThrottleGuard` into `heartbeats.module.ts`.

**Checkpoint**: Both user stories independently functional — registration and ping recording complete. Sibling story #226 (`specs/067-heartbeat-sweep/`) builds on top of this (its own tasks add the `ingestHeartbeatSilence('recovery')` call at the end of `recordPing`).

---

## Phase 5: Polish & Cross-Cutting Concerns

- [x] T021 [P] Run `pnpm nx run core-api:test -- heartbeats` and confirm the full unit suite is green.
- [x] T022 Run `pnpm nx run core-api:test:integration -- heartbeats` against real Postgres and confirm all 8 quickstart.md scenarios pass.
- [x] T023 Walk through quickstart.md's "What done looks like" checklist item by item, including the S5/S6 throttle-ordering check and the S4 audit-record check, and check each box.

---

## Dependencies & Execution Order

- **Setup (Phase 1)** → **Foundational (Phase 2)**: blocks both user stories.
- **US1 (Phase 3)**: no dependency on US2 — independently testable with no ping ever sent.
- **US2 (Phase 4)**: depends on US1's `HeartbeatsService`/table existing (a heartbeat must be registered before it can be pinged) but adds its own controller/guards — no US1 code is modified by US2 except the shared service gaining a new method (T016).
- **Polish (Phase 5)**: after both stories.

## Parallel Example: User Story 1

```bash
Task: "Unit tests for registration validation in apps/core-api/src/heartbeats/heartbeats.service.spec.ts"
Task: "Add HeartbeatCreateSchema/HeartbeatUpdateSchema/HeartbeatView to libs/contracts/src/heartbeats.ts"
```

## Implementation Strategy

**MVP** = Phase 1 + 2 + 3 (US1 only — registration, no ping). **Full story** adds Phase 4 (US2 — ping). Sibling story #226 depends on both being complete on this branch before its own tasks run.
