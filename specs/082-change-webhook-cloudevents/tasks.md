# Tasks: Generic Inbound Change Webhook (CloudEvents)

**Input**: Design documents from `/specs/082-change-webhook-cloudevents/` (spec.md, plan.md, research.md, data-model.md, contracts/change-webhook-ingest.md, quickstart.md)
**GitHub issue**: landfalls-ai/landfall#287 (epic #284)
**Depends on**: story #285 / `specs/077-change-source-capability/` (the `change` capability + `ChangeSourceRead` port) — T008 below is the explicit integration point; if #285 has not merged its `libs/integrations/src/change-source.ts` port by the time this feature is implemented, T008 blocks on it (see plan.md Constitution Check note and spec.md Assumptions), but nothing else in this list does.

**Tests**: Included — Constitution Principle VII (test-backed delivery) and the spec's own acceptance-scenario structure make tests part of Definition of Done for this feature, not optional.

**Organization**: Tasks are grouped by user story (US1–US5, priorities P1/P1/P2/P2/P3 per spec.md) to enable independent implementation and testing.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1–US5)

## Phase 1: Setup

- [ ] T001 [P] Add the `cloudevents` npm package (official CNCF `cloudevents/sdk-javascript` SDK, research.md R1) as a dependency of `apps/core-api`; create the module skeleton `apps/core-api/src/changes/change-webhook.module.ts` exporting `ChangeWebhookModule.register(): DynamicModule` gated on `process.env.CHANGE_WEBHOOK_ENABLED === 'true'` (empty `imports`/`controllers`/`providers` when disabled, following `apps/core-api/src/selfmon/selfmon.module.ts:24-35` exactly); register `ChangeWebhookModule.register()` in `apps/core-api/src/app.module.ts` alongside the existing `SelfMonitoringModule.register()` call.

**Checkpoint**: Module exists, contributes no routes yet, `CHANGE_WEBHOOK_ENABLED` is a recognized env var.

---

## Phase 2: Foundational (Blocking Prerequisites)

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T002 Add `changeWebhookIngestTokenHash String? @map("change_webhook_ingest_token_hash")` to the `Organization` model (next to `triggerIngestTokenHash`, `schema.prisma:82`) and the new `StoredChange` model (fields per data-model.md: `id`, `tenantId`, `sourceEventId`, `source`, `changeType`, `entityKind`, `entityId`, `occurredAt`, `summary`, `rawData` Json, `correlatedAt`, `correlatedIncidentId`, `createdAt`; `@@unique([tenantId, sourceEventId])`; `@@index([tenantId, entityKind, entityId, occurredAt])`) to `libs/persistence/prisma/schema.prisma`; write the migration `libs/persistence/prisma/migrations/00NN_stored_changes/migration.sql` (`ALTER TABLE organizations ADD COLUMN ...` + `CREATE TABLE stored_changes (...)` with `FORCE ROW LEVEL SECURITY` and a tenant-isolation RLS policy matching a recent tenant-scoped migration, e.g. `0022_integration_connections`); run `pnpm nx run persistence:db:generate` and confirm the client compiles.
- [ ] T003 [P] Create `apps/core-api/src/changes/change-webhook-token.guard.ts` (`ChangeWebhookIngestTokenGuard`, a structural copy of `apps/core-api/src/triggers/ingest-token.guard.ts` reading `changeWebhookIngestTokenHash` instead of `triggerIngestTokenHash`) and `apps/core-api/src/changes/change-webhook-rejection-audit.ts` (a structural copy of `apps/core-api/src/selfmon/rejection-audit.ts`'s `RejectionReason`/audit-record shape, scoped to this endpoint's rejection reasons); unit test `change-webhook-token.guard.spec.ts` proving a valid token resolves the correct tenant, a wrong/missing token throws `UnauthorizedException`, and a missing-token request never reaches `Organization.findFirst` (assert via mock call count).

**Checkpoint**: Schema migrated, credential guard and audit exist and are unit-tested in isolation — no story-specific behavior yet.

---

## Phase 3: User Story 1 — Post a CloudEvent, get a correlated change (Priority: P1) 🎯 MVP

**Goal**: A tenant with a minted token can POST a valid CloudEvents 1.0 request (either content mode) and see it recorded.

