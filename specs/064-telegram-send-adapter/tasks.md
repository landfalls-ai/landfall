# Tasks: Telegram Comms Adapter — Promote Verify-Only to a Real Send Path

**Input**: Design documents from `/specs/064-telegram-send-adapter/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/telegram-comms-adapter.md, quickstart.md

**Tests**: Included — same rationale as sibling story #219 (Principle VII, and this feature is
safety-load-bearing).

**Organization**: Grouped by user story from spec.md (US1/US2 both P1, US3 P3).

## Format: `[ID] [P?] [Story] Description`

## Phase 1: Setup

No new project/package is created — lands entirely inside `libs/integrations`, `libs/comms`, and
`apps/core-api`. Nothing to initialize.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The shared transport primitive every user story's adapter code calls.

**⚠️ CRITICAL**: No user story implementation can complete until this phase is complete.

- [ ] T001 Add `sendMessage(config, { text }, ctx): Promise<{ ok: boolean; error?: string }>` to
  `TelegramIntegrationAdapter` in `libs/integrations/src/telegram-adapter.ts`, POSTing
  `https://api.telegram.org/bot<botToken>/sendMessage` with `{ chat_id: config.chatId, text }`
  (no `parse_mode`) — reuses the existing `fetch` transport and response-parsing shape `verify()`
  already uses (contracts/telegram-comms-adapter.md §1, research.md R1/R5). Never throws; guards
  a missing `botToken` or `chatId` the same way `verify()` guards a missing `botToken`.
- [ ] T002 [P] Unit tests for `TelegramIntegrationAdapter.sendMessage()` in
  `libs/integrations/test/telegram-adapter.spec.ts` — covers: missing botToken, missing chatId,
  Telegram API `ok: true` response, `ok: false` response with `description`, injected-fetch
  network error.
- [ ] T003 Export `TelegramCommsAdapter` from `libs/comms/src/index.ts` (mirrors the existing
  `TeamsCommsAdapter`/`SlackCommsAdapter` exports).

**Checkpoint**: Transport primitive exists and is unit-tested. User story implementation can now
begin.

---

## Phase 3: User Story 1 - An approved page or status update is delivered to the configured Telegram chat (Priority: P1) 🎯 MVP

**Goal**: A tenant with Telegram fully configured (bot token + chat id) and real egress enabled
gets a real, content-correct Telegram message for every approved Telegram-targeted send.

**Independent Test**: Per spec.md — configure a tenant's bot token + chat id, enable real egress,
draft + approve + send a message with `channel: 'telegram'`, and confirm a real call reaches the
Telegram Bot API's `sendMessage` endpoint for the configured chat, recorded as non-simulated.

### Tests for User Story 1 ⚠️

- [ ] T004 [P] [US1] Unit test in `libs/comms/test/telegram-comms-adapter.spec.ts`:
  `supports('telegram')` is true, `supports('slack')`/`supports('teams')`/`supports('anything-else')`
  are false (spec.md US1 Acceptance Scenario 4).
- [ ] T005 [P] [US1] Unit test in the same file: `send()` with a resolved config + successful
  `TelegramSendPort.sendMessage()` returns `{ ok: true, simulated: false, output: 'sent' }` and
  the fake `TelegramSendPort` was called with the sanitized text (use a fake implementing
  `TelegramSendPort`, mirroring sibling story #219's `TeamsSendPort` fake).
- [ ] T006 [P] [US1] Unit test: `send()` with an unresolved config (`resolveConfig` returns
  `undefined`) returns `{ ok: false, simulated: false, error: 'telegram not configured for
  tenant' }` and never calls `TelegramSendPort.sendMessage()`.
- [ ] T007 [P] [US1] Unit test: `send()` with a resolved config but a failing
  `TelegramSendPort.sendMessage()` result returns `{ ok: false, simulated: false, error }` — never
  throws, never a false `ok: true` (spec.md FR-009; mirrors sibling story #219's T008a finding —
  write this one proactively rather than discovering the gap in analyze again).
- [ ] T008 [US1] Integration test extending `apps/core-api/test/integration/comms.integration-spec.ts`
  (or a new focused `comms-telegram.integration-spec.ts`): configure a tenant's bot token + chat
  id + enable real egress against a fake Telegram Bot API double, draft/approve/send a
  `channel: 'telegram'` message, assert the fake endpoint received `{"chat_id":"...","text":"..."}`
  with no `parse_mode` field, and the API response reports `egressMode: 'real'`, `simulated: false`
  (quickstart.md steps 1-5).

### Implementation for User Story 1

- [ ] T009 [US1] Create `TelegramCommsAdapter` class in `libs/comms/src/telegram-comms-adapter.ts`
  implementing `CommsAdapter` — `id = 'telegram'`, `supports()` per T004, `send()` per
  contracts/telegram-comms-adapter.md §2 (resolve config → strip control chars/cap length on
  `msg.body`, no parse-mode-specific escaping per research.md R3 → call the injected
  `TelegramSendPort` → map result). Depends on: T001, T003.
- [ ] T010 [US1] Add `telegramConfigResolver()` and `get telegramSendPort()` to
  `apps/core-api/src/integrations/integrations.service.ts`, structurally identical to the
  Teams-sibling additions (`specs/063-teams-send-adapter/contracts/teams-comms-adapter.md` §3) —
  both route through `configWithSecrets(tenantId, 'telegram')`. Depends on: T001.
- [ ] T011 [US1] Add `hasTelegramFullyConfigured(slug): Promise<boolean>` to `IntegrationsService`
  — resolves `configWithSecrets(tenantId, 'telegram')` and additionally requires the resolved
  config's `chatId` to be a non-empty string (research.md R4, contracts §3 — the one condition
  beyond the Teams pattern). Depends on: T010.
