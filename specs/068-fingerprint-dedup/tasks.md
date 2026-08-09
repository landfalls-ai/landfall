# Tasks: Fingerprint Dedup — Re-Firing Alert Attaches, Never Duplicates

**Input**: Design documents from `/specs/068-fingerprint-dedup/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/fingerprint-dedup.md, quickstart.md

**Tests**: Included — this codebase's established convention (every sibling feature) is a
pure-logic unit-test layer plus a Testcontainers integration spec proving the full lifecycle.

**Organization**: Tasks are grouped by user story (spec.md) to enable independent implementation
and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1/US2/US3)

## Path Conventions

Single project (NestJS monorepo) — `libs/triggers/src/`, `libs/contracts/src/`,
`apps/core-api/src/triggers/`, `apps/core-api/test/integration/`, per plan.md's Project
Structure.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Migration scaffold and event vocabulary — nothing here is source-specific.

- [ ] T001 Add `model AlertFingerprintLink` to `libs/persistence/prisma/schema.prisma` per
      data-model.md's column list (`id`, `tenantId`, `fingerprint`, `incidentId`, `createdAt`,
      `updatedAt`, `@@unique([tenantId, fingerprint])`), mirroring `OpsgenieAlertLink`'s existing
      model definition in the same file.
- [ ] T002 Generate migration `libs/persistence/prisma/migrations/0030_alert_fingerprint_links/`
      (or next-free number — research.md R6) with the table, `FOREIGN KEY ... ON DELETE CASCADE`
      to `organizations`/`incidents`, and `FORCE ROW LEVEL SECURITY` + the standard tenant-scoped
      RLS policy identical in shape to migration `0029`'s `opsgenie_alert_link` policy.
- [ ] T003 [P] Add `TRIGGER_EVENT_TYPES.TRIGGER_REFIRED = 'trigger.refired'` and
      `TriggerRefiredPayloadSchema` (`fingerprint: z.string()`, `refiredAt: z.string()`) to
      `libs/contracts/src/trigger-events.ts`, matching the file's existing doc-comment density.
- [ ] T004 [P] Add `fingerprint: z.string().optional()` and
      `previousIncidentId: z.string().optional()` to `IncidentTriggeredPayloadSchema` in the same
      file, with doc comments explaining each mirrors `externalRef`'s additive-optional pattern
      (data-model.md).

**Checkpoint**: Schema/migration/event-vocabulary changes compile with no logic yet.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The pure fingerprint-hash function and the `AlertFingerprintLinkService` every user
story depends on.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T005 [P] Implement `computeFingerprint(source: string, providerNativeIdentity: string):
      string` in `libs/triggers/src/fingerprint.ts` — `sha256('<source>:<providerNativeIdentity>')`
      via `node:crypto`, per research.md R2. Pure function, no I/O.
- [ ] T006 [P] Unit test `computeFingerprint()`: same inputs always produce the same output
      (deterministic, FR-001); different `source` or different identity produce different
      fingerprints (no accidental collision across providers); in
      `libs/triggers/src/fingerprint.spec.ts`.
- [ ] T007 Add `fingerprint?: string` to `NormalizedTrigger` in
      `apps/core-api/src/triggers/triggers.types.ts` (depends on T005).
- [ ] T008 Implement `AlertFingerprintLinkService` in
      `apps/core-api/src/triggers/alert-fingerprint-link.service.ts`, mirroring
      `opsgenie-link.service.ts`'s shape exactly:
      - `findLink(tenantId, fingerprint, tx?): Promise<{incidentId: string} | null>`
      - `isIncidentOpen(tenantId, incidentId, tx?): Promise<boolean>` — reusing
        `projectState`/`isOpenStatus` from `apps/core-api/src/incidents/incident-events.ts`
        (contracts/fingerprint-dedup.md), NOT a new status check
      - `upsertLink(tenantId, fingerprint, incidentId, tx?): Promise<void>` — creates on first
        sight, repoints `incidentId` + bumps `updatedAt` on a closed-incident re-fire (the one
        deliberate divergence from `OpsgenieAlertLink`'s write-once behavior — research.md R1)
      (depends on T001, T002).
- [ ] T009 [P] Unit/integration test `AlertFingerprintLinkService`: `findLink` returns null for an
      unseen fingerprint; `isIncidentOpen` correctly reflects a live status change made outside
      this service (e.g., closing the incident via the ordinary incident-closure path) without any
      write to the link row; `upsertLink` creates on first call and repoints (not duplicates) on a
      second call for the same fingerprint, in
      `apps/core-api/test/integration/alert-fingerprint-link.integration-spec.ts` (depends on T008).

**Checkpoint**: Foundation ready — the fingerprint hash and the link service are implemented and
tested; user story implementation can now begin.

---

## Phase 3: User Story 1 - A flapping alert produces one incident, not a flood (Priority: P1) 🎯 MVP

**Goal**: The generic ingest core attaches a re-fire to an open incident instead of creating a
second one, with a visible count.

**Independent Test**: Send the same CloudWatch alarm payload twice via `POST /triggers` while the
first incident is still open; verify exactly one incident exists with re-fire count 2.

### Tests for User Story 1

- [ ] T010 [P] [US1] Integration test: a fresh fingerprint opens exactly one incident, re-fire
      count starts at 1 (spec.md Acceptance Scenario 1), in
      `apps/core-api/test/integration/fingerprint-dedup.integration-spec.ts`.
- [ ] T011 [P] [US1] Integration test: the same fingerprint firing again while its incident is
      open results in no second incident, and `trigger.refired` is appended (Acceptance Scenario
      2), same file.
- [ ] T012 [P] [US1] Integration test: a burst of many rapid re-fires for one fingerprint
      (including simulated cross-replica concurrency via parallel requests) never produces more
      than one incident, and the count is accurate (Acceptance Scenario 3, SC-004), same file.
- [ ] T013 [P] [US1] Integration test: two different fingerprints (different alarm names) fired
      around the same time each open their own incident — dedup never merges them (Acceptance
      Scenario 4, FR-002), same file.
- [ ] T014 [P] [US1] Integration test: a burst of re-fires for one fingerprint does not measurably
      degrade ingest latency for a concurrently-fired, unrelated fingerprint (FR-009/SC-005), same
      file (a lightweight timing-comparison assertion, not a full load-test harness).
- [ ] T014a [P] [US1] Regression-guard integration test: a manual trigger and an edge-investigation
      trigger (both of which carry no `fingerprint`, per contracts/fingerprint-dedup.md) continue
      to always open a new incident exactly as before this feature — the attach-or-create step
      (T016) must skip cleanly rather than error or accidentally dedup on an absent/empty
      fingerprint value, same file.

### Implementation for User Story 1

- [ ] T015 [US1] In `apps/core-api/src/triggers/normalize.ts`, compute `fingerprint` inside
      `normalizeCloudWatch` (from the alarm name/ARN) and `normalizeDatadog` (from the monitor id)
      via `computeFingerprint()` (T005), attaching it to the returned `NormalizedTrigger` (depends
      on T005, T007).
- [ ] T016 [US1] Implement the attach-or-create step inside `TriggersService`'s private `ingest()`
      core in `apps/core-api/src/triggers/triggers.service.ts`: when `normalized.fingerprint` is
      present, acquire `pg_advisory_xact_lock(hashtext('fingerprint:<tenantId>:<fingerprint>'))`
      (mirroring `PagerDutyWebhookService.decide()`'s exact lock-key shape), look up the link
      (T008), and route per data-model.md's decision table — attach (T017) or create-fresh
      (existing path, plus stamping `fingerprint` on `incident.triggered` and calling
      `upsertLink`). A `NormalizedTrigger` with no `fingerprint` (manual/edge-investigation, or a
      source not yet computing one) skips this step entirely, per contracts/fingerprint-dedup.md
      (depends on T008, T015).
- [ ] T017 [US1] Implement `TriggersService.bumpRefireCount(org, incidentId, fingerprint):
      Promise<void>` — appends `trigger.refired` at the next free sequence number, retrying the
      optimistic-concurrency 409 the same way `PagerDutyWebhookService.appendAtNextSeq()` already
      does (contracts/fingerprint-dedup.md), in `triggers.service.ts` (depends on T003).
- [ ] T018 [US1] Wire the read model: extend whichever incident-summary/detail projection the war
      room reads (confirm exact file at implementation time — likely alongside
      `apps/core-api/src/incidents/incident-events.ts`'s `projectState`) to expose
      `refireCount = 1 + count(trigger.refired on this incident's timeline)` (FR-005) (depends on
      T017).