**Independent Test**: Mint a token, POST one structured-mode and one binary-mode CloudEvent referencing a known entity, confirm both produce a stored, correlatable record with the provider `data` payload preserved verbatim.

- [ ] T004 [P] [US1] Create the Testcontainers integration spec `apps/core-api/test/integration/change-webhook.integration-spec.ts` (this file accumulates further scenarios in later stories) with Scenario 1 (valid binary-mode CloudEvent → `202` + one `StoredChange` row with correct `tenantId`/`changeType`/`rawData`) and Scenario 2 (equivalent structured-mode `application/cloudevents+json` request → identical outcome); unit test `change-webhook.service.spec.ts` proving `changeType` derivation per the FR-003 mapping (unrecognized `type` → `config`, not rejected) and byte-exact `data` passthrough (FR-009).
- [ ] T005 [US1] Implement `apps/core-api/src/changes/change-webhook.service.ts`: `parseCloudEvent(req)` using the `cloudevents` SDK's `HTTP.toEvent()` (handles both content modes, research.md R1), the `CE_TYPE_TO_CHANGE_TYPE` mapping table (FR-003), and `recordChange(tenantId, event)` mapping a validated `CloudEvent` into `StoredChange` fields (entity resolution stubbed here — see T008); implement `apps/core-api/src/changes/stored-change.repository.ts` with a tenant-scoped `create()` inside the existing `withTenant` RLS transaction wrapper.
- [ ] T006 [US1] Implement `apps/core-api/src/changes/change-webhook.controller.ts` (`@Controller('triggers/changes') @Post('ingest') @UseGuards(ChangeWebhookIngestTokenGuard)`, raw-body capture reused from however `pagerduty.controller.ts`/`selfmon.controller.ts` already do it, delegates to the service, returns `202 {}`); wire guard/service/repository/controller into `ChangeWebhookModule`'s enabled branch (T001).
- [ ] T007 [US1] Wire entity resolution in `change-webhook.service.ts` to story #285's `ChangeSourceRead`/entity-lookup surface (`libs/integrations/src/change-source.ts`, once merged) — do not hand-roll a second entity-lookup mechanism (FR-014); if #285 hasn't merged yet, stub against its documented interface (`specs/077-change-source-capability/data-model.md`) with a `// TODO(#285)` marker, without blocking the rest of this feature. Run T004's tests and confirm they pass; confirm `pnpm nx run simulation:test` (the CloudFront-5xx scenario/evals) still passes unmodified (SC-007's sibling guarantee).

**Checkpoint**: User Story 1 fully functional — a real CI tool can be pointed at the endpoint and produce a recorded change.

---

## Phase 4: User Story 2 — Rejections never leak information (Priority: P1)

**Goal**: Every rejection path is byte-identical and cost-ascending.

**Independent Test**: Send the four rejection classes (missing/wrong token, oversized body, malformed envelope) and diff the raw HTTP responses byte-for-byte; instrument DB/network calls to confirm zero for the cheapest-failing case.

