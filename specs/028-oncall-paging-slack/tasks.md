# Tasks: On-Call Paging + Slack Incident Room Mirror + On-Call Presence

**Feature**: `028-oncall-paging-slack` | **Spec**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

## Format: `[ID] [P?] [Story] Description`
- **[P]** = parallelizable (different files, no dependency on an incomplete task)
- **[Story]** = US1 (page the right responder) / US2 (auto-mirrored Slack channel) / US3 (joined-vs-not status page) / US4 (admin real-egress enablement)
- Tests requested (Principle VII): pure-lib gate tests + adapter contract tests (fixtures, no real API) + a Testcontainers integration test.

## Path Conventions
- Pure lib: `libs/oncall/src/*`, tests `libs/oncall/test/*`
- Provider adapters: `libs/integrations/src/*`, tests `libs/integrations/test/*`
- Egress bridge: `libs/comms/src/*`, tests `libs/comms/test/*`
- Backend wiring: `apps/core-api/src/oncall/*`, plus `apps/core-api/src/comms/*`
- Web: `apps/web/src/*`
- Integration test: `apps/core-api/test/integration/*`

---

## Phase 1: Setup (Shared Infrastructure)

- [X] T001 Scaffold the `libs/oncall` Nx library (`package.json`, `tsconfig.json`/`tsconfig.lib.json`/`tsconfig.spec.json`, `jest.config.ts`, `project.json`, `src/index.ts`) mirroring `libs/scribe`/`libs/edge-consolidation`.
- [X] T002 [P] Register `@landfall/oncall` in the workspace `tsconfig.base.json` `paths` so core-api can import it.

## Phase 2: Foundational (Blocking Prerequisites)

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [X] T003 Define `libs/oncall/src/types.ts`: `OnCallRole`, `ResolutionOutcome`, `JoinStatus`, `SlackReachable`, `OnCallResponder`, `OnCallResolution`, `PagingNotification`, `ChannelMirrorState`, `JoinState`, `PagingInput`, `OutboundDraftInput` (maps onto the feature-009 draft input), and the minimal `OnCallEvent`/`PresenceEntry`/`InvestigationStatus` shapes the projections read (reuse the edge-consolidation + status-widget shapes).
- [X] T004 Define `libs/oncall/src/events.ts`: `ONCALL_EVENT_TYPES` (`resolved`/`channelBound`/`channelMirrored`) + `resolvedEvent()`, `channelBoundEvent()`, `channelMirroredEvent()` builders + `isOnCallEvent()` guard, per contracts §4.
- [X] T005 Export the public surface in `libs/oncall/src/index.ts` per contracts §1.

**Checkpoint**: Types + event helpers compile; other libs can import `@landfall/oncall`.

## Phase 3: User Story 1 - Page the right on-call responder (Priority: P1) 🎯 MVP

**Goal**: Resolve current on-call from PagerDuty and draft a targeted Slack page with a dashboard link + agent-onboarding snippet, propose-only (approval-gated), idempotent, simulation by default.

**Independent Test**: Open an incident for a service with a PagerDuty schedule → roster resolves (or honest `no-oncall`/`lookup-failed`) → one draft page per responder containing notice + dashboard link + onboarding snippet → send is simulated until approved AND real egress enabled.

### Tests for User Story 1 ⚠️ (write first, must fail)
- [X] T006 [P] [US1] `libs/oncall/test/roster.spec.ts`: `projectRoster([])`→`no-oncall`; two `oncall.resolved`→later wins + history kept; `lookup-failed`→empty roster, provenance preserved, no fabrication (FR-002/SC-001).
- [X] T007 [P] [US1] `libs/oncall/test/paging.spec.ts`: `pagingIdempotencyKey` deterministic + unique per `{incident,responder,resolutionSeq}` (FR-013/SC-007); `buildPagingNotification` output contains notice + dashboard link + onboarding snippet (SC-003) and escapes untrusted notice text + never interpolates user text into the fixed snippet (FR-007/FR-014).
- [X] T008 [P] [US1] `libs/integrations/test/pagerduty-oncall.contract-spec.ts`: `readOnCall` maps a recorded `GET /oncalls` fixture → responders (id/name/email/role/policy); empty fixture → `outcome:'no-oncall'`; error fixture → surfaced failure (no real API).
- [X] T009 [P] [US1] `libs/integrations/test/slack-send.contract-spec.ts`: `lookupUserByEmail` matched/`unmatched`; `sendMessage` posts vs `chat.update` when `updateRef` given; descriptors expose NO secrets (018 invariant).

