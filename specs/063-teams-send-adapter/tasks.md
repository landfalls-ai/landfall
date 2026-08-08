# Tasks: Teams Comms Adapter — Promote Verify-Only to a Real Send Path

**Input**: Design documents from `/specs/063-teams-send-adapter/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/teams-comms-adapter.md, quickstart.md

**Tests**: Included — the constitution (Principle VII) requires test-backed delivery, and this
feature is safety-load-bearing (a mis-wired gate would post real messages when it shouldn't).

**Organization**: Grouped by user story from spec.md (US1/US2 both P1, US3 P2).

## Format: `[ID] [P?] [Story] Description`

## Phase 1: Setup

No new project/package is created — this feature lands entirely inside the existing
`libs/integrations`, `libs/comms`, and `apps/core-api` packages. Nothing to initialize.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The shared transport + rendering primitives every user story's adapter code calls.
Nothing in Phase 3+ can be implemented (though tests can be written first) until these exist.

**⚠️ CRITICAL**: No user story implementation can complete until this phase is complete.

- [ ] T001 Add `sendMessage(config, { text }, ctx): Promise<{ ok: boolean; error?: string }>` to
  `TeamsIntegrationAdapter` in `libs/integrations/src/teams-adapter.ts`, reusing the existing
  `fetch` transport `verify()` already uses (per contracts/teams-comms-adapter.md §1 and
  research.md R5) — never throws, guards an empty `webhookUrl` the same way `verify()` does.
- [ ] T002 [P] Unit tests for `TeamsIntegrationAdapter.sendMessage()` in
  `libs/integrations/test/teams-adapter.spec.ts` — covers: missing webhookUrl, 2xx success, non-2xx
  HTTP response, injected-fetch network error (mirror the existing `verify()` test shapes in the
  same file).
- [ ] T003 Create `libs/comms/src/teams-render.ts` with `escapeUntrustedTeams(raw: unknown, max?: number): string`
  (strip control chars, escape Teams-markdown-significant characters `*_[]()\``, cap length —
  research.md R3) and `buildTeamsText(input: TeamsCardInput): string` (data-model.md's
  `TeamsCardInput` → the final `text` sent to the webhook; sanitizes only the untrusted `notice`
  field, passes `dashboardUrl`/`onboardingSnippet` through verbatim per FR-007).
- [ ] T004 [P] Unit tests for `libs/comms/src/teams-render.ts` in `libs/comms/test/teams-render.spec.ts`
  — adversarial inputs: `*bold*`, `_em_`, `` `code` ``, `[link](evil://x)`, control characters,
  over-length text, and a check that `dashboardUrl`/`onboardingSnippet` are NOT altered.
- [ ] T005 Export `TeamsCommsAdapter`, `escapeUntrustedTeams`, and `buildTeamsText` from
  `libs/comms/src/index.ts` (mirrors the existing `SlackCommsAdapter` export).

**Checkpoint**: Transport + rendering primitives exist and are unit-tested. User story
implementation can now begin.

---

## Phase 3: User Story 1 - An approved page or status update is delivered to Teams (Priority: P1) 🎯 MVP

**Goal**: A tenant with Teams configured + real egress enabled gets a real, content-correct Teams
card for every approved Teams-targeted send.

**Independent Test**: Per spec.md — configure a tenant's Teams webhook, enable real egress, draft
+ approve + send a message with `channel: 'teams'`, and confirm a real HTTP POST reaches the
configured webhook carrying the expected content, recorded as non-simulated.

### Tests for User Story 1 ⚠️

- [ ] T006 [P] [US1] Unit test in `libs/comms/test/teams-comms-adapter.spec.ts`: `supports('teams')`
  is true, `supports('slack')`/`supports('slack:unmatched:x')`/`supports('anything-else')` are
  false (contracts/teams-comms-adapter.md §2, spec.md US1 Acceptance Scenario 4).
