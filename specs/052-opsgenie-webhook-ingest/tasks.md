---
description: "Task list for Opsgenie Action Webhook Inbound"
---

# Tasks: Opsgenie Action Webhook Inbound

**Input**: Design documents from `/specs/052-opsgenie-webhook-ingest/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/opsgenie-webhook.md, quickstart.md

**Tests**: Included — constitution Principle VII (test-backed delivery) and this repo's own convention
of a Testcontainers integration spec per trigger-ingest feature (`selfmon-ingest.integration-spec.ts`,
`trigger.integration-spec.ts`) apply here.

**Organization**: Tasks are grouped by user story (US1 = Create open/attach, US2 = Ack/Close,
US3 = fail-closed rejection posture), matching spec.md's three priorities.

## Format: `[ID] [P?] [Story] Description`

## Path Conventions

Single NestJS monorepo app (`apps/core-api`) + shared libs (`libs/contracts`,
`libs/persistence`) — see plan.md's Project Structure section for the authoritative file list.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Schema + vocabulary groundwork every user story needs.

- [ ] T001 Add `Organization.opsgenieWebhookSecretHash String? @map("opsgenie_webhook_secret_hash")`
      and the new `OpsgenieAlertLink` model (per data-model.md) to
      `libs/persistence/prisma/schema.prisma`.
- [ ] T002 Generate the additive Prisma migration (`opsgenie_alert_link`) under
      `libs/persistence/prisma/migrations/` via `pnpm nx run persistence:db:migrate:dev` (or the
      repo's equivalent migration-generation command) and verify it applies cleanly against a
      pre-migration LocalStack/Postgres instance with no data loss.
- [ ] T003 [P] Add `'opsgenie'` to `TriggerSourceSchema` and to `IncidentTriggeredPayloadSchema.ingest`
      in `libs/contracts/src/trigger-events.ts` (data-model.md).
- [ ] T004 [P] Add `OPSGENIE_ALERT_ACKNOWLEDGED` / `OPSGENIE_ALERT_CLOSED` to `TRIGGER_EVENT_TYPES`
      and add `OpsgenieAlertActionPayloadSchema` in `libs/contracts/src/trigger-events.ts`
      (data-model.md).

**Checkpoint**: Schema + shared vocabulary exist; nothing yet reads or writes them.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The authentication guard and the normalizer both user stories 1 and 2 need — building
either story without these is not possible.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T005 Implement `OpsgenieWebhookGuard` in
      `apps/core-api/src/triggers/opsgenie-webhook.guard.ts`, mirroring
      `ingest-token.guard.ts`'s shape: read the `X-Landfall-Opsgenie-Secret` header, SHA-256 hash
      the presented value, look up the organization by `opsgenieWebhookSecretHash` match, attach
      the resolved org to the request, and reject (uniform, audited) on any miss — mirroring
      `IngestTokenGuard.canActivate`'s cheap-check-first, audit-on-rejection structure
      (research.md Decision 1).
- [ ] T006 Add `issueOpsgenieWebhookSecret(actorUserId, slug)` to `TriggersService`
      (`apps/core-api/src/triggers/triggers.service.ts`), mirroring `issueIngestToken` exactly
      (random 32-byte secret, SHA-256 hash persisted, raw value returned once, audited as
      `trigger.opsgenie_webhook_secret.issued`), and a `POST /o/:slug/triggers/opsgenie-secret`
      admin-only route on `TriggersController` to call it.
- [ ] T007 [P] Implement `normalizeOpsgenie(payload, receivedAt)` in
      `apps/core-api/src/triggers/normalize.ts` per data-model.md's field-mapping table
      (action, `alert.alertId`, `alert.message`, tag/source entity fallback chain, P1–P5 →
      SEV-1..3 priority bucketing) — pure function, no I/O, following the exact style of
      `normalizeDatadog`/`normalizeCoralogix`/`normalizeGrafana` in the same file.
- [ ] T008 [P] Unit tests for `normalizeOpsgenie` in `apps/core-api/src/triggers/normalize.spec.ts`
      (or a co-located spec file matching the existing normalizer test convention): Create/
      Acknowledge/Close payload fixtures, priority-bucketing edge cases (P1, P3, P5), missing
      optional fields (tags absent, source absent) falling back gracefully, and an unrecognized
      `action` value normalizing without throwing.
- [ ] T009 Implement `OpsgenieLinkService` in
      `apps/core-api/src/triggers/opsgenie-link.service.ts`: `findLink(tenantId,
      opsgenieAlertId)`, `createLink(tenantId, opsgenieAlertId, incidentId)` (inside the same
      transaction as incident creation), and `isIncidentOpen(incidentId)` (reads the existing
      status projection — reuse whatever `findSimilarIncidents()` or the incident read model
      already uses to answer "is this OPEN," per research.md Decision 3's note on what "OPEN"
      means; do not invent a second definition).

**Checkpoint**: Guard, secret issuance, normalizer, and link service all exist and are unit-tested
in isolation. No HTTP endpoint wired yet — user story phases add that.

---

## Phase 3: User Story 1 - Create opens or attaches an incident (Priority: P1) 🎯 MVP

**Goal**: An authenticated Opsgenie `Create` action opens a new Landfall incident, or attaches to
the existing one if this Opsgenie alert id has already been seen and is still linked to an OPEN
incident.

**Independent Test**: POST a Create payload with a fresh `alertId` → expect `{outcome: "opened"}`
and a real incident with mapped title/severity; POST the same `alertId` again → expect
`{outcome: "attached"}` with the SAME `incidentId`, no second incident.

### Tests for User Story 1

- [X] T010 [P] [US1] Integration test "Create opens a new incident, correctly titled/severity-mapped"
      in `apps/core-api/test/integration/opsgenie-ingest.integration-spec.ts` (new file, mirrors
      `selfmon-ingest.integration-spec.ts`'s Testcontainers setup).
- [X] T011 [P] [US1] Integration test "second Create for the same alertId attaches, does not
      duplicate" in the same spec file.
- [X] T012 [P] [US1] Integration test "Create for an alertId whose prior incident is no longer
      OPEN opens a NEW incident rather than attaching to a closed one" in the same spec file
      (data-model.md's `isIncidentOpen` check).

### Implementation for User Story 1

- [ ] T013 [US1] Implement `OpsgenieWebhookController` (`POST /triggers/opsgenie`) in
      `apps/core-api/src/triggers/opsgenie-webhook.controller.ts`: `@UseGuards(OpsgenieWebhookGuard)`,
      `@Throttle({ default: { limit: 60, ttl: 60_000 } })` (research.md Decision 7), dispatch
      `action === 'Create'` to the open-or-attach path described in T014; every other action is a
      no-op at this stage (US2 fills that in) returning `{outcome: "ignored"}`.
- [X] T014 [US1] Implement the open-or-attach path: call `OpsgenieLinkService.findLink`; on a hit
      with an OPEN incident, return `{outcome: "attached", incidentId}` with no further writes; on
      a miss (or a hit whose incident is no longer OPEN), call the existing
      `TriggersService.ingest`-equivalent core (extend `TriggersService` with an
      `ingestOpsgenie(normalized, org)` method mirroring `ingestAutomated`, using
      `source: 'opsgenie'`, `ingest: 'opsgenie'`) to create the incident, then
      `OpsgenieLinkService.createLink` in the same transaction, then return
      `{outcome: "opened", incidentId}`.
- [X] T015 [US1] Register `OpsgenieWebhookGuard`, `OpsgenieWebhookController`, `OpsgenieLinkService`
      as providers/controllers on `TriggersModule`
      (`apps/core-api/src/triggers/triggers.module.ts`).
- [ ] T016 [US1] Wire audit logging for a successful Create (`trigger.ingested` with
      `ingest: 'opsgenie'`, reusing `TriggersService`'s existing audit call — no new audit action
      name needed since the existing one already carries `ingest` as metadata).

**Checkpoint**: An Opsgenie Create action reliably opens-or-attaches. This alone is independently
demonstrable and deployable as the MVP slice of this story (Acknowledge/Close still no-op).

---

## Phase 4: User Story 2 - Acknowledge/Close update the room without spawning a second one (Priority: P1)

**Goal**: Acknowledge and Close actions append a timeline event to the already-linked incident;
an Acknowledge/Close for an alert Landfall has no link for is accepted and ignored; a Close never
auto-resolves the Landfall incident's own status.

**Independent Test**: With an incident already open from a prior Create, POST Acknowledge then
Close for the same `alertId` → expect two new timeline events on that incident and the incident's
own `status` field unchanged; POST Acknowledge for an unknown `alertId` → expect
`{outcome: "ignored"}` and zero timeline events.

### Tests for User Story 2

- [ ] T017 [P] [US2] Integration test "Acknowledge appends `opsgenie.alert.acknowledged` to the
      linked incident, creates no new incident" in
      `apps/core-api/test/integration/opsgenie-ingest.integration-spec.ts`.
- [ ] T018 [P] [US2] Integration test "Close appends `opsgenie.alert.closed` to the linked incident
      AND the incident's own `status` is unchanged" in the same spec file (asserts FR-008
      directly).
- [ ] T019 [P] [US2] Integration test "Acknowledge/Close for an alertId with no link is accepted
      (`{outcome:"ignored"}`) and appends nothing" in the same spec file.

### Implementation for User Story 2

- [ ] T020 [US2] Extend `OpsgenieWebhookController`'s dispatch (T013) to route
      `action === 'Acknowledge' | 'Close'` to a new `OpsgenieLinkService.recordAction(tenantId,
      opsgenieAlertId, eventType, actionAt)` method: on a link hit, append the corresponding
      `opsgenie.alert.acknowledged`/`opsgenie.alert.closed` system event (via
      `IncidentsService.appendSystemEvent`, matching how `TriggersService` already appends system
      events) and return `{outcome: "recorded", incidentId}`; on a miss, return
      `{outcome: "ignored"}` with no write.
- [ ] T021 [US2] Any Opsgenie action value outside `{Create, Acknowledge, Close}` also routes
      through the miss/no-op path (`{outcome: "ignored"}`), never an error (spec.md edge case).
- [ ] T021a [US2] FR-011: make `OpsgenieLinkService.recordAction` idempotent against Opsgenie's own
      webhook retry behavior — before appending, check whether the linked incident's timeline
      already has an `opsgenie.alert.acknowledged`/`opsgenie.alert.closed` event for this
      `(opsgenieAlertId, actionAt)` pair (mirrors feature 048's "does an event with this identity
      already exist on the incident's own timeline?" at-most-once pattern rather than adding a
      separate dedup table) and skip the append (still return `{outcome: "recorded", incidentId}`)
      on a repeat.
- [ ] T021b [P] [US2] Integration test "a redelivered Acknowledge for the same alertId/actionAt
      appends exactly one `opsgenie.alert.acknowledged` event, not two" in
      `apps/core-api/test/integration/opsgenie-ingest.integration-spec.ts` (asserts FR-011 for the
      Acknowledge/Close path specifically; Create's redelivery safety is already covered by
      T011's attach behavior).

**Checkpoint**: US1 + US2 together cover the story's full Create/Acknowledge/Close acceptance
criteria, including redelivery safety (FR-011), and are independently testable end to end.

---

## Phase 5: User Story 3 - Fail-closed, oracle-free rejection posture (Priority: P2)

**Goal**: Every unauthenticated or malformed request is rejected the same way, cheap checks run
before any DB read, and nothing here ever 5xxs for an authentic-but-odd payload.

**Independent Test**: Send a missing-secret request, a wrong-secret request, an unparseable body,
and an unrecognized action name; verify all rejection-class responses are byte-identical and none
triggers a DB call.

### Tests for User Story 3

- [ ] T022 [P] [US3] Integration test "missing secret and wrong secret produce byte-identical
      401 bodies" in `apps/core-api/test/integration/opsgenie-ingest.integration-spec.ts`.
- [ ] T023 [P] [US3] Integration test "an invalid-secret request makes zero Prisma/DB calls"
      (spy/mock assertion on the guard's DB client, mirroring how `IngestTokenGuard`'s own tests —
      if any exist — assert rejection-before-lookup; otherwise assert via a Prisma query-count
      spy) in the same spec file.
- [ ] T024 [P] [US3] Integration test "malformed-but-authenticated body returns 202
      `{outcome:"ignored"}`, never a 4xx/5xx" in the same spec file (feature 040 SNS-retry-storm
      parity, per plan.md's stated constraint).

### Implementation for User Story 3

- [ ] T025 [US3] Verify/adjust `OpsgenieWebhookGuard` (T005) so the header-presence check and hash
      comparison run and reject BEFORE any `prisma.organization.findFirst` call is reachable via a
      short-circuit path for a structurally-invalid header (empty/missing) — mirrors
      `IngestTokenGuard.extractBearerToken`'s early return.
- [ ] T026 [US3] Ensure the guard's rejection throws a uniform `UnauthorizedException({error:
      "unauthorized"})` regardless of cause (missing header vs. non-matching hash vs. org lookup
      miss), matching `IngestTokenGuard`'s existing uniform-401 shape, and add the same
      best-effort audit-on-rejection call `IngestTokenGuard.auditRejection` already demonstrates.
- [ ] T027 [US3] In `OpsgenieWebhookController`, wrap payload parsing/dispatch so a malformed body
      or unrecognized action never throws past a 202 `{outcome:"ignored"}` — catch and log, never
      propagate as a 4xx/5xx (contracts/opsgenie-webhook.md's response table).

**Checkpoint**: All three user stories are independently functional; the feature as a whole
matches spec.md's acceptance criteria end to end.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Final housekeeping that spans all three stories.

- [x] T028 [P] Run `quickstart.md` end to end against a local `pnpm nx serve core-api` +
      Testcontainers Postgres, confirming every step's expected response.
      Done 2026-08-10 (#406). Steps 3–8 behave exactly as documented — Create opens, a redelivered
      Create attaches to the same incident, Acknowledge/Close are recorded, `status` stays `open`
      after a Close, and all three rejection causes return a byte-identical 401. Four discrepancies
      found and fixed: the serve port is 3001 not 3000; `db:generate` does not apply the migration
      (`migrate deploy` does); "severity mapped" is really a `severity.proposed` event with the
      incident's own `severity` left null; and the documented suite command was RED on a whole-file
      run (T021b starved of its shared 60/min throttle budget, plus a flaky T023 whose recording
      window caught background outbox/NATS-consumer writes). Suite now 59/59 across three
      consecutive full runs.
- [ ] T029 [P] Update `apps/core-api`'s OpenAPI/Swagger surface (if the trigger controllers are
      currently annotated with `@nestjs/swagger` decorators — match whatever the existing
      `TriggerIngestController`/`SelfMonController` do) to document `POST /triggers/opsgenie` per
      contracts/opsgenie-webhook.md.
- [ ] T030 Confirm SC-004 (reject-before-DB-read) and SC-003 (byte-identical rejections) are each
      backed by a passing automated assertion, not just manual verification (cross-check against
      T022–T024). SC-001's 5s end-to-end budget is inherited from the existing
      `TriggersService`/incident-creation path (already sub-second in production, per plan.md) and
      is not given a dedicated new timing assertion — record that inheritance explicitly here
      rather than leaving SC-001 silently unverified.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup (T001–T004) completing — BLOCKS all user stories.
- **User Story 1 (Phase 3)**: Depends on Foundational. No dependency on US2/US3.
- **User Story 2 (Phase 4)**: Depends on Foundational AND on US1's controller/dispatch skeleton
  existing (T013) — it extends the same controller's action dispatch rather than creating a new
  one, so in practice US2 lands after US1's T013–T015, even though its own acceptance criteria are
  independently testable once it does.
- **User Story 3 (Phase 5)**: Depends on Foundational AND on the guard (T005) and controller (T013)
  existing to have something to harden/verify — independently testable on its own once those
  exist, regardless of whether US2 has landed.
- **Polish (Phase 6)**: Depends on US1 + US2 + US3 all complete.

### Parallel Opportunities

- T003, T004 (Phase 1) run in parallel — different concerns within the same file, but additive and
  non-conflicting; sequence them as one commit if a single-file conflict is a concern.
- T007, T008 (Phase 2) run in parallel with T005/T006 — the normalizer has no dependency on the
  guard or secret-issuance work.
- T010, T011, T012 (US1 tests) run in parallel — independent test cases in the same new spec file
  (append, don't interleave, if literally the same file).
- T017, T018, T019 (US2 tests) run in parallel with each other, and — once T013 exists — in
  parallel with US1's own remaining implementation tasks if staffed separately.
- T022, T023, T024 (US3 tests) run in parallel with each other.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1 (Setup) → Phase 2 (Foundational) → Phase 3 (US1).
2. **STOP and VALIDATE**: an Opsgenie Create action reliably opens-or-attaches an incident. This
   alone closes the epic's headline gap ("Opsgenie cannot wake Landfall at all today").
3. Acknowledge/Close (US2) and the hardened rejection posture (US3) are the next two increments,
   in either order — US3 is safe to ship even before US2 lands, since it hardens the same
   guard/controller US1 already stood up.

### Incremental Delivery

1. Setup + Foundational → foundation ready.
2. US1 → independently test → this is the MVP.
3. US2 → independently test → Acknowledge/Close now update the room correctly.
4. US3 → independently test → the endpoint is safe to leave reachable from the public internet.
5. Polish.