- [ ] T012 [US1] Extend `CommsService.adaptersFor()` in `apps/core-api/src/comms/comms.service.ts`
  to additionally prepend `new TelegramCommsAdapter(this.integrations.telegramSendPort,
  this.integrations.telegramConfigResolver())` when `isRealEgress(slug)` is true AND
  `hasTelegramFullyConfigured(slug)` is true (contracts §4) — the existing Slack/Teams branches
  (Teams landed via sibling story #219, expected merged or in-flight ahead of this task) are
  otherwise unchanged. Depends on: T009, T011.
- [ ] T013 [US1] Wire the paging draft path to populate the same content fields for a
  Telegram-targeted message that it already populates for Slack/Teams (incident notice, dashboard
  link, and — for a page — the agent-onboarding snippet), reusing the existing composers (spec.md
  FR-006). Depends on: T009.

**Checkpoint**: US1 fully functional and independently testable — real Telegram delivery works
end-to-end for a fully-configured, egress-enabled tenant.

---

## Phase 4: User Story 2 - Telegram sends stay simulated, and a missing chat id is reported honestly (Priority: P1)

**Goal**: Every tenant that has not completed full Telegram configuration gets simulation only,
with zero outbound Telegram API calls, and a bot-token-only tenant's state is distinguishable from
"nothing configured" (spec.md SC-002/SC-003).

**Independent Test**: Attempt a Telegram-targeted send for (a) nothing configured, (b) bot token
only, (c) fully configured but egress off, (d) egress on for Slack/Teams only — confirm all four
stay simulated with zero Telegram API calls, and confirm (b) is distinguishable from (a) via the
existing provider-listing read surface.

### Tests for User Story 2 ⚠️

- [ ] T014 [P] [US2] Unit test on `hasTelegramFullyConfigured()` (T011) covering: no config at
  all → `false`; bot token only, empty/missing `chatId` → `false`; bot token + non-empty `chatId`
  → `true`. Directly verifies the FR-004 predicate in isolation.
- [ ] T015 [P] [US2] Unit test on `CommsService.adaptersFor()` covering the full negative matrix
  from spec.md US2 Acceptance Scenarios 1-4: nothing configured; bot-token-only; fully configured
  with egress off; egress on for Slack/Teams only with Telegram untouched. Assert
  `TelegramCommsAdapter` is NOT in the returned adapter list in all four cases.
- [ ] T016 [P] [US2] Integration test: full `send()` call for each of the four negative cases
  against a fake Telegram endpoint, asserting the fake endpoint recorded **zero** requests and the
  API response reports `egressMode: 'simulated'` in every case (spec.md SC-002).
- [ ] T017 [US2] Integration test for spec.md SC-003: with a bot-token-only tenant, call
  `GET /o/:slug/integrations` (existing `listProviders()` endpoint) and assert the Telegram
  connection's `nonSecrets` has no `chatId` key — then repeat with a fully-configured tenant and
  assert `nonSecrets.chatId` is present. Confirms the two states are distinguishable via the
  existing generic read surface (research.md R4) with no new endpoint.
- [ ] T018 [US2] Integration test for spec.md US2 Acceptance Scenario 5 (chat id removed after
  being real-egress-enabled): configure + enable real egress, confirm a real send, then clear the
  chat id (or remove the whole Telegram configuration) and confirm the very next Telegram-targeted
  send falls back to simulation with no stale-value call.

### Implementation for User Story 2

- [ ] T019 [US2] Verify (and adjust if T014-T018 find a gap) that `hasTelegramFullyConfigured()`
  re-reads `configWithSecrets` fresh on every call with no in-process caching — the same
  no-caching discipline sibling story #219 made explicit for Teams (its T018), needed here for
  T018's removal-fallback scenario to hold.

**Checkpoint**: US1 AND US2 both hold — real delivery works when fully opted in, simulation (with
an honestly distinguishable bot-token-only state) is airtight otherwise.

---

## Phase 5: User Story 3 - Delivered message text cannot be reinterpreted as formatting or markup (Priority: P3)

**Goal**: Incident-derived text always renders as plain, literal Telegram text; the "no
`parse_mode`" safety guarantee cannot silently regress.

**Independent Test**: Send Telegram-markdown/HTML-significant text through the real path against a
fake Bot API double and confirm no `parse_mode` field is present in the request and the text is
delivered verbatim (literal, not reinterpreted).

### Tests for User Story 3 ⚠️

- [ ] T020 [P] [US3] Unit/integration test asserting the JSON body `TelegramCommsAdapter`/
  `TelegramIntegrationAdapter.sendMessage()` sends never contains a `parse_mode` key, for a range
  of inputs including `*bold* _em_ \`code\` <b>html</b>` (spec.md US3 Acceptance Scenario 1).
- [ ] T021 [P] [US3] A structural test (grep-based or AST-based, matching the discipline of other
  structural guards in this codebase — e.g. feature 046's shared-credential guard) that fails if
  `parse_mode` is ever added to the Telegram send call site without an accompanying
  escaping-strategy reference in the same diff (spec.md FR-007/US3 Acceptance Scenario 2) — a
  tripwire, not a behavior test.
- [ ] T022 [P] [US3] Unit test: untrusted text longer than Telegram's practical message-length
  limit is truncated before sending, rather than causing the API call to fail (spec.md US3
  Acceptance Scenario 3).
- [ ] T023 [US3] Integration test asserting the fixed, non-user-authored parts of a page (the
  agent-onboarding snippet) survive byte-identical through the Telegram path (spec.md US3
  Acceptance Scenario 4).

### Implementation for User Story 3

- [ ] T024 [US3] Implement the control-character-stripping + length cap inside
  `TelegramCommsAdapter.send()` (T009) that T020/T022 exercise — reusing
  `libs/oncall/src/paging.ts#escapeUntrusted`'s stripping/capping behavior directly rather than
  writing a second copy (research.md R3 — no new escaper file needed for Telegram).

**Checkpoint**: All three user stories independently functional; SC-004 verified.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T025 [P] Run `quickstart.md` end-to-end manually against a local mock Telegram Bot API and
  record the result in this feature's PR description.
- [ ] T026 [P] Update `comms.service.ts`'s header comment (already touched once by sibling story
  #219 to mention Teams) to also mention Telegram alongside Slack/Teams.
- [ ] T027 Run the full affected test suite (`pnpm nx affected -t test`) and the new integration
  spec (`pnpm nx run core-api:test:integration -- --testPathPattern comms`) and confirm green.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: none — skipped, no new project.
- **Foundational (Phase 2)**: T001-T003. BLOCKS all user stories.
- **User Stories (Phase 3-5)**: all depend on Phase 2 completion.
  - US1 (T004-T013) and US2 (T014-T019) are both P1 and share `CommsService.adaptersFor()` and
    `hasTelegramFullyConfigured()` — same relationship as sibling story #219's US1/US2. Treat US1
    as landing first in practice; US2's own checkpoint depends on T011/T012 (US1) existing.
  - US3 (T020-T024) depends on T009 (the adapter itself) existing but is otherwise independent of
    US2's registration-gating logic — can proceed in parallel with US2.
- **Polish (Phase 6)**: depends on US1+US2 (MVP) at minimum; full polish waits on all three.

### Note on relationship to sibling story #219 (Teams)

This feature assumes `CommsService.adaptersFor()` already carries the Teams branch sibling story
#219 introduced (T012 above extends it further, not from a clean base). If #219 has not yet
merged when this feature is implemented, T012's diff should apply cleanly as an independent `if`
block regardless of merge order — both branches are structurally parallel and neither depends on
the other's registration outcome, only on the same `isRealEgress(slug)` check.

### Parallel Opportunities

- T002 (Foundational tests) can run in parallel with T001's implementation (write tests first).
- T004, T005, T006, T007 (US1 unit tests) are independent and can run in parallel.
- T014, T015, T016 (US2 tests) are independent and can run in parallel; can be written before
  US1's T012 lands (should fail meaningfully — "no gate exists yet" — until T012 is done).
- T020, T021, T022 (US3 tests) can run in parallel with each other and with US2's tasks.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 2 (Foundational).
2. Complete Phase 3 (US1) — a fully-configured, egress-enabled tenant gets real delivery.
3. **STOP and VALIDATE** via T008's integration test + quickstart.md steps 1-5.
4. As with sibling story #219: US1's registration change is additive and gated by the same
   `isRealEgress` + `hasTelegramFullyConfigured` conditions, so it cannot regress an un-opted-in
   tenant even before US2's dedicated negative-path tests land — but US1/US2 should still land
   together in one PR given how safety-critical the gating is (US2's tests are what prove FR-002/
   FR-003/FR-004 hold, not just "look" like they hold).

### Incremental Delivery

1. Foundational → US1 (delivery works) → US2 (safety matrix + honest not-configured state proven)
   → US3 (formatting-injection tripwire in place) → Polish.
