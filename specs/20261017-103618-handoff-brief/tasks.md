# Tasks: Handoff Brief

**Input**: plan.md, research.md (R1–R10, read the "Senior design review" table first), data-model.md, contracts/
**Tests**: required (Principle VII). Write each test before or alongside its code, and run it.

Format: `[ID] [P?] [Story] Description`. `[P]` means it can run in parallel with other `[P]` tasks in the same phase (different files).

## Phase 1: Foundation (blocks every story)

- [ ] T001 [P] `libs/context-frame/src/types.ts`: add `CatchUpItem`, `CatchUpSection`, `CatchUpView` (data-model.md; `incidentLabel` optional), and `FrameBrief.catchUp?: CatchUpView`. Export them from `libs/context-frame/src/index.ts`.
- [ ] T002 `libs/context-frame/src/catch-up.ts`: pure `buildCatchUp(brief, opts)` per contracts/catch-up-view.md rules 1–6.
  - Section mapping per research R2: the applied basis values are `remediation-applied-externally` and `remediation-executed`.
  - Ordering: seq desc, then `seq: -1` items, then pages.
  - Limit 5, with a `more` count, and 240-character one-line text.
  - The `external` audience drops `workingTheory`. The `room` audience adds it to Pending as `unconfirmed`.
  - `pagesIncluded = opts.pages !== undefined`, and `empty` when all three sections are empty.
  - Agent mode (`opts.compact: true`): items carry only `seq`, `kind` and `text`.
- [ ] T003 [P] `libs/context-frame/test/catch-up.spec.ts`: determinism (deep-equal twice), working theory never in Known, external has none at all, a quarantined claim (frame built with a quarantine vote) appears nowhere, truncation and `more`, seq -1 ordering, empty view, pages included or omitted.
- [ ] T004 [P] `libs/oncall/src/paging.ts`: extract `responderChannel(responder): {channel: string; kind: 'slack'|'email'} | {unreachable: true}`, mapping the `slack:unmatched:` case to unreachable. `buildPagingNotification` uses it, with no behaviour change. The existing `libs/oncall/test/paging.spec.ts` must still pass; add cases for the new function.
- [ ] T005 [P] `libs/oncall/src/catch-up-text.ts`: pure `renderCatchUpText(view, roomLink, {heading: 'handoff'|'resolve', resolution?})` per the contract rule 7, using `escapeUntrusted`. Export it. Add `libs/oncall/test/catch-up-text.spec.ts` covering identical output, no UUID, headings, "Nothing recorded yet.", "and N more in the room", and "Still open at resolution".
- [ ] T006 [P] `libs/contracts/src/dto/incidents.ts`: add `'catchup.sent'` to `SERVER_ONLY_EVENT_TYPES`, and update `libs/contracts/test/human-only-events.spec.ts`.
- [ ] T007 `libs/comms`, the gate widening (research R3):
  - `approvedEvent(..., rule?)` adds `rule` to the payload.
  - `reduceMessage` sets `approvedByRule` from a `comms.message.approved` whose `actorType === 'system'` and whose payload `rule` is set.
  - `canSend` accepts the current-version approval if `approvedByHuman`, OR `approvedByRule === 'catch-up-brief'` with a non-paging channel. The paging-channel check uses the same predicate as `isPagingChannel`.
  - Tests in `libs/comms/test/comms.spec.ts`: rule accepted; unknown rule refused; system approval without a rule refused (`approver-not-human` kept); paging channel with the rule refused; the human path unchanged.
- [ ] T008 `apps/core-api/src/comms/comms.service.ts`: add `approveByRule(slug, incidentId, messageId, version, rule: 'catch-up-brief')`. It throws `ForbiddenException` for a paging channel before writing, and otherwise appends the approved event via `IncidentsService.appendSystemEvent(..., 'oncall-service')`. Check how `CommsService.append` and `appendSystemEvent` are reached and mirror them, re-reading the timeline seq as `appendSystemEvent` requires. Unit-test it in the existing comms service spec.
- [ ] T009 [P] Config: `CATCH_UP_AUTO_SEND` (boolean, default `true`) in core-api's `AppConfigService` and env schema, following an existing boolean flag such as `SELFMON_ENABLED`. Document it in the env example file, if the repo has one.

