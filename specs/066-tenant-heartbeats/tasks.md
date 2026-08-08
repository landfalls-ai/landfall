---

description: "Task list for feature 066: Heartbeat Registration + Ping Endpoint"
---

# Tasks: Heartbeat Registration + Ping Endpoint

**Input**: Design documents from `/specs/066-tenant-heartbeats/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/heartbeats.md, quickstart.md

**Tests**: Included — RLS isolation and the no-oracle byte-identical rejection property are named
acceptance criteria (FR-005, FR-008/FR-009, SC-003), not optional polish.

**Organization**: Tasks are grouped by user story (P1, P1 from spec.md — both P1, since neither
delivers value alone).

## No blocking dependency

Verified 2026-08-08: `libs/persistence/prisma/schema.prisma`, `apps/core-api/src/triggers/`
(`ingest-token.guard.ts`, `triggers.controller.ts`), and `apps/core-api/src/integrations/`
(`integrations.controller.ts`, the `PoliciesGuard`/`@RequirePermission` pattern) all already exist
and are unmodified by any other in-flight story. No `apps/core-api/src/heartbeats/` directory
exists yet. Migration `0029_opsgenie_alert_link` is the latest on `dev` as of this writing —
`0030_heartbeats` is the next free number, but confirm at task time in case another in-flight
migration has landed first.

## Format: `[ID] [P?] [Story] Description`

## Path Conventions

Single project (NestJS monorepo) — `libs/persistence/prisma/`, `apps/core-api/src/heartbeats/`
(new), `apps/core-api/src/triggers/` (pattern reference only), `apps/core-api/test/integration/`.

---

## Phase 1: Setup

- [ ] T001 Read `apps/core-api/src/triggers/ingest-token.guard.ts` and
      `apps/core-api/src/integrations/integrations.controller.ts` in full as the concrete
      pattern references for T006 (adapted ingest-token guard) and T004/T005 (admin-gated CRUD
      controller) — no code change, this is a grounding task before writing new code.
- [ ] T002 [P] Read `libs/persistence/prisma/migrations/0027_voice_recordings/migration.sql` in
      full as the concrete RLS-migration pattern reference for T003 — no code change.

**Checkpoint**: Ready to implement.

---

## Phase 2: Foundational

**Purpose**: The storage layer every user story's endpoints depend on.

- [ ] T003 Add `model Heartbeat` to `libs/persistence/prisma/schema.prisma` per data-model.md
      (`id`, `tenantId`, `name`, `expectedIntervalSeconds`, `graceSeconds`, `lastSeenAt`
      nullable, `createdAt`, `updatedAt`; `UNIQUE(tenantId, name)`); create migration
      `libs/persistence/prisma/migrations/0030_heartbeats/migration.sql` (confirm the number is
      still free at task time) with the table, the `CHECK` constraints
      (`expected_interval_seconds > 0`, `grace_seconds >= 0`), the FK to `organizations` with
      `ON DELETE CASCADE`, and RLS (`ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` +
      `tenant_isolation` policy) identical in shape to `voice_recordings` (migration `0027`).
- [ ] T004 Create `apps/core-api/src/heartbeats/heartbeats.module.ts` registering the (not yet
      created) controllers/services/guard — the module shell other tasks fill in.
- [ ] T005 [P] Unit tests for T003's constraints: applying the migration on top of current schema
      succeeds; the `CHECK` constraints reject a non-positive interval / negative grace at the DB
      level (defense-in-depth alongside the API-layer validation in T007).

**Checkpoint**: Storage layer exists and is tested; both user stories' endpoints can now be built
on top of it.

---

## Phase 3: User Story 1 - An administrator registers a heartbeat (Priority: P1)

**Goal**: Admin-gated CRUD for heartbeats, tenant-isolated, with input validation (spec.md US1,
FR-001–FR-005, FR-012).

**Independent Test**: As an admin, create/list/update/delete a heartbeat; verify tenant isolation
and admin-gating — fully testable without any ping ever being sent.

- [ ] T006 [US1] Create `apps/core-api/src/heartbeats/heartbeats.service.ts`: CRUD methods
      (`create`, `list`, `get`, `update`, `delete`) all wrapped in `withTenant(this.prisma,
      tenantId, ...)` per `contracts/heartbeats.md` — `create` rejects a duplicate
      `(tenant, name)` (FR-002) and an invalid interval/grace (FR-012) with a clear validation
      error before touching the database; `get`/`update`/`delete` on a nonexistent-for-this-tenant
      name return a not-found result (never leaking a cross-tenant row).
- [ ] T007 [US1] Create `apps/core-api/src/heartbeats/heartbeats.controller.ts`: routes
      `POST/GET/GET-by-name/PATCH/DELETE /o/:slug/heartbeats(/:name)` guarded by
      `SessionAuthGuard, PoliciesGuard` + `@RequirePermission('admin', {objectType:
      'organization', param: 'slug'})`, identical chain to
      `integrations.controller.ts` — wires request bodies/params into T006's service methods.
- [ ] T008 [P] [US1] Unit tests for T006's validation logic (duplicate name, non-positive
      interval, negative grace, name length bounds) against a fake Prisma client.
- [ ] T009 [US1] Integration test scenarios (new file, see T014) 1–3: register → appears in list
      with `lastSeenAt: null` (SC-001); duplicate name → rejected, no second row (FR-002);
      non-admin and cross-tenant admin → rejected identically to not-found on all five CRUD
      routes (FR-004/FR-005, SC-005).

**Checkpoint**: User Story 1 fully functional and independently testable — heartbeats can be
registered, listed, updated, and deleted, correctly tenant-isolated and admin-gated.

---

## Phase 4: User Story 2 - A scheduled job pings its heartbeat (Priority: P1)

**Goal**: A token-authenticated, no-oracle, idempotent ping endpoint (spec.md US2, FR-006–FR-011).

**Independent Test**: Register a heartbeat, send a ping with the correct ingest token, verify
`lastSeenAt` updates — fully testable without the silence-detection sweep (sibling story #226)
existing.

- [ ] T010 [US2] Create `apps/core-api/src/heartbeats/heartbeat-ping.guard.ts`: adapted
      ingest-token verification per research.md R2/R3 — given `:slug` from the route, hash the
      presented bearer token and compare against that specific organization's
      `triggerIngestTokenHash` (NOT a table-wide scan like `IngestTokenGuard`, since the tenant
      is already named in the path); on any failure (missing/malformed token, slug doesn't
      resolve, hash mismatch), throw the SAME exception/response shape used for "heartbeat name
      not found" (T011) — the two rejection paths must be indistinguishable (FR-008/FR-009).
- [ ] T011 [US2] Create `apps/core-api/src/heartbeats/heartbeat-ping.controller.ts`: route
      `POST /o/:slug/heartbeats/:name/ping`, guarded by T010's guard + a `ThrottlerGuard` keyed
      by the resolved tenant (not raw IP) applied before any database lookup where possible
      (FR-011/SC-004); on success, calls `heartbeats.service.ts`'s `recordPing(tenantId, name)`
      — a single `UPDATE ... WHERE tenant_id = $1 AND name = $2 RETURNING id` (no read-then-write
      race, FR-010) — if zero rows updated (unknown name for this tenant), throw the SAME
      rejection shape as T010's guard failures (FR-009); success response is minimal (no
      heartbeat metadata echoed back).
- [ ] T012 [P] [US2] Unit tests for T010/T011: the three failure modes (bad token, wrong-tenant
      token, unknown heartbeat name) produce asserteditable byte-identical response
      shapes/statuses against a fake Prisma client; a successful ping calls exactly one
      `UPDATE`.
- [ ] T013 [P] [US2] Integration test scenarios (new file, see T014) 4–8: valid ping updates
      `lastSeenAt`, visible on next list/read (SC-002); the three failure modes produce
      byte-identical HTTP responses, diffed directly (SC-003); rapid repeated pings for the same
      heartbeat still yield exactly one row with an advancing `lastSeenAt`, no accumulation
      (FR-010, Edge Cases); a raw cross-tenant query against the `heartbeats` table (bypassing
      the app layer, mirroring the adversarial RLS test pattern from migration 0012/0027) returns
      zero rows; the rate limiter is keyed per-tenant — tenant A's pings exceeding its throttle
      window are rejected while tenant B's pings, run concurrently in the same test, continue to
      succeed (SC-004's testable proxy: isolation, not a raw-throughput load test).
- [ ] T014 [US2] Create `apps/core-api/test/integration/heartbeats.integration-spec.ts` combining
      T009's and T013's scenarios into one Testcontainers suite against real Postgres (8
      scenarios total per quickstart.md §2).

**Checkpoint**: User Story 2 fully functional and independently testable — a valid ping updates
last-seen time idempotently; all three failure modes are indistinguishable.

---

## Phase 5: Polish & Cross-Cutting Concerns

- [ ] T015 [P] Run `pnpm nx run core-api:test -- heartbeats` and confirm all unit tests
      (T005/T008/T012) pass.
- [ ] T016 [P] Run `pnpm nx run core-api:test:integration -- heartbeats` and confirm
      `heartbeats.integration-spec.ts` (T014, all 7 scenarios) passes against real Postgres.
- [ ] T017 Confirm feature 040/054's existing byte-identical-rejection tests are unaffected by
      this change (this feature adds a new instance of the pattern in a new module, not a
      modification to the existing ones) — run their existing test suites and verify no diff was
      needed.

## Dependencies & Execution Order

- **Phase 1 (Setup)** → **Phase 2 (Foundational)**: T001/T002 inform T003/T004's design.
- **Phase 2 (Foundational)** blocks all of Phase 3–4 (the `Heartbeat` table must exist before any
  CRUD or ping code can be written against it).
- **Phase 3 (US1)** and **Phase 4 (US2)** are independently completable and testable once Phase 2
  lands — T006 (service CRUD) is a light prerequisite for T011's `recordPing` call, but the two
  phases' controllers/guards are otherwise unentangled and can be built in parallel.
- **Phase 5 (Polish)** runs last, after both user-story phases.

## Parallel Execution Examples

- Within Phase 2: T005 can run in parallel with T004 once T003 lands (different files).
- Across phases: T006/T007 (US1 CRUD) and T010 (US2 ping guard) can be built in parallel once
  Phase 2 lands — they touch different files and only converge at T011's call into T006's
  `recordPing` method.
- Within Phase 4: T012 and T013 can run in parallel once T010/T011 land.

## Implementation Strategy

**MVP first**: Phases 3 and 4 together are the MVP — a heartbeat with no way to register it, or a
registration path with no way to ping it, is inert on its own. Both P1 phases should land
together before this story is considered done; there is no meaningful smaller increment within
this story (the smaller increment IS this story, relative to the full epic — the silence sweep is
sibling story #226).
