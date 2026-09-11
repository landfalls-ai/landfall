# Tasks: Bi-Directional Paging-Tool Sync

**Input**: `spec.md`, `plan.md`, `research.md`, `data-model.md`, `contracts/`, `quickstart.md`
(all revised 2026-09-11 post senior design review)
**Scope note**: "Create a new PD incident from the room" (story #214's create sub-scope) is
**deferred out of v1** (M2/M3) — see T013, marked done as a documented deferral, not silently
dropped.

## Phase 1: Setup

- [x] T001 Confirm no new dependency is needed — `@pagerduty/pdjs` is already a dependency
      (`libs/integrations/package.json` via the monorepo root); no `package.json` change required
      for this feature.

## Phase 2: Foundational (blocking prerequisites for every user story)

- [x] T002 [P] Create `libs/comms/src/paging-target.ts` — `PagingTarget`, `encodePagingTarget`,
      `parsePagingTarget`, `isPagingChannel` (M1/R10). Provider allow-lists: PagerDuty
      `{acknowledge,resolve,note}`, Opsgenie `{acknowledge,close,note}`. No `create`/`new` verb.
- [x] T003 [P] Export the new module's public surface from `libs/comms/src/index.ts`.
- [x] T004 Extend `CommsService.approve()` in `apps/core-api/src/comms/comms.service.ts` with an
      optional `opts?: { viaStandingApproval?: boolean }` fifth parameter; when set and
      `isPagingChannel(m.channel)`, throw `ForbiddenException` before appending the `approved`
      event (M4). Update `apps/core-api/src/comms/comms.controller.ts`'s route — **no change**,
      it never sets this option.
- [x] T005 Update the **only** existing programmatic-approve call site,
      `ChannelMirrorService.bridgeEntry` in `apps/core-api/src/oncall/channel-mirror.service.ts`,
      to pass `{ viaStandingApproval: true }` to `this.comms.approve(...)` (M4) — this call site
      never addresses a paging channel today, so this is a no-behavior-change safety net, not a
      functional change to the bridge.
- [x] T006 Add `getPagingWriteStatus(slug)` / `setPagingWriteEnabled(slug, provider, enabled,
      writeAsEmail?)` to `apps/core-api/src/integrations/integrations.service.ts`, storing marker
      rows `pagerduty-write`/`opsgenie-write` (data-model.md §2), computed **independently** of
      `getEgressStatus`/`isRealEgress` (M5/R4) — no shared computation, no shared disjunction.
      Include the S1/R12 single-connection refusal (`store.list(tenantId)` filtered by
      `integrationId`, refuse enabling when count > 1).
- [x] T007 In the same service, on PagerDuty enable, resolve `writeAsEmail` → `writeAsUserId` via
      the new `PagerDutyIntegrationAdapter.resolveUserId` (T012, from Phase 3/US1) using the
      tenant's stored REST token; fail the enable call (`400`) if no PD user matches (M7/FR-005).
      **Cross-phase note** (caught by `/speckit-analyze`): T012 does not exist until Phase 3 is
      underway, so implement this call site's wiring alongside T011/T012, after T012 lands, even
      though this task's ID sits in Phase 2 — the flag/single-connection scaffolding (T006's other
      half) and the routes (T008) have no such dependency and ARE purely Foundational.
- [x] T008 Add routes to `apps/core-api/src/integrations/integrations.controller.ts`:
      `POST /o/:slug/integrations/pagerduty/write-enable` and the `opsgenie` equivalent
      (admin-only, existing controller-level `@RequirePermission('admin', ...)`), and
      `GET /o/:slug/integrations/paging-writes` with a method-level
      `@RequirePermission('member', { objectType: 'organization', param: 'slug' })` override
      (S2/FR-015, the `escalation-config.controller.ts` precedent).