## Phase 2: US1, shift-handoff brief (P1)

- [ ] T010 [US1] `apps/core-api/src/oncall/catch-up.service.ts`: add `CatchUpService` with `readCatchUp(slug, incidentId, audience)`.
  - It uses `RoomStateService.readFrame(slug, incidentId)` with no agent id.
  - For the room audience it adds unacknowledged pages: `OnCallService.assembleJoinState` items with `join==='not-joined'` whose responder is in `sentAtByResponder` (make that accessible if it is private).
  - It builds `incidentLabel` from the org name and incident number. Find how `IncidentReader` or `getState` gets `{org} {number}` and reuse that.
- [ ] T011 [US1] `CatchUpService.deliverPendingHandoffBriefs(slug, incidentId)` per research R4, exactly. It covers the 24 h window, the triggerKey check, the skipped reasons, the synthetic check, the kill switch, the roster lookup from the newest `oncall.schedule.resolved` by `incomingResponderId`, and unreachable before the draft.
  - The draft copies `sendEscalationPage`'s re-read/re-check/`expectedSeq` loop with `idempotencyKey = handoff:<key>:responder` and kind `catch-up-handoff`.
  - An existing draft is reconciled and not re-sent.
  - Then `approveByRule`, then one `comms.send`, then `catchup.sent` via `appendSystemEvent` (actor `oncall-service`) in a conflict-retry loop that re-checks for an existing `catchup.sent`.
  - The room link is `${webBase}/o/${slug}/incidents/${incidentId}`. Find the existing web-base config used in emails.
- [ ] T012 [US1] `oncall-handoff-sweep.service.ts`: after its existing per-incident handoff handling, call `catchUp.deliverPendingHandoffBriefs(slug, incidentId)` for every open incident it enumerates, inside try/catch with a warn log. `CatchUpService` is the LAST constructor parameter. Update `oncall-handoff-sweep.service.spec.ts` construction.
- [ ] T013 [US1] `oncall.module.ts`: register `CatchUpService`.
- [ ] T014 [US1] `apps/core-api/src/oncall/catch-up.service.spec.ts`, with mocked collaborators:
  - delivered (real), simulated, failed (one attempt only), unreachable (no draft);
  - same-person, resolved, synthetic, auto-send off and responder-not-found are each recorded once;
  - a second call is a no-op;
  - an existing draft without `catchup.sent` is reconciled, not re-sent;
  - the body contains no working theory;
  - the approval goes through `approveByRule`, never `approve`.
- [ ] T015 [US1] `libs/warroom-ui/src/warroom/messageRenderers.tsx`: a `case 'catchup.sent'` system line for the responder and channel outcomes (contracts/catchup-sent-event.md table). Add tests in `messageRenderers.test.tsx`.

## Phase 3: US2, late-join card (P2)

- [ ] T016 [US2] `oncall.controller.ts`: `@Get('catch-up')` returns `catchUp.readCatchUp(slug, incidentId, 'room')`, with the existing guard and permission decorators copied from a sibling read route (`join-states`). Add a unit or controller test.
- [ ] T017 [US2] `libs/context-frame/src/brief.ts` `assembleFrame`: set `brief.catchUp = buildCatchUp(brief, {audience: 'room', compact: true, asOf, asOfSeq, title})` with no pages and no label. Extend `libs/context-frame/test/brief.spec.ts` and confirm that existing edge tests (`apps/edge`) still pass.
- [ ] T018 [P] [US2] `libs/warroom-ui/src/api/catchUp.ts`: a fetcher using the same API client helper as the sibling oncall fetchers.
- [ ] T019 [P] [US2] `libs/warroom-ui/src/warroom/state/catchUpDismissed.ts`: try/catch `localStorage` get, set and clear, following `lib/projections/unread.ts`.
- [ ] T020 [US2] `libs/warroom-ui/src/warroom/hooks/useCatchUp.ts`: react-query keyed on `[catch-up, slug, incidentId, headSeq]`, with `enabled` while visible and `staleTime` 15 s.
- [ ] T021 [US2] `libs/warroom-ui/src/warroom/CatchUpCard.tsx`:
  - Shows Known, Tried and Pending (unconfirmed items labelled "unconfirmed"), and "as of HH:MM".
  - A dismiss control, and a compact "Catch up" control to reopen.
  - Hidden when the view is empty, the incident is not open, or an error occurs.
  - Uses the existing warroom design tokens and classes. Look at sibling cards such as `PracticeGuideCard` and the `.wr-*` CSS.
  - No em dashes in copy.