### Implementation for User Story 1
- [X] T010 [US1] Implement `libs/oncall/src/roster.ts` `projectRoster()` (latest resolution wins, honest empty/failed, history) — pure & total.
- [X] T011 [US1] Implement `libs/oncall/src/paging.ts` `pagingIdempotencyKey()` + `buildPagingNotification()` (→ 009 draft input, kind:`page`, escaped notice, fixed onboarding snippet).
- [X] T012 [US1] Extend `libs/integrations/src/pagerduty-adapter.ts`: add the `oncall-read` capability + `readOnCall(config, {escalationPolicyIds|serviceIds}, ctx)` (GET /oncalls; read-only; vault-held token).
- [X] T013 [US1] Extend `libs/integrations/src/slack-adapter.ts`: `lookupUserByEmail`, `sendMessage` (+`chat.update`), `ensureIncidentChannel` under the `chat` capability (vault-held creds; no secret leakage).
- [X] T014 [US1] Add `libs/comms/src/slack-comms-adapter.ts` `SlackCommsAdapter implements CommsAdapter` bridging `SlackIntegrationAdapter.sendMessage` into the 009 egress gate (tenant-scoped via `ctx.tenantId`).
- [X] T015 [US1] Create `apps/core-api/src/oncall/oncall.module.ts` + `oncall.service.ts`: `resolveOnCall()` (calls PagerDuty adapter, appends `oncall.resolved` with provenance via optimistic-concurrency append) and `pageResponders()` (drafts a page per still-unpaged responder via `CommsService.draft`, idempotent by key — check timeline first).
- [X] T016 [US1] Add `apps/core-api/src/oncall/oncall.controller.ts` routes `POST /oncall/resolve`, `GET /oncall`, `POST /oncall/page` (incident-scoped, tenant-isolated guards). Approve/send reuse the existing 009 comms endpoints.
- [X] T017 [US1] Wire the dashboard link + onboarding snippet in `oncall.service.ts` by calling `EdgeShareService.mint(...)` (fixed onboarding block; no user text interpolated) (FR-006/FR-007).
- [X] T018 [US1] In `apps/core-api/src/comms/comms.service.ts`, register `SlackCommsAdapter` ahead of `SimulationCommsAdapter` ONLY when the tenant has Slack creds configured + real egress enabled (018 config-store lookup); otherwise simulation stays the sole adapter (FR-005).

**Checkpoint**: On-call resolves (honest when empty/failed); a targeted, idempotent page is drafted per responder with all three elements; sends are simulated until approved AND real egress enabled.

## Phase 4: User Story 2 - Auto-mirrored dedicated Slack channel (Priority: P1)

**Goal**: Bind a dedicated channel to the incident and keep it in sync with the live investigation status while OPEN (refresh in place, de-duped), freezing on close — all through the gated egress.

**Independent Test**: Ensure the channel → status changes (finding/hypothesis/proposal) → channel status refreshes within ~10s in place; unchanged status doesn't re-post; close → freezes; simulation when egress disabled.

### Tests for User Story 2 ⚠️
- [X] T019 [P] [US2] `libs/oncall/test/channel-mirror.spec.ts`: `buildChannelStatus(status, joins)` renders phase/findings/hypothesis/proposal + who's-joined; `statusHash` stable; `shouldRefresh` false on unchanged content, true on change (FR-010).
- [X] T020 [P] [US2] `libs/oncall/test/channel-events.spec.ts`: `channelBoundEvent`/`channelMirroredEvent` payload shape; projecting bound+mirrored → `ChannelMirrorState` (channelRef, lastStatusHash, pinnedMessageRef, frozen).

### Implementation for User Story 2
- [X] T021 [US2] Implement `libs/oncall/src/channel-mirror.ts` `buildChannelStatus()` + `statusHash()` + `shouldRefresh()` and the `ChannelMirrorState` projection.
- [X] T022 [US2] Add `ensureChannel()` to `oncall.service.ts` (call `SlackIntegrationAdapter.ensureIncidentChannel` when real egress enabled, else a simulated channel ref; append `oncall.channel.bound`) + route `POST /oncall/channel/ensure` in the controller.
- [X] T023 [US2] Add `apps/core-api/src/oncall/channel-mirror.service.ts` (`OnModuleInit`): subscribe to the incident-event subject (same bus the chat reactor uses); on a material status change while OPEN, `buildChannelStatus` → if `shouldRefresh`, draft a gated channel update, and on send call Slack `chat.update` on the pinned message + append `oncall.channel.mirrored`; freeze when the incident is not OPEN (FR-009/FR-010).
- [X] T024 [US2] Guard loop-safety in `channel-mirror.service.ts`: mirroring is driven by incident *state* only; agent/system-authored chatter never triggers a post (consistent with 026); rate-limit redundant refreshes.

**Checkpoint**: A dedicated channel is bound and auto-mirrors the live status in place, de-duped, gated, and freezes on close.

## Phase 5: User Story 3 - Joined-vs-not-joined status page (Priority: P2)

**Goal**: The live status page lists on-call responders with a joined/joined-left/not-joined indicator, updating within seconds as presence changes.

**Independent Test**: With a roster + live presence, the status page shows each responder's join state; it flips to joined-present within ~5s when they enter and joined-left when they leave; non-roster participants aren't labeled on-call.