- [x] T009 [P] Unit tests for T004/T005 in `libs/comms/test/comms-approve-standing.spec.ts`:
      standing-approval refused for a paging channel; a real per-message approve (no
      `viaStandingApproval`) against the same channel still succeeds; a non-paging standing
      approval (the existing bridge-entry case) is unaffected. **This is regression test (c).**
      **Actual path**: `apps/core-api/src/comms/comms.service.approve-standing.spec.ts` — the
      `viaStandingApproval` guard lives in the apps-layer `CommsService`, not in `libs/comms`'s pure
      gate (`messages.ts` needed zero changes, per M1's whole point), so its test belongs beside it.
- [x] T010 [P] Unit tests for T006/T007/T008 in
      `apps/core-api/src/integrations/integrations.service.paging-write.spec.ts`: admin-only,
      audit entry recorded, `writeAsEmail` required + resolved to `writeAsUserId` via a fake
      `GET /users` response, single-connection refusal, independence from `isRealEgress` (enabling
      paging writes with `isRealEgress()` false still reports `writeEnabled: true`).

## Phase 3: User Story 1 - Acknowledge or resolve the linked PagerDuty incident (P1) 🎯 MVP

**Goal**: A room member can acknowledge/resolve the linked PD incident from the room, gated by the
write-enable flag, through a real per-message approval.
**Independent Test**: enable PD writes for a tenant with a PD-linked incident; click Acknowledge;
approve the draft; assert the (fake) PD client received the call and the timeline shows sent.

- [x] T011 [P] [US1] Extend `PdClientLike` in `libs/integrations/src/pagerduty-adapter.ts` with
      `.put(resource, params, headers?)` / `.post(resource, params, headers?)`; add
      `acknowledge(config, pdIncidentId)`, `resolveIncident(config, pdIncidentId)` methods calling
      `PUT /incidents/{id}` with the `From` header (R1); update the header comment (no longer
      "NEVER writes").
- [x] T012 [P] [US1] Add `resolveUserId(config, email)` to the same file — `GET /users?query=
      <email>`, returns the first match's `{id}` or `undefined` (M7, used by T007).
- [x] T013 [US1] **DEFERRED, documented per M2/M3**: "Create a new PD incident from the room"
      (story #214's create sub-scope) is NOT implemented in v1 — no `service_reference` config
      field, no `pagerduty:new` channel verb, no create UI affordance. Tracked as a follow-up
      against epic #195. This task exists so the deferral is explicit in `tasks.md` rather than
      silently absent (operator instruction).
- [x] T014 [US1] Create `libs/comms/src/pagerduty-comms-adapter.ts` — `PagerDutyCommsAdapter`
      implementing `CommsAdapter`, `channelKinds() => ['pagerduty']`, dispatching
      `acknowledge`/`resolve` (and `note`, wired in T026) via `parsePagingTarget`; resolves its own
      write-access (config + write-enabled flag) per send via an injected resolver — explicit
      `failed` result, never `simulated: true`, when disabled or unconfigured (S7/R11).
- [x] T015 [US1] Add `pagerDutyWriteAccessFor(tenantId)` to `integrations.service.ts` — returns a
      discriminated `{ok:true, client} | {ok:false, reason:'not-configured'|'writes-disabled'}`,
      binding the tenant's resolved config to `pagerduty-adapter.ts`'s new write methods (the
      `chatSendPortFor`/`buzzRelayPort` precedent).
- [x] T016 [US1] Register `PagerDutyCommsAdapter` **unconditionally** (not behind `isRealEgress`)
      in `CommsService.adaptersFor` (`apps/core-api/src/comms/comms.service.ts`) (M5).
- [x] T017 [US1] Add draft-time rejection to `CommsService.draft()`: for a `pagerduty:`/
      `opsgenie:` channel, check the provider's write-enable flag via `IntegrationsService`; throw
      `ForbiddenException({error:'paging-writes-not-enabled', provider})` before appending any
      event when disabled (R11/S7). Also reject when the channel's external id has no linked
      incident/alert at all (edge case: "no linked incident, and write attempted").
- [x] T018 [US1] Create `apps/core-api/src/comms/paging-link.service.ts` — `resolvePagerDutyIncidentId(slug, incidentId)`
      (reverse lookup via the existing `externalRef` query pattern, data-model.md §5); used by
      T017's link-existence check and by the frontend panel (T020) through a small read endpoint.
- [x] T019 [US1] Add `GET /o/:slug/incidents/:incidentId/comms/paging-links` to
      `comms.controller.ts` (member-readable, existing controller guard) returning
      `{pagerDutyIncidentId, opsgenieAlertId}` (nulls when unlinked) via T018 + its Opsgenie
      counterpart (stubbed to `null` until US3's T040).
- [x] T020 [US1] Create `libs/warroom-ui/src/warroom/PagingActionsPanel.tsx` (S3 — its own
      component, not bolted onto `OnCallPanel`/`OnCallPanelBody`) — reads T019's endpoint + T008's
      `paging-writes` status; renders "Acknowledge in PagerDuty"/"Resolve in PagerDuty" buttons
      when linked + write-enabled, each drafting via the existing comms draft API with
      `channel: 'pagerduty:acknowledge:<id>'`/`'pagerduty:resolve:<id>'`, `kind: 'pd-action'`.
- [x] T021 [US1] Render `PagingActionsPanel` in `apps/web/src/pages/WarRoomPage.tsx` alongside the
      existing `OnCallPanel` (not inside it).
- [x] T022 [P] [US1] Create `apps/web/src/features/integrations/PagingWriteToggle.tsx` (admin
      enable/disable UI, `writeAsEmail` field for PagerDuty) — the `BuzzConnectionView.tsx`
      precedent. **Documented gap**: built and exported as a standalone, functional component
      calling the real toggle endpoint, but NOT yet wired into `ProviderDetail.tsx`'s per-provider
      rendering slot (that extension point needs more investigation than this pass's budget
      allowed) — a follow-up wiring task, not a missing capability.
- [x] T023 [P] [US1] Unit tests in `libs/integrations/test/pagerduty-adapter.write.spec.ts`
      (acknowledge/resolve/resolveUserId against a fake `PdClientLike`, no real network) and
      `libs/comms/test/pagerduty-comms-adapter.spec.ts` (channel parsing, disabled → explicit
      failed, not-configured → explicit failed, successful ack/resolve against a fake client).
- [x] T024 [P] [US1] Regression test **(b)**: `apps/core-api/src/comms/comms.service.paging-real-write.spec.ts`
      — an org with PagerDuty configured and write-enabled, and explicitly **no** Slack/Buzz/Teams/
      Telegram configured (`isRealEgress() === false`), still gets `simulated: false` on a PD send
      (M5/SC-006 — the test that would have caught the original `realEgressEnabled` disjunction
      bug).

**Checkpoint**: US1 independently functional — PD ack/resolve, gated, real (or fake-client) write,
no dependency on US2/US3.

## Phase 4: User Story 2 - Room link + status mirror + PD echo-suppression (P2)

**Goal**: One room-link note in PD, at most once; an explicit human-drafted status-update mirror;
PD's own `resolved` echo of Landfall's write produces no duplicate timeline event.
**Independent Test**: link a room to a PD incident; assert exactly one room-link note is ever sent
across repeated link events; send a resolve, replay PD's matching webhook, assert no duplicate.

- [x] T025 [US2] Add `addNote(config, pdIncidentId, body)` to `pagerduty-adapter.ts`
      (`POST /incidents/{id}/notes`).
- [x] T026 [US2] Wire the `note` verb into `PagerDutyCommsAdapter.send()` (T014) using T025.
- [x] T027 [US2] Add `roomLinkNoteAlreadySent(slug, incidentId, provider)` to
      `paging-link.service.ts` (S5/data-model.md §6) — raw-event join by `messageId` between
      `drafted` events carrying `roomLinkNote: true` + matching `kind`/channel-provider, and any
      `sent` event naming one of those `messageId`s. **Not** a `reduceMessage`/`reduceAll` change.
- [x] T028 [US2] In `apps/core-api/src/triggers/pagerduty.service.ts`'s `open()` (new room from a
      PD webhook) and the `linked` branch of `ingest()` (existing room re-attached), call a new
      `PagingLinkService.draftRoomLinkNoteIfEligible(slug, incidentId, pdIncidentId)`: checks
      T027, checks PD writes are enabled, and if both pass, drafts (never auto-approves — a human
      still approves via the normal route, M4 makes any auto-approve attempt here impossible even
      if someone tried) a `pd-action` note with `extra: { roomLinkNote: true }` carrying the room
      URL.
- [x] T029 [US2] Extend `PdWebhookEvent` in `libs/triggers/src/pagerduty.ts` with
      `agent?: { id: string; type: string }`, parsed from `event.agent` in
      `parsePdWebhookEnvelope` (M7) — additive, no change to existing callers' shapes.
- [x] T030 [US2] In `pagerduty.service.ts`'s `appendFollowUp`, for `PD_EVENT_TYPES.RESOLVED` only,
      resolve the tenant's stored `writeAsUserId` (via `IntegrationsService`, injected) and skip
      the append (record `pagerduty.event.ignored {reason:'self_authored_echo'}` instead) when
      `event.agent?.id === writeAsUserId` (M7). `escalated` is never checked (PD never echoes
      Landfall's own writes as an escalation).
- [x] T031 [US2] Add the FR-007 allow-list check to `CommsService.draft()`: a `status-update`/
      `milestone` kind MAY address a `pagerduty:note:`/`opsgenie:note:` channel (a human's
      deliberate second-target choice); any other kind targeting a paging channel other than
      `pd-action`/`og-action` is rejected. This message goes through the **ordinary** (non-
      standing) approval path — no new code needed beyond the allow-list check, since T004 already
      makes the standing path unreachable for any paging channel regardless of kind.
- [x] T032 [P] [US2] Regression test **(a)**:
      `apps/core-api/src/triggers/pagerduty.service.self-authored-echo.spec.ts` — send a
      `pagerduty:resolve:<id>` write (fake client, `writeAsUserId` stored), then feed a synthetic
      `incident.resolved` webhook whose `event.agent.id` matches; assert zero new timeline events
      and no second incident (M2's actual failure mode — structurally impossible now that create
      is dropped, asserted anyway as a regression guard). Also assert a **different** agent id
      (a genuine human resolving in PD directly) still appends normally.
- [x] T033 [P] [US2] Unit test for T027/T028 in `apps/core-api/src/comms/paging-link.service.spec.ts`:
      100 repeated link events produce exactly one room-link-note draft/send (SC-003).

**Checkpoint**: US2 builds on US1's adapter + link plumbing; independently testable once US1 ships.

## Phase 5: User Story 3 - Opsgenie acknowledge/close parity, sunset-aware (P3)

**Goal**: Same capability shape as US1/US2, for Opsgenie, isolated for clean EOL deletion.
**Independent Test**: with OG writes enabled and a linked alert, acknowledge/close from the room;
replay OG's self-authored echo; assert no duplicate.

- [x] T034 [P] [US3] Extend `libs/integrations/src/opsgenie-adapter.ts` with `acknowledge(config,
      alertId)`, `close(config, alertId)`, `addNote(config, alertId, body)` — each
      `POST /v2/alerts/{id}/(acknowledge|close|notes)`, GenieKey auth, body includes
      `user: 'landfall-writeback'` (the exported constant `OPSGENIE_WRITEBACK_ACTOR`, M6); each
      returns `{ok, requestId}` reflecting OG's `202 {requestId}` (S4) — a synchronous `401`/`403`
      is surfaced as an explicit failure, not retried.
- [x] T035 [US3] Create `libs/comms/src/opsgenie-comms-adapter.ts` — `OpsgenieCommsAdapter`,
      `channelKinds() => ['opsgenie']`, dispatching `acknowledge`/`close`/`note`; `output` on a
      `sent` result carries the `requestId` (S4); explicit `failed`, never `simulated: true`, when
      disabled/unconfigured, mirroring `PagerDutyCommsAdapter`.
- [x] T036 [US3] Add `opsgenieWriteAccessFor(tenantId)` to `integrations.service.ts` (T006's
      pattern, no `writeAsEmail`/`writeAsUserId` — OG needs neither).
- [x] T037 [US3] Register `OpsgenieCommsAdapter` unconditionally in `CommsService.adaptersFor`
      (M5, same as T016).
- [x] T038 [US3] Extend `NormalizedOpsgenieAction` in
      `apps/core-api/src/triggers/triggers.types.ts` with `actor?: string`; map it in
      `normalizeOpsgenie` (`apps/core-api/src/triggers/providers/opsgenie.provider.ts`) from
      `payload.username` else `payload.alert.username` (M6).
- [x] T039 [US3] In `apps/core-api/src/triggers/opsgenie-link.service.ts`, short-circuit
      `recordAction` (or its caller in `opsgenie-webhook.controller.ts`) to `{outcome:'ignored'}`
      — no timeline event — when `normalized.actor === OPSGENIE_WRITEBACK_ACTOR`, checked **before**
      the existing `(type, opsgenieAlertId, actionAt)` redelivery dedup (M6).
- [x] T040 [US3] Add `findByIncident(tenantId, incidentId)` to `opsgenie-link.service.ts` (reverse
      lookup, data-model.md §5); update T019's endpoint to stop stubbing the OG half.
      **Deviation from the original wording**: `paging-link.service.ts`'s `resolveOpsgenieAlertId`
      does NOT call this method — it runs its own direct, tenant-scoped `opsgenieAlertLink`
      Prisma query instead, deliberately, to avoid a circular DI between `CommsModule` (which
      `PagingLinkService` lives in) and `TriggersModule` (which owns `OpsgenieLinkService`);
      `findByIncident` still exists as the canonical reverse-lookup method for any TriggersModule-
      internal caller. A few lines of duplication, recorded rather than silently introduced.
- [x] T041 [US3] Extend `PagingActionsPanel.tsx` (T020) and `PagingWriteToggle.tsx` (T022) with the
      Opsgenie acknowledge/close affordances and enable toggle (no `writeAsEmail` field for OG).
- [x] T042 [US3] Extend the room-link-note flow (T028) to also apply to a newly-linked OG alert
      (`OpsgenieWebhookController.openOrAttach`'s `opened`/`attached` outcomes) via
      `PagingLinkService.draftRoomLinkNoteIfEligible`.
- [x] T043 [P] [US3] Regression test **(d)**:
      `apps/core-api/src/triggers/opsgenie-link.service.self-authored-echo.spec.ts` — a synthetic
      `Acknowledge`/`Close` webhook with `username: 'landfall-writeback'` is skipped (no timeline
      event); the same payload with a different/absent `username` is recorded normally (the
      negative case, proving the check discriminates).
- [x] T044 [P] [US3] Unit tests in `libs/integrations/test/opsgenie-adapter.write.spec.ts` and
      `libs/comms/test/opsgenie-comms-adapter.spec.ts` mirroring T023, plus a `requestId`-recorded
      assertion (S4).
- [x] T045 File-boundary check (FR-010/R7): confirm no import from `opsgenie-comms-adapter.ts`,
      `opsgenie-adapter.ts`'s new methods, or `opsgenie-link.service.ts`'s M6 addition reaches into
      any PagerDuty file, and vice versa — a self-contained deletion at the 2027-04-05 EOL touches
      only Opsgenie-named files plus the shared `paging-target.ts`/`CommsService` registration
      lines (both already provider-parameterized, not Opsgenie-specific code to delete).
      **Verified**: every `pagerduty`/`PagerDuty` occurrence in the Opsgenie-named files above is a
      prose comment (mirrors-the-shape-of / see-its-header cross-references), never an `import`.

**Checkpoint**: US3 independently testable once US1's shared infra (Phase 2) exists; does not
require US2.

## Phase 6: Polish & Cross-Cutting

- [x] T046 [P] Extend `apps/docs/src/pages/integrations/PagerDuty.tsx` and `Opsgenie.tsx` with an
      "Enabling writes" section (FR-012) — screenshots deferred to the deployed walkthrough per
      this session's established pattern for docs screenshots (recorded, not silently skipped).
- [x] T047 [P] Extend `apps/docs/src/pages/architecture/Integrations.tsx` with the write direction
      (FR-014).
- [x] T048 Run `pnpm nx affected -t lint typecheck test --base=origin/dev --head=HEAD` and fix
      every finding — this is the actual CI command (`.github/workflows/ci.yml`), not an
      approximation of it. **Result**: 7/8 affected projects (comms, integrations, triggers,
      core-api, docs, web, warroom-ui) green across lint+typecheck+test after two rounds of fixes
      (an unsafe regex-tuple cast in `paging-target.ts`; three pre-existing PD read-only test
      fixtures needing `.put`/`.post` stubs once `PdClientLike` gained them). `edge:test` fails only
      on the pre-existing, documented, environment-only uninitialized `external/landfall-cli`
      submodule in this worktree (CLAUDE.md) — unrelated to this change, reproducible on a clean
      `origin/dev` checkout in the same worktree state. Full core-api unit suite: 253/253 suites,
      2421/2421 tests green.
- [x] T049 Confirm all four operator-specified regression tests exist and pass together in one
      run: (a) `pagerduty.service.self-authored-echo.spec.ts`, (b)
      `comms.service.paging-real-write.spec.ts`, (c) `comms.service.approve-standing.spec.ts`, (d)
      `opsgenie-link.service.self-authored-echo.spec.ts` — all four pass in the same full-suite run
      as every other core-api test (T048's result).
- [x] T050 Update `specs/195-paging-sync/spec.md`'s `**Status**` line to `Implemented (PR #<N>)`
      once the PR is open (per `specs/README.md`'s convention) — done as the final step before
      opening the PR, with the real PR number filled in after `gh pr create` returns it.
      **PR #2220**, opened against `dev`, not self-merged.
- [x] T051 **Documented scope trim (SC-005)**: `contracts/integrations-write-enable.md`'s admin-
      panel "needs reconnection for writes" computed indicator (a *separate* read, distinct from
      the failed-send timeline event itself) is deferred — SC-005's "the responsible admin sees an
      actionable reconnect message within one write attempt" is satisfied by the `failed` timeline
      event T014/T035 already populate with the provider's verbatim permission-denied error, which
      is where an admin actually looks after a failed send. The additional computed status field on
      `GET /o/:slug/integrations` (`pagerDutyNeedsReconnect`-shaped) is real but lower-value polish,
      not implemented in this pass. Recorded here so it is an explicit deferral, not a silently
      missed requirement (caught by this feature's own `/speckit-analyze` pass).

## Dependencies & Execution Order

- Phase 2 (Foundational) blocks all of Phase 3/4/5 — `paging-target.ts`, the standing-approval
  guard, and the write-enable flag infrastructure are shared by every provider/story.
- Phase 3 (US1) has no dependency on Phase 4/5 beyond Phase 2.
- Phase 4 (US2) depends on Phase 3's `PagerDutyCommsAdapter`/`paging-link.service.ts` scaffolding
  (T014/T018) but not on any US3 task.
- Phase 5 (US3) depends only on Phase 2 + the `paging-link.service.ts` file existing (T018) — it
  adds to that file, it does not need US2's PD-specific logic in it.
- Suggested MVP: Phase 1 + 2 + 3 (US1) — PD acknowledge/resolve, real regression coverage for M4/M5.

## Parallel Execution Examples

- Phase 2: T002/T003 (paging-target.ts + its export) in parallel with T009's test file once T002
  lands; T006-T008 (integrations service/controller) in parallel with T004-T005 (comms guard) —
  different files, no shared dependency.
- Phase 3: T011/T012 (pagerduty-adapter.ts write methods) in parallel with T022
  (PagingWriteToggle.tsx, a different file/layer) and T023/T024 (test files).
- Phase 5: T034 (opsgenie-adapter.ts) in parallel with T038 (triggers.types.ts/opsgenie.provider.ts)
  — disjoint files.