- [ ] T022 [US2] `RoomPanel.tsx`: mount `CatchUpCard` between `RoomBar` and `ChatStream`, passing slug, incidentId and the head seq from the events it holds.
- [ ] T023 [US2] Tests: `CatchUpCard.test.tsx` (renders sections, dismiss persists, reopen, hidden when empty) and a `RoomPanel.test.tsx` mount assertion.

## Phase 4: US3, resolve summary (P3)

- [ ] T024 [US3] `CatchUpService.postResolveSummary(slug, incidentId, seq)` per research R5. The room post is a `catchup.sent{room, view, reResolution}` (the first write, with a conflict loop). The channel post follows the R4 draft-keyed sequence with key `resolve:<seq>:channel`, and only when a channel is bound, the incident is not synthetic and auto-send is on.
- [ ] T025 [US3] `apps/core-api/src/oncall/catch-up-resolve.listener.ts`: modelled on `signals/incident-resolve-revocation.listener.ts`.
  - It is gated on `runsBackgroundRole('reactors')`, handles `status.changed` with `actorType !== 'system'`, and uses a tenant→slug lookup.
  - It confirms the transition with `DEFAULT_RESOLVED_STATUSES`, then calls `postResolveSummary`.
  - It swallows errors. Register it in `oncall.module.ts`.
- [ ] T026 [US3] Unit tests: one post per transition, a re-resolution is labelled, a duplicate bus delivery is a no-op, a synthetic incident gets the room post and no channel send, `mitigated` triggers it, and a system actor does not.
- [ ] T027 [US3] `messageRenderers.tsx`: the room post renders as a "Resolved: catch-up" card (or "Resolved again: catch-up") from `payload.view`, reusing `CatchUpCard`'s section rendering as a shared presentational piece. Add tests.

## Phase 5: Integration and polish

- [ ] T028 `apps/core-api/test/integration/catch-up.integration-spec.ts`, modelled on `oncall-schedule-handoff.integration-spec.ts`:
  - the GET route for a member, and the refusal for another org's member;
  - `catchup.sent` refused on the public append route;
  - a human resolve yields exactly one room `catchup.sent`, and a reopen plus re-resolve yields a second with `reResolution`;
  - seed `oncall.schedule.resolved` and an `oncall.handoff.occurred`, invoke `deliverPendingHandoffBriefs`, and assert `catchup.sent{simulated}`; calling it twice yields one.
- [ ] T029 Lint, typecheck and unit tests for every affected project (`pnpm nx affected -t lint typecheck test --base=origin/dev`). Run the integration spec alone with the heap flag.
- [ ] T030 Screenshots (operator directive): run a local core-api on a free port and web from this worktree, seed a room, and capture the catch-up card, the dismissed state and the resolve card. Save them under `specs/20261017-103618-handoff-brief/screenshots/`.
- [ ] T031 `verification.md`: what ran (with commands and results), and what could not, for example the external `landfall-cli` bridge rendering and real Slack delivery.
- [ ] T032 Mark the spec `Status` and tick this file. Draft the PR body with screenshots. File a follow-up issue for "`comms.message.approved` is postable by edge principals" (research R6).
