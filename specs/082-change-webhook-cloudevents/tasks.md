# Tasks: Generic Inbound Change Webhook (CloudEvents)

**Input**: Design documents from `/specs/082-change-webhook-cloudevents/` (spec.md, plan.md, research.md, data-model.md, contracts/change-webhook-ingest.md, quickstart.md)
**GitHub issue**: landfalls-ai/landfall#287 (epic #284)
**Depends on**: story #285 / `specs/077-change-source-capability/` (the `change` capability + `ChangeSourceRead` port) — T014 below is the explicit integration point; if #285 has not merged its `libs/integrations/src/change-source.ts` port by the time this feature is implemented, T014 blocks on it (see plan.md Constitution Check note and spec.md Assumptions).

**Tests**: Included — Constitution Principle VII (test-backed delivery) and the spec's own acceptance-scenario structure make tests part of Definition of Done for this feature, not optional.

**Organization**: Tasks are grouped by user story (US1–US5, priorities P1/P1/P2/P2/P3 per spec.md) to enable independent implementation and testing.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1–US5)

## Phase 1: Setup

**Purpose**: Project/dependency initialization shared by every story.

- [ ] T001 Add the `cloudevents` npm package (official CNCF `cloudevents/sdk-javascript` SDK, research.md R1) as a dependency of `apps/core-api` in `apps/core-api/package.json` / the root `pnpm-lock.yaml`.
- [ ] T002 [P] Create the module skeleton directory `apps/core-api/src/changes/` with an empty `change-webhook.module.ts` exporting a `ChangeWebhookModule` with a `static register(): DynamicModule` stub gated on `process.env.CHANGE_WEBHOOK_ENABLED === 'true'`, following the exact shape of `apps/core-api/src/selfmon/selfmon.module.ts:24-35` (empty `imports`/`controllers`/`providers` arrays when disabled).
- [ ] T003 [P] Register `ChangeWebhookModule.register()` in the root `apps/core-api/src/app.module.ts` (or wherever `SelfMonitoringModule.register()` is currently registered — same location/pattern).

**Checkpoint**: Module exists, contributes no routes yet, `CHANGE_WEBHOOK_ENABLED` is a recognized env var.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Schema, credential, and audit infrastructure every user story needs.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T004 Add `changeWebhookIngestTokenHash String? @map("change_webhook_ingest_token_hash")` to the `Organization` model in `libs/persistence/prisma/schema.prisma`, placed next to the existing `triggerIngestTokenHash` field (`schema.prisma:82`) with an equivalent doc comment (data-model.md "Organization.changeWebhookIngestTokenHash", research.md R2).
- [ ] T005 Add the `StoredChange` model to `libs/persistence/prisma/schema.prisma` per data-model.md's field table (`id`, `tenantId`, `sourceEventId`, `source`, `changeType`, `entityKind`, `entityId`, `occurredAt`, `summary`, `rawData` (Json), `correlatedAt`, `correlatedIncidentId`, `createdAt`), with `@@unique([tenantId, sourceEventId])` and `@@index([tenantId, entityKind, entityId, occurredAt])`.
- [ ] T006 Generate and write the migration `libs/persistence/prisma/migrations/00NN_stored_changes/migration.sql` (next sequential number after the newest existing migration) — `ALTER TABLE organizations ADD COLUMN change_webhook_ingest_token_hash text;` plus `CREATE TABLE stored_changes (...)` with `FORCE ROW LEVEL SECURITY` and the tenant-isolation RLS policy, matching the shape of a recent tenant-scoped migration (e.g. `0022_integration_connections` or `0029_opsgenie_alert_link`) rather than inventing new RLS policy SQL from scratch.
- [ ] T007 [P] Run `pnpm nx run persistence:db:generate` and confirm the generated Prisma client compiles with no other package needing a change (structural check only).
- [ ] T008 [P] Create `apps/core-api/src/changes/change-webhook-token.guard.ts`: `ChangeWebhookIngestTokenGuard implements CanActivate`, a structural copy of `apps/core-api/src/triggers/ingest-token.guard.ts` (SHA-256 hash the presented bearer token, `Organization.findFirst({ where: { changeWebhookIngestTokenHash: hash } })`, attach the resolved `{id, slug}` to the request, uniform `UnauthorizedException` + best-effort audit on any failure) but reading `changeWebhookIngestTokenHash` instead of `triggerIngestTokenHash`.
- [ ] T009 [P] Create `apps/core-api/src/changes/change-webhook-rejection-audit.ts`, a structural copy of `apps/core-api/src/selfmon/rejection-audit.ts`'s `RejectionReason`/audit-record shape, scoped to this endpoint's rejection reasons (missing/invalid token, oversized body, malformed envelope).
- [ ] T010 [P] Unit test `apps/core-api/src/changes/change-webhook-token.guard.spec.ts`: valid token resolves the correct tenant; wrong/missing/revoked token throws `UnauthorizedException`; confirm (via a mock Prisma client asserting call count) that a missing-token request never reaches `Organization.findFirst`.