### Tests for User Story 3 ⚠️
- [X] T025 [P] [US3] `libs/oncall/test/join-state.spec.ts`: `joinStates(roster, presence)` → absent→`not-joined`, present→`joined-present`, left→`joined-left`; a present non-roster participant produces no on-call join-state (US3 AC4); display name + `initialsOf` used, never a raw id (FR-011).

### Implementation for User Story 3
- [X] T026 [US3] Implement `libs/oncall/src/join-state.ts` `joinStates()` (roster ⨝ `projectPresence`, by resolved human identity).
- [X] T027 [US3] Add `apps/core-api/src/oncall/oncall-presence.ts` helper + route `GET /oncall/join-states` in the controller returning `joinStates(projectRoster(...), projectPresence(...))` (incident-scoped, tenant-isolated).
- [X] T028 [P] [US3] Web: add the on-call panel to the status page in `apps/web/src/` — per-responder joined/joined-left/not-joined badge + initials, distinct from general presence; reuse the live-status refresh plumbing (per-viewer, multi-instance) so it updates within ~5s.

**Checkpoint**: The status page accurately shows who is on-call and whether each has joined, live.

## Phase 6: User Story 4 - Admin enables real Slack/PagerDuty egress (Priority: P3)

**Goal**: Make real egress a human, admin-only, audited, per-tenant enablement against the 018 vault — off by default, with simulation otherwise. (Mostly reuse of the 018 wizard + config-store; this phase wires egress-mode selection + audit + failure surfacing.)

**Independent Test**: No creds → all simulation. Configure creds + enable → same flows go real for that tenant only; enable/disable is audited admin-only; creds never returned by any API; a provider failure is recorded and surfaced.

### Tests for User Story 4 ⚠️
- [X] T029 [P] [US4] `apps/core-api/test/integration/oncall-egress-mode.integration-spec.ts` (Testcontainers): no config → `egressMode:'simulated'`; config + enabled → `egressMode:'real'` adapter selected for that tenant only; a failing send records `comms.message.failed` and does not fall back to another tenant (FR-018); descriptors/read APIs expose no secret (SC-009).

### Implementation for User Story 4
- [X] T030 [US4] Ensure `oncall.service.ts`/`comms.service.ts` read the per-tenant 018 config-store to select the egress mode; stamp `egressMode` on the send result + `oncall.channel.mirrored`; surface `unmatched`/failed sends explicitly (FR-005/FR-016/FR-018).
- [X] T031 [US4] Confirm enable/disable real egress emits an audited admin-only event (reuse the 018 config/audit path) and add a web affordance/link from the on-call panel to the Integrations wizard (no new credential endpoint).

**Checkpoint**: Default-deny egress verified; real egress is a per-tenant, audited admin toggle; credentials never exposed.

## Phase 7: Polish & Cross-Cutting

- [X] T032 [P] Update the postmortem/scribe draft (feature 008) to include the on-call roster + who-joined and the paging/channel-mirror ledger, so the postmortem records who was paged and who engaged.
- [X] T033 [P] Docs: note the on-call resolution, paging, dedicated channel mirror, `GET /oncall*` routes, and the "going real" admin flow in `EDGE_AGENT_INTEGRATION.md`/README; add config flags if needed (default: simulation).
- [X] T034 [P] Full integration spec `apps/core-api/test/integration/oncall-paging-slack.integration-spec.ts`: resolve → draft pages (idempotent) → approve/send (simulated) → ensure channel → mirror refresh + freeze on close → join-state flips with presence.
- [X] T035 Run `pnpm nx test oncall` + `pnpm nx test integrations` + the integration specs + `pnpm lint`/`typecheck`; mark tasks complete.

---

## Dependencies & order
- Setup (T001–T002) → Foundational (T003–T005) → US1 (T006–T018) → US2 (T019–T024) → US3 (T025–T028) → US4 (T029–T031) → Polish (T032–T035).
- US1 is the MVP and independently testable. US2 depends on the channel-ensure + status projection (its own files, but reuses US1's `oncall.service.ts`). US3 depends only on a roster existing (US1) + presence. US4 hardens egress-mode selection introduced in US1's T018/T014.
- `[P]` tasks touch distinct files (separate test files, web vs backend, docs).

## Parallel opportunities
- T002 ∥ (after T001). Test files T006/T007/T008/T009, T019/T020, T025 are `[P]` among themselves (distinct files) and precede their impl. T028 (web) ∥ backend US3 tasks. T032/T033/T034 ∥ in polish.
- Within US1, the pure-lib impl (T010/T011) ∥ the adapter impl (T012/T013) — different libs — but both precede the core-api wiring (T015–T018).

## MVP scope
US1 alone (through T018) delivers the headline value: the right on-call person is reached on Slack with a dashboard link + an agent-onboarding snippet, approval-gated and simulated-by-default. US2 adds the auto-mirrored channel; US3 adds joined-vs-not visibility; US4 turns on real providers when a human is ready.