**Checkpoint**: User Story 1 is independently functional — a flapping CloudWatch/Datadog alert
produces exactly one incident with a visible, accurate re-fire count.

---

## Phase 4: User Story 2 - A closed incident does not suppress detection of a new episode (Priority: P1)

**Goal**: A re-fire for a fingerprint whose linked incident has closed opens a new, distinct,
visibly-linked incident.

**Independent Test**: Open an incident from a fingerprint, close it, fire the same fingerprint
again, and verify a second incident opens referencing the first.

### Tests for User Story 2

- [ ] T019 [P] [US2] Integration test: after the linked incident for a fingerprint is closed, the
      same fingerprint firing again opens a NEW, distinct incident rather than reopening or
      appending to the closed one (spec.md Acceptance Scenario 1), in
      `apps/core-api/test/integration/fingerprint-dedup.integration-spec.ts` (depends on Phase 3
      being in place).
- [ ] T020 [P] [US2] Integration test: the new incident from T019 carries `previousIncidentId`
      pointing at the closed prior incident, and this is readable from the incident detail surface
      (Acceptance Scenario 2, FR-007), same file.
- [ ] T021 [P] [US2] Integration test: after the reopen-as-new-incident flow, the
      `alert_fingerprint_links` row for that fingerprint now points at the NEW incident — a
      subsequent re-fire attaches to the new one, not the old closed one, same file.
