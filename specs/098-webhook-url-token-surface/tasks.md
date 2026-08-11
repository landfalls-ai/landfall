---

description: "Task list for 098-webhook-url-token-surface"
---

# Tasks: Webhook URL + Ingest-Token Surface for Alert Sources

**Input**: Design documents from `/specs/098-webhook-url-token-surface/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/alert-source-surface.md, quickstart.md

**Tests**: Included — the source story's own acceptance criteria are test-shaped, matching this
pipeline's established convention.

**Dependency note**: unlike sibling story #322, this story has almost no external dependency —
only the Coralogix/Grafana rows of the alert-source indicator depend on story #321
(`specs/096-route-ingest-door/`) landing; every other task is immediately actionable against the
current `dev` tree.

## Format: `[ID] [P?] [Story] Description`

## Phase 1: Foundational (Blocking Prerequisites)

- [ ] T001 [P] Create `INGEST_CAPABLE_SOURCES`, the provider-id↔`TriggerSource` map, and
  `supportsInboundAlerting(providerId): boolean` in `libs/triggers/src/ingest-capability.ts` per
  data-model.md — pure, no I/O.
- [ ] T002 [P] Unit tests for T001 in `libs/triggers/test/ingest-capability.spec.ts`: each of
  `datadog`/`aws` (→`cloudwatch`)/`pagerduty`/`opsgenie` returns `true`; an unrelated provider id
  (e.g. `azure`, `gcp`) returns `false`.
- [ ] T003 Wire `canOpenIncident` (via `supportsInboundAlerting`) into
  `IntegrationsService.listProviders()` in `apps/core-api/src/integrations/integrations.service.ts`
  — additive field only, every existing field untouched. Depends on T001.
- [ ] T004 [P] Add `canOpenIncident: boolean` to the `Provider` interface in
  `apps/web/src/api/integrations.ts`.
- [ ] T005 [P] Add `issueIngestToken(slug: string): Promise<{ token: string }>` to
  `apps/web/src/api/integrations.ts`, a thin wrapper over the existing
  `POST /o/:slug/triggers/ingest-token` (verify no such client function exists first — it
  currently does not, per `grep -rn "ingest-token" apps/web/src`).

**Checkpoint**: Foundation ready — user story implementation can now begin.

---

## Phase 2: User Story 1 - See which connected providers can open an incident (Priority: P1) 🎯 MVP

**Goal**: The integrations page shows, per provider, whether it can open an incident, derived from
the real registered ingest normalizer set.

**Independent Test**: View the integrations page and confirm the indicator matches
`supportsInboundAlerting()`'s real output for every listed provider.

### Tests for User Story 1

- [ ] T006 [P] [US1] Integration test extending
  `apps/core-api/test/integration/integrations.integration-spec.ts`: `listProviders()` returns
  `canOpenIncident: true` for datadog/aws/pagerduty/opsgenie and `false` for a telemetry-only
  provider (SC-001).

### Implementation for User Story 1

- [ ] T007 [US1] Render the alert-source indicator per provider in
  `apps/web/src/features/integrations/IntegrationsPanel.tsx`, reading `canOpenIncident` from the
  extended `listProviders()` response. Depends on T004.
- [ ] T008 [US1] Component test verifying the rendered indicator matches the mocked
  `listProviders()` response's `canOpenIncident` value exactly, for both `true` and `false` cases.

**Checkpoint**: User Story 1 is independently functional and testable.

---

## Phase 3: User Story 2 - Mint and see the ingest token exactly once (Priority: P1)

**Goal**: An admin can mint the ingest token from the UI, see it once, and use the displayed URL
successfully against the real ingest endpoint.

**Independent Test**: Mint a token via the UI, then POST to the exact displayed URL with it and
confirm an incident is created.

### Tests for User Story 2

- [ ] T012 [P] [US2] Component test: the minted token is rendered once with "cannot be retrieved
  again" copy, and is absent from the DOM/component state after the panel is closed and reopened.
- [ ] T012a [P] [US2] Component test: starting from "provider not yet connected for alerts,"
  reaching a state where both the webhook URL and a minted token are visible requires no route
  navigation away from the integrations page and no API call beyond `listProviders()` and
  `issueIngestToken()` (SC-002 — found missing explicit coverage during `/speckit.analyze`, the
  implementation tasks alone don't prove the "no out-of-band call" claim).
- [ ] T013 [US2] Integration/end-to-end test in
  `apps/core-api/test/integration/integrations.integration-spec.ts` (or a new
  `alert-source-surface.integration-spec.ts`): compute the URL exactly the way the web panel does
  (research.md R3), POST a real Datadog- or CloudWatch-shaped payload to it with a freshly minted
  token, and assert `POST /triggers` accepts it and an incident is created (SC-003/FR-009).
- [ ] T014 [P] [US2] Component test: a non-admin session sees the connection instructions and the
  `canOpenIncident` indicator but no mint/rotate control rendered at all.
- [ ] T015 [US2] Integration test (regression, may already be covered by the existing
  `RequirePermission('admin', ...)` guard on `POST /o/:slug/triggers/ingest-token` — verify first,
  extend if missing): a non-admin's direct call to that endpoint is refused and produces an audit
  entry (FR-006/SC-004).

### Implementation for User Story 2

- [ ] T009 [P] [US2] Create `AlertSourcePanel.tsx` skeleton and `useIngestToken.ts` hook in
  `apps/web/src/features/integrations/`, wiring `useIngestToken` to `issueIngestToken` (T005).
- [ ] T010 [US2] Implement the computed webhook URL (research.md R3 — from the client's own
  configured API base + the literal `/triggers` path, never a second hard-coded string) in
  `AlertSourcePanel.tsx`. Depends on T009.
- [ ] T011 [US2] Implement the mint-once display: token shown exactly once with explicit
  "cannot be retrieved again" copy, no persistence beyond the open panel's local state. Depends on
  T009, T010.

**Checkpoint**: User Stories 1 and 2 both work independently — this is the story's MVP.

---

## Phase 4: User Story 3 - Rotation is gated and its consequence is stated up front (Priority: P2)

**Goal**: Re-issuing the token warns the admin of the consequence before it happens.

**Independent Test**: Trigger re-issue and confirm the consequence copy is visible before the
confirm action is available, and that the old token stops working after confirmation.

### Tests for User Story 3

- [ ] T017 [P] [US3] Component test: the re-issue confirmation copy (naming the consequence) is
  rendered before the confirm control becomes actionable.
- [ ] T018 [US3] Integration test: after a successful re-issue, a `POST /triggers` call using the
  PREVIOUS token is rejected (this already holds structurally since `issueIngestToken` overwrites
  the stored hash — this task proves it end-to-end for this feature's own regression coverage).

### Implementation for User Story 3

- [ ] T016 [US3] Implement the re-issue confirm flow (research.md R4 — reuse the existing
  destructive-action confirmation pattern) in `AlertSourcePanel.tsx`. Depends on T011.

**Checkpoint**: All three user stories are independently functional.

---

## Phase 5: Polish & Cross-Cutting Concerns

- [ ] T019 [P] Structural/component test: the rendered `AlertSourcePanel` (all states — empty,
  mint-once, rotate-warning) contains no UUID-shaped substring anywhere in its text content
  (FR-008/SC-005), via a regex scan over rendered output.
- [ ] T020 [P] Regression check: `apps/core-api/test/integration/integrations.integration-spec.ts`'s
  pre-existing assertions pass with an unmodified `git diff` on their own bodies (only additive
  new assertions/tests allowed).
- [ ] T021 Walk through `quickstart.md`'s manual smoke test end-to-end against a real dev
  deployment; fix any drift between documented steps and actual UI copy/routes.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Foundational (Phase 1)**: No external dependency — start immediately. Blocks all user stories.
- **User Stories (Phase 2-4)**: All depend on Phase 1 completing. US1/US2 are both P1 and
  independent of each other (US1 only needs T004; US2 only needs T005/T009-T011). US3 depends on
  US2's T011 (the mint UI it adds a rotate action to).
- **Polish (Phase 5)**: T019/T020 depend on the relevant prior tasks; T021 depends on everything.

### Parallel Opportunities

- T001, T002 (module + its tests) in parallel with T004, T005 (web type/client additions) —
  different files, no shared dependency.
- T006 (US1 test) in parallel with T009 (US2 skeleton) once Phase 1 lands — independent stories.
- T012, T014 (US2 component tests) in parallel with each other.
- T017 (US3 test) in parallel with T019/T020 (Polish) once their respective dependencies land.

---

## Implementation Strategy

### MVP First (User Stories 1 + 2)

1. Complete Phase 1 (T001-T005) — all immediately actionable, zero external dependency.
2. Complete Phase 2 (US1) and Phase 3 (US2) — both P1, independently testable, together the
   story's real MVP (a provider indicator plus a working mint/copy/paste flow).
3. **STOP and VALIDATE**: run the quickstart manual smoke test through step 6.

### Incremental Delivery

1. Foundational → both derivation and client wiring ready.
2. US1 → provider indicator visible.
3. US2 → token mint/display/use, fully working end-to-end (SC-003 proven).
4. US3 → rotation gated with stated consequence.
5. Polish → no-raw-id proof + regression lock.
