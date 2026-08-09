---
description: "Task list for Telemetry Integration Readable-Source Honesty"
---

# Tasks: Telemetry Integration Readable-Source Honesty

**Input**: Design documents from `/specs/073-telemetry-readable-check/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/integrations-listing.md, quickstart.md

**Tests**: Included — the spec's own acceptance criteria (US1 Scenario 4, US2 Scenarios 1-3) and
FR-010 explicitly require automated test coverage, including a standing regression test that must
demonstrably fail before the fix and pass after.

**Organization**: Tasks are grouped by user story (US1 = operator-visible readable/not-readable
status, US2 = standing regression guard), matching spec.md's two priorities.

## Format: `[ID] [P?] [Story] Description`

## Path Conventions

Single NestJS monorepo app (`apps/core-api`) + shared lib (`libs/integrations`) + the React SPA
(`apps/web`) — see plan.md's Project Structure section for the authoritative file list.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Correct the load-bearing documentation both stories rely on being true; no schema,
no new dependency.

- [ ] T001 [P] Correct the two-clause comment at
      `apps/core-api/src/signals/tenant-credential-resolver.ts:43-45` (currently claiming a
      source absent from `SOURCE_TO_INTEGRATION` "is not a telemetry source an organization can
      configure, and is therefore never offered" — false today for Coralogix) to state only what
      the map guarantees: it names sources with a *working read plugin*; a provider can
      legitimately declare `telemetry` and be configurable without appearing here, and that gap
      is what `IntegrationsService.listProviders()`'s `readable` field reports (FR-009,
      research.md R4).

**Checkpoint**: Documentation is honest; no behavior changed yet.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: None — both user stories below are independently implementable directly against
the existing `IntegrationRegistry`/`INTEGRATION_TO_SOURCE` exports with no shared scaffolding
required first. (The one piece of shared groundwork, the `createIntegrationRegistry()` factory
extraction, is scoped to US2 below since only the regression test needs it — see research.md R2.)

**Checkpoint**: N/A — proceed directly to User Story 1.

---

## Phase 3: User Story 1 - See the truth about a connected telemetry provider (Priority: P1) 🎯 MVP

**Goal**: An operator viewing the integrations listing sees a telemetry-capable provider with no
read plugin (Coralogix, today) marked as "connected but not readable" with an actionable reason,
while a provider with a working plugin (Datadog, CloudWatch) is shown exactly as before.

**Independent Test**: Configure Coralogix (or any telemetry-capable provider with no plugin),
call `GET /o/:slug/integrations`, and confirm the entry carries `readable: false` +
`readableReason`; confirm Datadog's entry carries `readable: true`; confirm a non-telemetry
provider (Slack) carries no `readable` key at all. Fully testable without touching US2.

### Tests for User Story 1 ⚠️

- [ ] T002 [P] [US1] Create `apps/core-api/src/integrations/integrations.service.spec.ts` (no
      such file exists today — verified; this is a new co-located unit-test file, directly
      instantiating `IntegrationsService` with stub `ConfigStore`/`PrismaService`/`MailerService`/
      `AppConfigService` collaborators and a real `AwsIntegrationAdapter`, following the same
      direct-instantiation-with-stubs convention already used by
      `apps/core-api/src/signals/tenant-plugin-registry.spec.ts` and
      `apps/core-api/src/widget-data/widget-token.service.spec.ts` — no Nest `TestingModule`
      needed) asserting: a configured, verified Coralogix entry from `listProviders()` has
      `readable: false` and a non-empty `readableReason`; a configured Datadog entry has
      `readable: true` and no `readableReason`; a configured Slack entry has no `readable` key at
      all (contracts/integrations-listing.md examples). Run and confirm these FAIL against
      current `main` before T004 lands.
- [ ] T003 [P] [US1] Add a unit test case to the same new spec file proving FR-012: a Coralogix
      connection with `lastHealthStatus: 'failed'` still reports `readable: false` +
      `readableReason` alongside the existing `lastHealthStatus: 'failed'` — the two facts must
      not collapse into one.

### Implementation for User Story 1

- [ ] T004 [US1] In `apps/core-api/src/integrations/integrations.service.ts`, import
      `INTEGRATION_TO_SOURCE` from `../signals/tenant-credential-resolver`, and inside
      `listProviders()`'s existing `.map((p) => ...)` block, compute and attach: `readable: p
      .capabilities.includes('telemetry') ? p.id in INTEGRATION_TO_SOURCE : undefined`, and when
      `readable === false`, `readableReason: <the fixed, human-actionable sentence from
      contracts/integrations-listing.md>`. Omit both keys entirely when not applicable (FR-004,
      FR-005, FR-011, data-model.md).
- [ ] T005 [US1] Update `apps/web/src/api/integrations.ts`'s `Provider` interface to add
      `readable?: boolean` and `readableReason?: string`, matching contracts/integrations-listing.md.
- [ ] T006 [US1] In `apps/web/src/features/integrations/IntegrationsPanel.tsx`, render a new
      badge/status line when `provider.readable === false` (e.g. "Connected · not readable by
      investigator" + the `readableReason` as helper text), rendered alongside — never replacing
      — the existing `configured`/`lastHealthStatus` badges, per FR-012's "don't collapse the two
      axes" requirement.

**Checkpoint**: User Story 1 is fully functional — the integrations listing now honestly
distinguishes readable from not-readable telemetry providers, with zero change to what's stored,
verified, or offered to the diagnosis agent (FR-006, FR-007).

---

## Phase 4: User Story 2 - The gap cannot silently reopen (Priority: P2)

**Goal**: A standing, automated check derives `{providers advertising 'telemetry'}` and
`{sources with a working plugin}` from their real definitions and fails if a future adapter ships
without a matching plugin — proven to actually detect the class of defect this story fixes.

**Independent Test**: Temporarily revert T004 (or check out the branch before it), run the new
regression spec, and confirm it fails on Coralogix; re-apply T004, run it again, and confirm it
passes. No dependency on US1's web/API changes — this is a backend-only structural test.

### Tests for User Story 2 ⚠️

- [ ] T007 [US2] Create `apps/core-api/src/integrations/telemetry-readable.spec.ts` (mirrors the
      real-derivation pattern of `apps/core-api/src/signals/sc010-no-bespoke-wiring.spec.ts`):
      build a registry via `createIntegrationRegistry(new AwsIntegrationAdapter())` (T008), call
      `.describe('telemetry')`, and assert every returned provider `id` is a key of
      `INTEGRATION_TO_SOURCE` (imported from `../signals/tenant-credential-resolver`). Confirm
      this test FAILS against current `main` (Coralogix has no plugin) before T008 exists to
      prove it actually detects the defect (FR-010, US2 Acceptance Scenario 1).

### Implementation for User Story 2

- [ ] T008 [US2] Extract the inline adapter-registration chain currently in
      `IntegrationsService`'s class field initializer (`apps/core-api/src/integrations/integrations.service.ts`)
      into an exported factory `createIntegrationRegistry(awsAdapter: AwsIntegrationAdapter):
      IntegrationRegistry` in `libs/integrations/src/registry.ts` (export it from
      `libs/integrations/src/index.ts`), registering the exact same adapter set in the exact same
      order. Update `IntegrationsService`'s constructor to build its registry via this factory
      instead of the inline chain, passing its already-injected `awsAdapter` — zero behavior
      change (research.md R2).
- [ ] T009 [US2] Run the full existing `integrations`/`signals` unit test suites
      (`libs/integrations` incl. `libs/integrations/test/coralogix-adapter.spec.ts`,
      `apps/core-api/src/integrations`, `apps/core-api/src/signals`) to confirm T008's extraction
      is a pure refactor — every pre-existing test passes unmodified. Also run the existing
      Testcontainers `apps/core-api/test/integration/integrations.integration-spec.ts` — it
      exercises the generic configure/health-check/persist code path `IntegrationsService` runs
      for every provider (via the `mock` adapter) — and confirm it passes **unmodified**.
      Together with `coralogix-adapter.spec.ts` (Coralogix's own `verify()` logic, untouched by
      this feature), this is the concrete proof of FR-006/SC-004 ("configuring, verifying, and
      persisting a telemetry provider's credentials is unaffected"), which otherwise had no task
      explicitly citing it.

**Checkpoint**: Both user stories now work together — the operator-visible fix from US1 is backed
by a standing test from US2 that would have caught it before Coralogix ever shipped without a
plugin, and will catch the next such gap automatically.

---

## Phase 5: Polish & Cross-Cutting Concerns

- [ ] T010 [P] Run `quickstart.md`'s manual verification steps end-to-end against a local
      `core-api` + `web` (Coralogix / Datadog / Slack / failing-health-check scenarios) and record
      any deviation.
- [ ] T011 [P] Confirm SC-005 by running the existing feature-046 agent capability-list
      regression suite (`apps/core-api/src/signals/*.spec.ts` incl.
      `sc010-no-bespoke-wiring.spec.ts`, `no-env-credentials.spec.ts`) and confirming it passes
      **unmodified** — no edit to any of those files should have been necessary.
- [ ] T012 Confirm feature-041's FR-017 constraint still holds: `listProviders()` performs no new
      I/O (no Postgres query added beyond the existing `store.list()` call, no network call) —
      inspect the diff of `integrations.service.ts` to verify T004 added only pure computation.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — can start immediately.
- **Foundational (Phase 2)**: Empty — no blocking prerequisites exist for this feature.
- **User Story 1 (Phase 3)**: Depends only on Setup (T001, documentation-only — not a functional
  dependency, but sequenced first for coherence). Fully independent of US2.
- **User Story 2 (Phase 4)**: Depends only on Setup. Fully independent of US1 — can be built and
  verified (T007 failing → T008 → T007 passing) without any of US1's changes existing.
- **Polish (Phase 5)**: Depends on US1 and US2 both being complete.

### User Story Dependencies

- **User Story 1 (P1)**: No dependency on User Story 2.
- **User Story 2 (P2)**: No dependency on User Story 1 — deliberately kept independent so the
  regression guard can be demonstrated (fail → pass) in isolation.

### Parallel Opportunities

- T001 (Setup) can run in parallel with anything, since nothing depends on it functionally.
- T002 and T003 (US1 tests) can run in parallel with each other (same file, but additive/non-
  conflicting test cases — write both before T004).
- T004, T005, T006 (US1 implementation) run in sequence within US1 (service → API type → UI).
- T007 and T008 (US2) must run in the stated order: T007's test must be observed failing before
  T008 lands, per US2's own acceptance criteria.
- User Story 1's entire phase (T002-T006) and User Story 2's entire phase (T007-T009) can be
  executed in parallel by different implementers, since they touch non-overlapping concerns
  (US1: `listProviders()`'s response shape + web rendering; US2: registry-construction extraction
  + a new spec file) inside the same `integrations.service.ts` file but in clearly separable
  regions (the `.map()` block vs. the constructor/field-initializer).

---

## Parallel Example: User Story 1

```bash
# Launch both new test cases for User Story 1 together (before implementation):
Task: "Add readable/readableReason assertions to integrations.service.spec.ts (Coralogix/Datadog/Slack)"
Task: "Add FR-012 not-readable-vs-failing-health-check assertion to integrations.service.spec.ts"
```

## Parallel Example: User Story 2

```bash
# T007 must be written and observed failing before T008; not parallelizable with T008.
# T009 (full regression run) runs after T008 lands.
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup (T001).
2. Complete Phase 3: User Story 1 (T002-T006).
3. **STOP and VALIDATE**: Confirm Coralogix shows `readable: false` end-to-end; confirm Datadog
   and Slack are unaffected.
4. This alone closes the epic's core defect (a false "connected" green tick) even if User Story 2
   is never prioritized.

### Incremental Delivery

1. Setup → User Story 1 → validate → this is the MVP and the epic's primary deliverable.
2. Add User Story 2 → validate the fail-then-pass regression-test behavior → done.
3. Polish (Phase 5) confirms nothing regressed elsewhere (SC-005, FR-017).

### Parallel Team Strategy

With two implementers: one takes User Story 1 (T002-T006, backend response shape + web
rendering), the other takes User Story 2 (T007-T009, the registry-factory extraction + regression
test) — both branches touch `integrations.service.ts` in non-overlapping regions and merge
cleanly.

---

## Notes

- [P] tasks = different files or non-conflicting regions, no dependencies.
- [Story] label maps task to specific user story for traceability.
- No migration, no new endpoint, no new npm dependency anywhere in this feature.
- Verify T002/T003/T007 fail before their corresponding implementation tasks land (T004/T008) —
  this is what proves each test actually detects the defect class it exists to catch.
- Commit after each task or logical group.