- [ ] T021a [P] [US2] Integration test: a closed incident that a human manually REOPENS (via the
      ordinary incident-reopen surface, status flips back to open) accepts the next re-fire for
      its fingerprint as an ATTACH, not a new incident — `isIncidentOpen()` (T008) re-derives
      status live and has no notion of "closed at the time the link was last written" (spec.md
      Edge Cases, "manually reopened"), same file.

### Implementation for User Story 2

- [ ] T022 [US2] Extend the attach-or-create step (T016) with the closed-link branch: when
      `isIncidentOpen()` (T008) returns false for the linked incident, create a new incident via
      the existing creation path, stamp `previousIncidentId` on its `incident.triggered` payload
      (T004), and call `upsertLink()` to repoint the link row at the new incident (data-model.md's
      decision table, third row) (depends on T016).
- [ ] T023 [US2] Confirm/extend the read surface from T018 to also expose `previousIncidentId`
      when present, so a human viewing the new incident can navigate to its predecessor (FR-007)
      (depends on T018, T022).

**Checkpoint**: User Stories 1 AND 2 both work independently — flapping is deduplicated while
open, and a genuine new episode after closure is never suppressed.

---

## Phase 5: User Story 3 - Dedup applies uniformly across every ingest source (Priority: P1)

**Goal**: PagerDuty and Opsgenie re-fires produce the same visible re-fire-count behavior as
Datadog/CloudWatch, without replacing their own existing attach mechanisms.

**Independent Test**: Repeat User Story 1's two-fire test against a signed PagerDuty delivery and
an Opsgenie `Create` action; verify identical one-incident, count-2 outcomes.

### Tests for User Story 3

- [ ] T024 [P] [US3] Integration test: a PagerDuty `incident.triggered` delivery for a PagerDuty
      incident already linked (today's existing `linked` outcome) now also produces a visible
      re-fire-count increase identical to Datadog/CloudWatch's (Acceptance Scenario 2, FR-005,
      SC-002), in `apps/core-api/test/integration/fingerprint-dedup.integration-spec.ts`.
- [ ] T025 [P] [US3] Integration test: the same, for Opsgenie's `Create` attach outcome, same file.
- [ ] T026 [P] [US3] Integration test: `incident.triggered.fingerprint` is populated for
      PagerDuty- and Opsgenie-opened incidents exactly as it is for Datadog/CloudWatch-opened ones
      (Acceptance Scenario 1, User Story 3), same file.
- [ ] T027 [P] [US3] Structural/unit test confirming `PagerDutyWebhookService.decide()`'s own
      externalRef-based attach logic and `OpsgenieLinkService.findLink()`/`isIncidentOpen()` are
      UNCHANGED by this feature (research.md R3) — a regression guard against accidentally
      replacing either mechanism, in a unit test alongside each service's existing spec file.

### Implementation for User Story 3

- [ ] T028 [US3] In `apps/core-api/src/triggers/normalize.ts`'s `normalizePagerDutyTrigger`,
      compute and attach `fingerprint` via `computeFingerprint('pagerduty', service)` alongside
      the existing `entityHints` derivation (depends on T005, T007).
- [ ] T029 [US3] In `PagerDutyWebhookService.open()`
      (`apps/core-api/src/triggers/pagerduty.service.ts`), pass the computed fingerprint through
      to `TriggersService.ingestPagerDuty()` so it is stamped on `incident.triggered` alongside
      `externalRef` (depends on T028).