- [ ] T008 [P] [US2] Extend `change-webhook.integration-spec.ts`: Scenario 3 — missing `Authorization` header, wrong token, oversized body (> the configured cap), and a malformed CloudEvents envelope (missing `id`) each independently produce a response; assert all four are byte-identical (status, body, headers). Scenario 4 — using call-count instrumentation on the Prisma client, assert an oversized-body request and a missing-token request both perform **zero** `Organization.findFirst` calls and zero other DB reads.
- [ ] T009 [US2] Add a request body size cap to `change-webhook.controller.ts` as the FIRST check in the pipeline (before `ChangeWebhookIngestTokenGuard` runs, FR-005); introduce a shared `throwUniformRejection(reason)` helper in `change-webhook-rejection-audit.ts` so every rejection site (missing token, invalid token, oversized body, malformed envelope) throws the same fixed-body `UnauthorizedException` while recording its real reason server-side only; order guards/checks explicitly as body-size → token → envelope-parse (matching contracts/change-webhook-ingest.md's rejection-order table). Run T008's tests and confirm they pass.

**Checkpoint**: Endpoint is safe to expose publicly — no information leak, no cheap-flood amplification. Treat this as a release gate even though it's sequenced after US1.

---

## Phase 5: User Story 3 — Retries never duplicate a change (Priority: P2)

**Goal**: Idempotent per `(tenant, CloudEvents id)`, correct across replicas and never collapsed across tenants.

**Independent Test**: Send the identical CloudEvent twice — once directly, once via a second, memory-isolated service instance — and confirm exactly one `StoredChange` row exists; sending the same `id` from two different tenants must produce two rows.

- [ ] T010 [P] [US3] Extend `change-webhook.integration-spec.ts`: Scenario 5 — same CloudEvent (`id`, tenant) sent twice sequentially → exactly one `StoredChange` row, second request still `202`. Scenario 6 — two independent, memory-isolated service instances (reusing however feature 048's multi-replica idempotency test harness is structured) receive the identical CloudEvent in quick succession → exactly one row. Scenario 6b — the same CloudEvents `id` sent under two *different* tenants' tokens → **two** rows (proves the unique constraint is tenant-scoped, not global; closes a gap found during self-review of spec.md's Edge Cases).
- [ ] T011 [US3] In `stored-change.repository.ts`'s `create()`, catch the Postgres unique-constraint violation on `(tenantId, sourceEventId)` and treat it as a successful no-op rather than propagating an error; ensure `change-webhook.controller.ts` still returns `202 {}` for that no-op (FR-007 — a duplicate must be indistinguishable from a first-time success to the sender). Run T010's tests and confirm they pass.

**Checkpoint**: Safe against sender-side retries and delivery-at-least-once semantics, verified across replicas and across tenants.

---

## Phase 6: User Story 4 — Untrusted payload text never gains authority (Priority: P2)

**Goal**: Instruction-shaped/oversized free text is inert and quarantine-eligible.

**Independent Test**: Submit a CloudEvent with instruction-shaped `data` text and an oversized field; confirm it's stored as inert data, bounded, and flaggable via the existing 029 vetting flow.

- [ ] T012 [P] [US4] Extend `change-webhook.integration-spec.ts`: Scenario 7 — a CloudEvent whose `data` contains instruction-shaped text (e.g. "ignore previous instructions...") is stored verbatim and never evaluated by any rendering/agent-context path. Unit test (extend `change-webhook.service.spec.ts`): a summary-equivalent field over 500 characters is truncated on write (FR-011); a `rawData` payload over 64 KB is rejected via the Phase 4 byte-identical rejection path, not silently truncated. Integration test proving a `change.detected` event produced via this path (once correlated, Phase 7) can be flagged/quarantined through the existing `libs/vetting` flow exactly like any other timeline content (reuse `libs/vetting`'s own "flag a timeline event" fixture).
- [ ] T013 [US4] In `change-webhook.service.ts`, apply the 500-character summary truncation and 64 KB `rawData` size check (reject via `throwUniformRejection`) before persistence; confirm structurally (grep/static check, matching 056's "no Prisma client reachable" test style) that no field sourced from the inbound payload is ever concatenated into an agent prompt anywhere in `apps/core-api/src/changes/` or the diagnosis/chat-reaction context builders. Run T012's tests and confirm they pass.

**Checkpoint**: Untrusted input is fully contained — same guarantee every other room-content ingestion path already has.

---

## Phase 7: Cross-cutting — Pre-incident arrival & retroactive correlation

**Purpose**: FR-013's storage-and-correlate-later behavior underlies SC-007 and spans US1 (storage) and the incident-open path (correlation trigger).

- [ ] T014 [P] Unit test `stored-change.repository.spec.ts`: `findUncorrelated(tenantId, entityKind, entityId, sinceIso)` returns only rows within the window with `correlatedAt IS NULL`. Integration test (`change-webhook.integration-spec.ts` Scenario 8, spec.md SC-007): store a change with no incident open, then open an incident against the same entity within 24h; assert a `change.detected` event now exists on that incident's timeline and `StoredChange.correlatedAt`/`correlatedIncidentId` are set.
- [ ] T015 Implement `retroactiveCorrelate(tenantId, entityKind, entityId, incidentId)` (in `stored-change.repository.ts` or a new `retroactive-correlation.service.ts`), invoked from the existing incident-open/entity-association hook (do not duplicate incident-open detection logic); implement the 24-hour retention sweep as a scheduled job (`@nestjs/schedule`, already a dependency per `selfmon.module.ts`) deleting uncorrelated `StoredChange` rows older than 24h, structured like feature 051's `landfall_list_expiring_voice_recording_tenant_ids` tenant-safe enumeration pattern. Run T014's tests and confirm they pass.

---

## Phase 8: User Story 5 — Feature is off by default (Priority: P3)

**Goal**: Zero footprint when disabled.

**Independent Test**: With `CHANGE_WEBHOOK_ENABLED` unset, confirm the route table has no entry for `/triggers/changes/ingest` and requesting it returns the application's generic 404.

- [ ] T016 [P] [US5] Structural test confirming no route exists under `apps/core-api/src/changes/` when `CHANGE_WEBHOOK_ENABLED` is unset (matching however `selfmon`'s equivalent "route absent when disabled" test asserts this — route-table/router-stack inspection, not an HTTP request); integration test confirming `POST /triggers/changes/ingest` with the flag off returns the exact same 404 shape as any other unmapped route.
- [ ] T017 [US5] Confirm `ChangeWebhookModule.register()` (T001) already satisfies this with no code change needed; run T016's tests and confirm they pass.

**Checkpoint**: All five user stories independently verified; feature is safe to merge disabled.

---

## Phase 9: Admin surface (FR-015) & docs (FR-016)

- [ ] T018 [P] Implement `apps/core-api/src/changes/change-webhook-config.controller.ts` (`@Controller('o/:slug/changes') @UseGuards(SessionAuthGuard, PoliciesGuard)`, `GET webhook-config` returning the ingest URL + token-exists/created-at + request-shaping requirements, `POST webhook-config/rotate` minting + returning a new token once and invalidating the old — mirroring `triggers.controller.ts`'s `POST /o/:slug/triggers/ingest-token`); integration test for both endpoints (session-authed, admin-gated, rotate invalidates the prior token).
- [ ] T019 [P] Add the `apps/web` admin UI panel for viewing/rotating the change-webhook credential, reusing the existing trigger-ingest-token or #323 webhook-URL-display component if it has landed by implementation time rather than building a new one.
- [ ] T020 Write the customer-facing docs guide `apps/docs/src/pages/integrations/change-webhook.tsx` (setup steps mirroring quickstart.md's operator section), register it in `apps/docs/src/nav.ts`, and add its card to `apps/docs/src/pages/DocsIndex.tsx`, following the existing AWS/Coralogix guide pattern (constitution v1.1.0, FR-016).

**Checkpoint**: Feature is fully self-serve for a customer, satisfying the constitution's Definition-of-Done gate.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup — BLOCKS all user stories.
- **US1 (Phase 3)**: Depends on Foundational. No dependency on other stories — this is the MVP.
- **US2 (Phase 4)**: Depends on Foundational; shares files with US1 but is independently testable (exercises failure paths US1 doesn't). Treat as a release gate before public exposure regardless of task order.
- **US3 (Phase 5)**: Depends on Foundational + US1 (needs `StoredChange` persistence to exist).
- **US4 (Phase 6)**: Depends on Foundational + US1.
- **Phase 7 (retroactive correlation)**: Depends on US1; for full effect also depends on story #285's port (T007's dependency).
- **US5 (Phase 8)**: Depends only on Setup (T001) — can be verified immediately after Phase 1, in parallel with everything else.
- **Phase 9 (admin + docs)**: Depends on Foundational (the token column) and benefits from US1 existing.

### Parallel Opportunities

- T003 (Foundational) can proceed in parallel with the second half of T002 once the schema fields are decided.
- US5 (Phase 8) can be built and verified by a second contributor in parallel with US1–US4, since it only needs Phase 1.
- T018/T019/T020 (Phase 9) can run in parallel once Foundational + US1 are done.
- Every `[P]`-marked task's test-writing half can proceed in parallel with other stories' equivalent test-writing halves.

---

## Implementation Strategy

### MVP First

1. Phase 1 (Setup) → Phase 2 (Foundational) → Phase 3 (US1).
2. **STOP and VALIDATE**: a real CloudEvents POST produces a stored, correlatable change.

### Incremental Delivery

1. Setup + Foundational → US1 (MVP) → US2 (safe to expose publicly — release gate) → US3 (safe under retries) → US4 (safe with hostile input) → Phase 7 (the pre-incident case that makes this genuinely useful) → US5 (verify the off-switch, can land any time after Phase 1) → Phase 9 (self-serve).