- [ ] T007 [P] [US1] Unit test in the same file: `send()` with a resolved config + successful
  `TeamsSendPort.sendMessage()` returns `{ ok: true, simulated: false, output: 'sent' }` and the
  fake `TeamsSendPort` was called with the fully-rendered text (use a fake implementing the
  `TeamsSendPort` interface, mirroring `slack-comms-adapter.spec.ts`'s fake `SlackSendPort`).
- [ ] T008 [P] [US1] Unit test: `send()` with an unresolved config (`resolveConfig` returns
  `undefined`) returns `{ ok: false, simulated: false, error: 'teams not configured for tenant' }`
  and never calls `TeamsSendPort.sendMessage()` (spec.md FR-009/FR-010 groundwork for US2, asserted
  here since it's the same code path).
- [ ] T008a [P] [US1] Unit test in the same file: `send()` with a resolved config but a *failing*
  `TeamsSendPort.sendMessage()` result (`{ ok: false, error: '...' }`, simulating a non-2xx webhook
  response) returns `{ ok: false, simulated: false, error: '...' }` — never a false `ok: true` and
  never thrown (spec.md FR-008; the one adapter-reported-failure path T007/T008 don't otherwise
  cover, since T007 is the success case and T008 is the not-configured case).
- [ ] T009 [US1] Integration test extending `apps/core-api/test/integration/comms.integration-spec.ts`
  (or a new focused `comms-teams.integration-spec.ts` alongside it): configure a tenant's Teams
  webhook + enable real egress against a fake HTTP server, draft/approve/send a `channel: 'teams'`
  message, assert the fake server received `{"text": "..."}` with the expected content and the
  API response reports `egressMode: 'real'`, `simulated: false` (quickstart.md steps 1-5).

### Implementation for User Story 1

- [ ] T010 [US1] Create `TeamsCommsAdapter` class in `libs/comms/src/teams-comms-adapter.ts`
  implementing the existing `CommsAdapter` port — `id = 'teams'`, `supports()` per research.md R2,
  `send()` per contracts/teams-comms-adapter.md §2 (resolve config → render via T003's
  `buildTeamsText` → call the injected `TeamsSendPort` → map result to `CommsAdapterResult`).
  Depends on: T001, T003, T005.
- [ ] T011 [US1] Add `teamsConfigResolver()` and `get teamsSendPort()` to
  `apps/core-api/src/integrations/integrations.service.ts`, structurally identical to the existing
  `slackConfigResolver()`/`slackSendPort` (contracts/teams-comms-adapter.md §3) — both route
  through the existing `configWithSecrets(tenantId, 'teams')` fail-closed funnel. Depends on: T001.
- [ ] T012 [US1] Add a `hasTeamsConfigured(slug): Promise<boolean>` helper to
  `IntegrationsService` (or inline the equivalent check) that resolves `configWithSecrets(tenantId,
  'teams')` and reports whether it is defined — the concrete gate `CommsService.adaptersFor()`
  will call (contracts/teams-comms-adapter.md §4). Depends on: T011.
- [ ] T013 [US1] Extend `CommsService.adaptersFor()` in `apps/core-api/src/comms/comms.service.ts`
  to additionally prepend `new TeamsCommsAdapter(this.integrations.teamsSendPort,
  this.integrations.teamsConfigResolver())` when `isRealEgress(slug)` is true AND
  `hasTeamsConfigured(slug)` is true (contracts §4) — Slack's existing registration branch is
  otherwise unchanged. Depends on: T010, T012.
- [ ] T014 [US1] Wire the paging draft path (`libs/oncall` callers / wherever a Teams-targeted
  page is drafted) to populate the same `notice`/`dashboardUrl`/`onboardingSnippet` fields
  `buildTeamsText` expects when the target channel is `'teams'` — reusing the already-composed
  message body from `buildPagingNotification`/`buildStatusUpdate` (spec.md FR-005). Depends on:
  T003.

**Checkpoint**: US1 fully functional and independently testable — real Teams delivery works
end-to-end for a configured, egress-enabled tenant.

---

## Phase 4: User Story 2 - Teams sends stay simulated until a tenant explicitly opts in (Priority: P1)

**Goal**: Every tenant that has not completed BOTH Teams preconditions gets simulation only, with
zero outbound webhook calls, across the full matrix in spec.md SC-002.

**Independent Test**: Attempt a Teams-targeted send for (a) an unconfigured tenant, (b) a
configured-but-egress-off tenant, (c) a tenant with egress on for Slack only — confirm all three
stay simulated with no HTTP call to any Teams webhook.

### Tests for User Story 2 ⚠️

- [ ] T015 [P] [US2] Unit test on `CommsService.adaptersFor()` (or the smallest testable unit
  around it — extract if needed) covering the three negative cases in spec.md US2 Acceptance
  Scenarios 1–3: Teams never configured; Teams configured but egress off; egress on for another
  provider only. Assert `TeamsCommsAdapter` is NOT in the returned adapter list in all three cases.
- [ ] T016 [P] [US2] Integration test: full send() call in each of the three negative cases above
  against a fake Teams webhook server, asserting the fake server recorded **zero** requests and the
  API response reports `egressMode: 'simulated'`.
- [ ] T017 [US2] Integration test for spec.md US2 Acceptance Scenario 4 (config removed after
  being real-egress-enabled): configure + enable real egress, confirm a real send, then remove the
  Teams configuration and confirm the very next Teams-targeted send falls back to simulation with
  no stale-webhook call.

### Implementation for User Story 2

- [ ] T018 [US2] Verify (and adjust if a gap is found by T015-T017) that `hasTeamsConfigured()`
  (T012) re-reads `configWithSecrets` fresh on every call rather than caching a stale "configured"
  result — this is what makes T017's fallback-on-removal scenario hold; no cache exists today for
  this path, but confirm and add a regression test comment referencing FR-010 if any caching is
  ever introduced nearby.
- [ ] T019 [US2] Confirm (via T015/T016) that `isRealEgress`'s existing shared-flag semantics
  (research.md R4) require the Teams-specific `hasTeamsConfigured` check as a **separate,
  additional** condition rather than being folded into `getEgressStatus`'s Slack-shaped
  `realEgressEnabled` computation — no production code change expected beyond T013's `&&`, but
  this task exists to make the "enabling egress for Slack never implicitly arms Teams" invariant
  explicit and tested (FR-009).

**Checkpoint**: US1 AND US2 both hold — real delivery works when opted in, simulation is airtight
otherwise.

---

## Phase 5: User Story 3 - Incident-derived text cannot corrupt or hijack the rendered Teams card (Priority: P2)

**Goal**: Untrusted incident text is neutralized before reaching a Teams card; fixed template text
is not altered.

**Independent Test**: Send incident text containing Teams-markdown-significant characters and
control characters through the real Teams path against a test webhook; confirm the delivered
`text` renders those sequences as inert.

### Tests for User Story 3 ⚠️

- [ ] T020 [P] [US3] Extend `libs/comms/test/teams-render.spec.ts` (T004) with the full adversarial
  set spec.md US3 names explicitly: markdown link syntax, asterisks, underscores, backticks,
  control characters, and over-length text — assert each renders as literal/escaped text with no
  live formatting surviving.
- [ ] T021 [P] [US3] Extend the `comms-teams.integration-spec.ts` (T009) with one end-to-end case
  per adversarial input from T020, sent through the real Teams path against the fake webhook,
  asserting the captured request body's `text` field matches the sanitized (not raw) form.
- [ ] T022 [US3] Integration test asserting the fixed, non-user-authored parts of a page (the
  agent-onboarding snippet) survive byte-identical through the Teams path — i.e. sanitization in
  T003 is applied selectively, not to the whole message body (spec.md US3 Acceptance Scenario 4 /
  FR-007).

### Implementation for User Story 3

- [ ] T023 [US3] Fill in the actual escaping rules inside `escapeUntrustedTeams()` (T003) to cover
  every character class T020 exercises — this is the one task in this phase expected to touch
  production code; everything else in this phase should already pass once T003/T023 are correct
  (if T020 finds a gap, fix it here, not by weakening the test).

**Checkpoint**: All three user stories independently functional; SC-003 verified.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T024 [P] Run `quickstart.md` end-to-end manually against a local mock Teams webhook and
  record the result in this feature's PR description.
- [ ] T025 [P] Update `libs/comms/src/index.ts` and any barrel/README comments that enumerate
  registered comms adapters (e.g. `comms.service.ts`'s own header comment at
  `apps/core-api/src/comms/comms.service.ts:1-8`) to mention Teams alongside Slack, matching the
  documentation discipline already present in that file.
- [ ] T026 Run the full affected test suite (`pnpm nx affected -t test`) and the new integration
  spec (`pnpm nx run core-api:test:integration -- --testPathPattern comms`) and confirm green.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: none — skipped, no new project.
- **Foundational (Phase 2)**: T001-T005. BLOCKS all user stories (US1's adapter needs the
  transport method and renderer; US3's tests need the renderer to exist even to fail meaningfully).
- **User Stories (Phase 3-5)**: all depend on Phase 2 completion.
  - US1 (T006-T014) and US2 (T015-T019) are both P1 and share `CommsService.adaptersFor()` — US2's
    tests (T015-T017) can be written in parallel with US1's implementation, but US2's own
    checkpoint depends on T013 (US1) existing first, since T013 is the only place the gate is
    written. Treat US1 as landing first in practice even though both are P1.
  - US3 (T020-T023) depends on T003's `escapeUntrustedTeams` (Phase 2) existing, and is otherwise
    independent of US1/US2's registration logic — it can proceed in parallel with US2.
- **Polish (Phase 6)**: depends on US1+US2 (MVP) at minimum; T021/T022 assume US3 tasks exist so
  full polish waits on all three stories.

### Parallel Opportunities

- T002 and T004 (Foundational tests) can run in parallel with each other, and with T001/T003 once
  each's own implementation task is in progress (write tests first, per the checklist note).
- T006, T007, T008, T008a (US1 unit tests) are independent files/cases and can run in parallel.
- T015 and T016 (US2 tests) are independent and can run in parallel; both can be written before
  US1's T013 lands (they should fail meaningfully — "no gate exists yet" — until T013 is done).
- T020 and T021 (US3 tests) can run in parallel with each other and with US2's tasks.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 2 (Foundational).
2. Complete Phase 3 (US1) — a Teams-configured, egress-enabled tenant gets real delivery.
3. **STOP and VALIDATE** via T009's integration test + quickstart.md steps 1-5.
4. This alone is deployable: a tenant that hasn't opted in still only reaches the (unmodified)
   Slack/simulation branch — US1's registration change is additive and gated by the same
   `isRealEgress` flag Slack already required, so it cannot regress an un-opted-in tenant even
   before US2's dedicated negative-path tests land. US2 and US3 harden that guarantee with
   explicit coverage and should land in the same PR given how safety-critical they are, but are
   listed separately to keep each increment's test-to-code mapping clear.

### Incremental Delivery

1. Foundational → US1 (delivery works) → US2 (safety matrix proven) → US3 (injection-hardened) →
   Polish.
2. Given US1/US2 are both P1 and share one gating function, land them together in one PR rather
   than shipping US1 alone to production — US2's tests are what prove the gate is airtight, and
   shipping without them would leave FR-002/FR-003/FR-009 unverified in CI.