- [ ] T030 [US3] In `PagerDutyWebhookService`'s `linked` branch (the `TRIGGERED` + already-linked
      case in `ingest()`), call `TriggersService.bumpRefireCount()` (T017) in addition to its
      existing `pagerduty.incident.linked` audit record, so a PagerDuty re-fire produces the same
      visible count increase as a Datadog/CloudWatch one (depends on T017, T029).
- [ ] T031 [US3] Locate Opsgenie's equivalent `Create`-on-already-linked dispatch path (confirm
      exact file/method at implementation time — story #207's `apps/core-api/src/triggers/
      opsgenie-webhook.controller.ts` or its service) and compute + attach a fingerprint the same
      way (Opsgenie's own alert identity, per its existing normalizer) (depends on T005, T007).
- [ ] T032 [US3] Extend that same Opsgenie attach path to call
      `TriggersService.bumpRefireCount()` on its own already-linked outcome, mirroring T030
      (depends on T017, T031).

**Checkpoint**: All three user stories are independently functional — every currently-supported
ingest source produces identical, visible re-fire-count behavior, and PagerDuty/Opsgenie's own
more-precise attach mechanisms are preserved unchanged underneath.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Cross-tenant isolation, tenant-scope verification, and documentation.

- [ ] T033 [P] Integration test: the same literal fingerprint string occurring in two different
      tenants' data never attaches across the tenant boundary (FR-011, contracts'
      "Shared invariant" item 7), in
      `apps/core-api/test/integration/fingerprint-dedup.integration-spec.ts`.
- [ ] T034 [P] Run quickstart.md's full manual walkthrough end-to-end, recording any deviation
      found back into quickstart.md.
- [ ] T035 [P] Add a file-header rationale comment to
      `apps/core-api/src/triggers/alert-fingerprint-link.service.ts` explaining the deliberate
      divergence from `OpsgenieAlertLink`'s write-once behavior (research.md R1), matching this
      codebase's existing convention (see `opsgenie-link.service.ts`'s own header for the style to
      match).
- [ ] T036 Verify SC-001–SC-005 each have a passing test asserting them by name/comment reference,
      cross-checked against T010–T033.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — can start immediately.
- **Foundational (Phase 2)**: Depends on Setup — BLOCKS all user stories.
- **User Story 1 (Phase 3)**: Depends on Foundational. No dependency on US2/US3.
- **User Story 2 (Phase 4)**: Depends on Foundational + US1's attach-or-create step (T016), which
  it extends.
- **User Story 3 (Phase 5)**: Depends on Foundational + US1's `bumpRefireCount()` (T017), which it
  reuses; independent of US2.
- **Polish (Phase 6)**: Depends on all desired user stories being complete.

### User Story Dependencies

- **User Story 1 (P1)**: The foundational attach-or-create path; every other story extends it.
- **User Story 2 (P1)**: Extends US1's decision step with the closed-link branch — not
  independently deployable before US1 exists, since there would be no open-vs-closed distinction
  to extend, but independently testable once US1 is in place (T019–T021 are new scenarios, not
  modifications to US1's tests).
- **User Story 3 (P1)**: Reuses US1's `bumpRefireCount()` but touches entirely different files
  (PagerDuty/Opsgenie's own services) — genuinely parallelizable with US2 once US1's Phase 3 is
  merged.

### Parallel Opportunities

- T003, T004 in parallel (different sections of the same file, no shared state).
- T005, T006 in parallel once the function signature is agreed (T006 depends on T005 existing,
  but drafting can start together).
- All five US1 integration tests (T010–T014) in parallel once written.
- T024–T027 (US3 tests) in parallel with T019–T021 (US2 tests) once Foundational + US1 are done.
- T029/T030 (PagerDuty) and T031/T032 (Opsgenie) are independent file sets and can proceed in
  parallel.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup.
2. Complete Phase 2: Foundational.
3. Complete Phase 3: User Story 1.
4. **STOP and VALIDATE**: Test User Story 1 independently — a flapping CloudWatch/Datadog alert
   produces one incident with an accurate count.

### Incremental Delivery

1. Setup + Foundational → fully buildable and unit-tested.
2. User Story 1 → the core dedup behavior for the two previously-unprotected sources.
3. User Story 2 → the closed-incident reopen case, extending US1's decision step.
4. User Story 3 → visible-count parity for PagerDuty/Opsgenie, without touching their own attach
   logic.
5. Each story adds value without breaking previous stories.