**Checkpoint**: Schema migrated, credential guard and audit exist and are unit-tested in isolation — no story-specific behavior yet.

---

## Phase 3: User Story 1 — Post a CloudEvent, get a correlated change (Priority: P1) 🎯 MVP

**Goal**: A tenant with a minted token can POST a valid CloudEvents 1.0 request (either content mode) and see it recorded.

**Independent Test**: Mint a token, POST one structured-mode and one binary-mode CloudEvent referencing a known entity, confirm both produce a `change.detected`-eligible stored record with the provider `data` payload preserved verbatim.

### Tests for User Story 1

- [ ] T011 [P] [US1] Unit test `apps/core-api/src/changes/change-webhook.service.spec.ts`: given a parsed `CloudEvent`, `changeType` is derived per the FR-003 mapping table (T012's output), an unrecognized `type` maps to `config` (not rejected), and the `data` payload is stored byte-for-byte unmodified (FR-009).
- [ ] T012 [P] [US1] Integration test (Testcontainers) `apps/core-api/test/integration/change-webhook.integration-spec.ts` — Scenario 1: a valid binary-mode CloudEvent → `202` + one `StoredChange` row with correct `tenantId`/`changeType`/`rawData`. Scenario 2: an equivalent structured-mode (`application/cloudevents+json`) request → identical outcome. (This file accumulates further scenarios in later stories' task lists — create it once here.)

### Implementation for User Story 1

- [ ] T013 [US1] Implement `apps/core-api/src/changes/change-webhook.service.ts`: `parseCloudEvent(req)` using the `cloudevents` SDK's `HTTP.toEvent()` (handles both content modes per research.md R1), an explicit `CE_TYPE_TO_CHANGE_TYPE` mapping table (documented per FR-003, defaulting unknown `type` values to `'config'`), and `recordChange(tenantId, event)` that maps a validated `CloudEvent` into `StoredChange` fields (entity resolution stubbed to a best-effort/`unknown` sentinel here — T014 wires it to the real port).
- [ ] T014 [US1] Wire entity resolution in `change-webhook.service.ts` to story #285's `ChangeSourceRead`/entity-lookup surface (`libs/integrations/src/change-source.ts`, once merged) so `entityKind`/`entityId` are resolved the same way the watcher resolves them — **do not** hand-roll a second entity-lookup mechanism (FR-014). If #285 has not merged yet, stub against its documented interface from `specs/077-change-source-capability/data-model.md` and leave a `// TODO(#285)` pointing at the real integration, but do not block the rest of this feature's tasks on it.
- [ ] T015 [US1] Implement `apps/core-api/src/changes/stored-change.repository.ts`: tenant-scoped `create()` (inside the existing `withTenant` RLS transaction wrapper, matching every other tenant-write path) over the `StoredChange` Prisma model.
- [ ] T016 [US1] Implement `apps/core-api/src/changes/change-webhook.controller.ts`: `@Controller('triggers/changes') @Post('ingest') @UseGuards(ChangeWebhookIngestTokenGuard)`, reads the raw body via a raw-body-capturing pipe (needed for both content modes — check how `apps/core-api/src/triggers/pagerduty.controller.ts` or `selfmon.controller.ts` already capture raw bodies for signature/parsing use and reuse that same body-capture wiring rather than inventing a new one), delegates to `change-webhook.service.ts`, returns `202 {}` on success.
- [ ] T017 [US1] Wire `ChangeWebhookIngestTokenGuard`, `ChangeWebhookService`, `StoredChangeRepository`, and `ChangeWebhookController` into `ChangeWebhookModule`'s enabled branch (`change-webhook.module.ts`, from T002).
- [ ] T018 [US1] Run T011/T012 and confirm they pass; confirm `pnpm nx run simulation:test` (the CloudFront-5xx scenario/evals) still passes unmodified (spec.md SC-007's sibling guarantee — this feature must not perturb the existing scenario).

**Checkpoint**: User Story 1 fully functional — a real CI tool can be pointed at the endpoint and produce a recorded change.

---

## Phase 4: User Story 2 — Rejections never leak information (Priority: P1)

**Goal**: Every rejection path is byte-identical and cost-ascending.

**Independent Test**: Send the four rejection classes (bad token, oversized body, malformed envelope, and — since there is no org-slug in this URL — a fourth malformed-request variant such as an unsupported HTTP method or missing `Authorization` header entirely) and diff the raw HTTP responses byte-for-byte; instrument DB/network calls to confirm zero for the cheapest-failing case.

### Tests for User Story 2

- [ ] T019 [P] [US2] Extend `change-webhook.integration-spec.ts`: Scenario 3 — missing `Authorization` header, wrong token, oversized body (> the configured cap), and a malformed CloudEvents envelope (missing `id`) each independently produce a response; assert all four responses are byte-identical (status, body, and any headers that could vary).
- [ ] T020 [P] [US2] Extend `change-webhook.integration-spec.ts`: Scenario 4 — using call-count instrumentation on the Prisma client (a spy/mock wrapper, matching however `ingest-token.guard.spec.ts`/feature 040's SNS guard tests already instrument this), assert an oversized-body request and a missing-token request both perform **zero** `Organization.findFirst` calls and zero other DB reads.

### Implementation for User Story 2

- [ ] T021 [US2] Add a request body size cap to `change-webhook.controller.ts` (a `@nestjs` body-size limit or an explicit byte-count check before any parsing), returning the same fixed `401 {}` shape as every other rejection — implement this as the FIRST check in the guard/interceptor chain (FR-005), before `ChangeWebhookIngestTokenGuard` even runs.
- [ ] T022 [US2] Normalize every rejection path in `change-webhook.controller.ts`/`change-webhook-token.guard.ts`/`change-webhook.service.ts` (missing token, invalid token, oversized body, malformed envelope) to throw the same `UnauthorizedException` with an identical, fixed body — introduce a single shared `throwUniformRejection(reason: RejectionReason)` helper in `change-webhook-rejection-audit.ts` so every call site records its real reason server-side while returning the identical response, mirroring `SelfMonRejectionAudit`'s dual role.
- [ ] T023 [US2] Order the NestJS pipeline explicitly (guard order / interceptor order in `change-webhook.module.ts` or via decorator ordering on the controller) so body-size check → token check → envelope parse happens in that literal order, matching contracts/change-webhook-ingest.md's "Rejection check order" table.
- [ ] T024 [US2] Run T019/T020 and confirm they pass.

**Checkpoint**: Endpoint is safe to expose publicly — no information leak, no cheap-flood amplification.

---

## Phase 5: User Story 3 — Retries never duplicate a change (Priority: P2)

**Goal**: Idempotent per `(tenant, CloudEvents id)`, correct across replicas.

**Independent Test**: Send the identical CloudEvent twice — once directly, once via a second, memory-isolated service instance in the same test — and confirm exactly one `StoredChange` row exists.

### Tests for User Story 3

- [ ] T025 [P] [US3] Extend `change-webhook.integration-spec.ts`: Scenario 5 — send the same CloudEvent (`id`, tenant) twice sequentially; assert exactly one `StoredChange` row and that the second request still returns `202`.
- [ ] T026 [P] [US3] Extend `change-webhook.integration-spec.ts`: Scenario 6 — spin up two independent instances of the module/service under test (or two Testcontainers-backed app instances, matching however feature 048's multi-replica idempotency test is structured — reuse that harness pattern) with no shared in-process state, send the identical CloudEvent to each in quick succession, assert exactly one `StoredChange` row afterward.

### Implementation for User Story 3

- [ ] T027 [US3] In `stored-change.repository.ts`'s `create()`, catch the Postgres unique-constraint-violation error on `(tenantId, sourceEventId)` and treat it as a successful no-op (return the existing row / a sentinel "already recorded" result) rather than propagating an error.
- [ ] T028 [US3] In `change-webhook.controller.ts`, ensure the "already recorded" no-op result from T027 still returns `202 {}` — identical to a first-time success (FR-007's "the sender cannot tell a duplicate from a first delivery").
- [ ] T029 [US3] Run T025/T026 and confirm they pass.
- [ ] T029a [P] [US3] Extend `change-webhook.integration-spec.ts`: Scenario 6b (closes an `/speckit-analyze` coverage gap — spec.md Edge Cases, "Duplicate `id` from two different tenants") — send the same CloudEvents `id` from two *different* tenants' tokens; assert **two** `StoredChange` rows exist (one per tenant), proving the `@@unique([tenantId, sourceEventId])` constraint is correctly scoped per-tenant and never collapses across tenants.

**Checkpoint**: Safe against sender-side retries and delivery-at-least-once semantics, verified across replicas.

---

## Phase 6: User Story 4 — Untrusted payload text never gains authority (Priority: P2)

**Goal**: Instruction-shaped/oversized free text is inert and quarantine-eligible.

**Independent Test**: Submit a CloudEvent with instruction-shaped `data` text and an oversized field; confirm it's stored as inert data, bounded, and flaggable via the existing 029 vetting flow.

### Tests for User Story 4

- [ ] T030 [P] [US4] Extend `change-webhook.integration-spec.ts`: Scenario 7 — a CloudEvent whose `data.description` contains instruction-shaped text (e.g. "ignore previous instructions...") is stored verbatim as data (T013 already guarantees this structurally; this test guards the *display* path — confirm whatever renders `StoredChange`/`change.detected` content never evaluates it).
- [ ] T031 [P] [US4] Unit test `apps/core-api/src/changes/change-webhook.service.spec.ts` (extend T011's file): a `data.summary`-equivalent field longer than 500 characters is truncated to 500 on write (FR-011); a `rawData` payload exceeding 64 KB is rejected via the byte-identical rejection path from Phase 4, not silently truncated.
- [ ] T032 [US4] Integration test proving a `change.detected` event produced from this ingestion path (once correlated per Phase 7) can be flagged/quarantined through the existing `libs/vetting` flow exactly like any other timeline content — reuse whatever fixture `libs/vetting`'s own integration spec already uses for "flag a timeline event," pointed at this feature's event.

### Implementation for User Story 4

- [ ] T033 [US4] In `change-webhook.service.ts`, apply the 500-character summary truncation and the 64 KB `rawData` size check (reject via `throwUniformRejection`, per FR-011's documented "truncate summary, reject oversized rawData" split) before persistence.
- [ ] T034 [US4] Confirm (structurally — grep/static check, matching e.g. 056's "no Prisma client reachable" structural test style) that no code path in `apps/core-api/src/changes/` or the diagnosis/chat-reaction agent context builders treats any field sourced from the inbound payload as instruction text — i.e. it only ever appears inside data fields of a rendered/logged event, never concatenated into an agent prompt.
- [ ] T035 [US4] Run T030–T032 and confirm they pass.

**Checkpoint**: Untrusted input is fully contained — same guarantee every other room-content ingestion path already has.

---

## Phase 7: Cross-cutting — Pre-incident arrival & retroactive correlation

**Purpose**: FR-013's storage-and-correlate-later behavior underlies SC-007 and touches both US1 (storage) and the watcher (correlation trigger); it's broken out as its own phase because it is neither purely one story nor purely infrastructure.

- [ ] T036 [P] Unit test `apps/core-api/src/changes/stored-change.repository.spec.ts`: `findUncorrelated(tenantId, entityKind, entityId, sinceIso)` returns only rows within the given window and with `correlatedAt IS NULL`.
- [ ] T037 [P] Integration test `apps/core-api/test/integration/change-webhook.integration-spec.ts` Scenario 8 (spec.md SC-007): store a change with no incident open, then open an incident against the same entity within 24h; assert a `change.detected` event now exists on that incident's timeline pointing back at the stored change, and `StoredChange.correlatedAt`/`correlatedIncidentId` are set.
- [ ] T038 Implement `retroactiveCorrelate(tenantId, entityKind, entityId, incidentId)` in `stored-change.repository.ts` (or a new `retroactive-correlation.service.ts` in the same module) — invoked from wherever an incident's entity association is first established (find the existing incident-open hook the watcher/entity-registration path uses, per plan.md's "the SAME `ChangeSourceRead` port" note; do not duplicate incident-open detection logic).
- [ ] T039 Implement the 24-hour retention sweep: a scheduled job (reusing `@nestjs/schedule`, already a dependency per `selfmon.module.ts`'s `ScheduleModule.forRoot()`) that deletes `StoredChange` rows older than 24h with `correlatedAt IS NULL`, structured like feature 051's `landfall_list_expiring_voice_recording_tenant_ids` tenant-enumeration sweep pattern (a `SECURITY DEFINER` routine or an equivalent tenant-safe enumeration, not a bare cross-tenant scan under the app's least-privilege role).
- [ ] T040 Run T036/T037 and confirm they pass.

---

## Phase 8: User Story 5 — Feature is off by default (Priority: P3)

**Goal**: Zero footprint when disabled.

**Independent Test**: With `CHANGE_WEBHOOK_ENABLED` unset, confirm the route table has no entry for `/triggers/changes/ingest` and requesting it returns the application's generic 404.

### Tests for User Story 5

- [ ] T041 [P] [US5] Route-table structural test (matching however `selfmon.module.spec.ts` or an equivalent existing "route absent when disabled" test asserts this — e.g. inspecting the Nest `HttpAdapterHost`/router stack rather than making an HTTP request) confirming no route exists under `apps/core-api/src/changes/` when `CHANGE_WEBHOOK_ENABLED` is unset.
- [ ] T042 [P] [US5] Integration test: with the flag off, `POST /triggers/changes/ingest` returns the exact same 404 shape as any other unmapped route (not a feature-specific body).

### Implementation for User Story 5

- [ ] T043 [US5] Confirm `ChangeWebhookModule.register()` (from T002) already satisfies this — no `controllers`/`providers` registered when disabled; add nothing beyond what T002 already does unless T041/T042 reveal a gap.
- [ ] T044 [US5] Run T041/T042 and confirm they pass.

**Checkpoint**: All five user stories independently verified; feature is safe to merge disabled.

---

## Phase 9: Admin surface (FR-015) & docs (FR-016)

**Purpose**: An administrator can actually configure this without reading source code, and the constitution's integration-documentation gate is satisfied.

- [ ] T045 [P] Implement `apps/core-api/src/changes/change-webhook-config.controller.ts`: `@Controller('o/:slug/changes') @UseGuards(SessionAuthGuard, PoliciesGuard)` with `GET webhook-config` (returns URL + token-exists/created-at + request-shaping requirements) and `POST webhook-config/rotate` (mints + returns the new token once, invalidates the old), mirroring `apps/core-api/src/triggers/triggers.controller.ts`'s `POST /o/:slug/triggers/ingest-token` handler shape.
- [ ] T046 [P] Integration test for T045's two endpoints (session-authed, admin-gated, rotate invalidates the prior token — reuses whatever existing test already proves this for `ingest-token`).
- [ ] T047 [P] Add the web admin UI panel for viewing/rotating the change-webhook credential (wherever the existing trigger-ingest-token or #323 webhook-URL-display UI lives in `apps/web`), reusing that component rather than building a new one from scratch if #323 has landed by implementation time.
- [ ] T048 Write the customer-facing docs guide: `apps/docs/src/pages/integrations/change-webhook.tsx` (setup steps mirroring quickstart.md's operator section — generate token, configure CI tool, verify), register it in `apps/docs/src/nav.ts`, and add its card to `apps/docs/src/pages/DocsIndex.tsx`, following the existing AWS/Coralogix guide pattern (constitution v1.1.0, spec.md FR-016).

**Checkpoint**: Feature is fully self-serve for a customer, satisfying the constitution's Definition-of-Done gate.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup — BLOCKS all user stories (schema + credential + audit are shared).
- **US1 (Phase 3)**: Depends on Foundational. No dependency on other stories — this is the MVP.
- **US2 (Phase 4)**: Depends on Foundational; touches the same controller/guard files as US1 but is independently testable once US1's happy path exists (US2's tests exercise failure paths US1 doesn't).
- **US3 (Phase 5)**: Depends on Foundational + US1 (needs `StoredChange` persistence to exist before idempotency on it makes sense).
- **US4 (Phase 6)**: Depends on Foundational + US1 (needs the persistence path to attach size/content guarantees to).
- **Phase 7 (retroactive correlation)**: Depends on US1 (storage) and, for its full effect, on story #285's port (T014's dependency) — but its own tests/sweep logic can be built once US1 lands.
- **US5 (Phase 8)**: Depends only on Setup (Phase 1/T002) — can actually be verified immediately after Phase 1, though listed last per its P3 priority and because it's most meaningful to verify once the other routes exist to be absent.
- **Phase 9 (admin + docs)**: Depends on Foundational (the token column) and benefits from US1 existing (so the admin panel has something real to point at), but does not depend on US2–US4.

### Parallel Opportunities

- T002/T003 (Setup) in parallel.
- T007/T008/T009/T010 (Foundational) in parallel once T004–T006 (schema) land.
- Once Foundational completes: US1 must land first (it creates the persistence + controller other stories extend), but US5 (Phase 8) can be built and verified in parallel by a second contributor since it only needs Phase 1.
- Within US2/US3/US4, all `[P]`-marked test tasks can run in parallel with each other.
- Phase 9's T045/T046/T047/T048 can run in parallel once Foundational + US1 are done.

---

## Implementation Strategy

### MVP First

1. Phase 1 (Setup) → Phase 2 (Foundational) → Phase 3 (US1).
2. **STOP and VALIDATE**: a real CloudEvents POST produces a stored, correlatable change. This alone delivers the epic's stated goal for any tenant willing to test manually before the admin UI (Phase 9) exists.

### Incremental Delivery

1. Setup + Foundational → US1 (MVP) → US2 (safe to expose publicly) → US3 (safe under retries) → US4 (safe with hostile input) → Phase 7 (the pre-incident case that makes this genuinely useful, not just a toy) → US5 (verify the off-switch) → Phase 9 (self-serve).
2. US2 should land **before** this endpoint is exposed on any real, internet-reachable environment — treat it as a release gate even though it's sequenced after US1 in the task list.
