# Research: Handoff Brief

Verified against `origin/dev` at `86378645`. Revised after the senior design review (below). Where a decision changed, the text here is the current one.

## R1. Where the server code lives

**Decision**: `OnCallModule` (`apps/core-api/src/oncall/`).

**Rationale**:
- It already imports `EdgeModule` (`RoomStateService.readFrame`), `CommsModule` and `IncidentsModule`.
- It owns the handoff sweep, `assembleJoinState` (`oncall.service.ts:537-571`) and the channel-mirror binding.

**Alternatives**:
- A new module: a cycle with `OnCallModule`.
- `IncidentsModule`: it is imported by `OnCallModule`.

## R2. Content source and section mapping

**Decision**: call `RoomStateService.readFrame(slug, incidentId)` with no agent id. With no viewer it is unnarrowed and records nothing (`room-state.port.ts:331,381`). A new pure `buildCatchUp(brief, opts)` in `libs/context-frame/src/catch-up.ts` folds it.

| Section | Built from |
|---|---|
| Known | `brief.established` |
| Tried | `brief.disproved`, plus `brief.open` items with basis `remediation-applied-externally` (or the historical `remediation-executed`) |
| Pending | the rest of `brief.open`, plus `brief.awaitingDecision`, plus pages not yet acknowledged (server-supplied), plus `brief.workingTheory` (room audience only, kind `unconfirmed`) |

**Unacknowledged pages**: `assembleJoinState()` items with `join === 'not-joined'` whose responder is in `sentAtByResponder`. A responder who was never paged is not an unacknowledged page (review finding 5).

**Ordering**: newest first by `seq`. Remediation items carry `seq: -1` (`brief.ts:416-421`); they are ordered after seq-bearing items and before page items.

**Alternatives**: the manager brief. It is shaped for managers and has no ruled-out section.

## R3. Authority for the automatic send (review finding 4)

**Decision**: an honest system approval, accepted by the gate for one named rule.
- `libs/comms`: `approvedEvent` gains an optional `rule`. `reduceMessage` sets `approvedByRule = payload.rule` when the approval's `actorType === 'system'`. `canSend` accepts an approval for the current version when `approvedByHuman`, OR when `approvedByRule === 'catch-up-brief'` and the channel is not a paging channel (`isPagingChannel`).
- `CommsService.approveByRule(slug, incidentId, messageId, version, rule)` appends through `incidents.appendSystemEvent(..., 'oncall-service')`. The record is `actorType: 'system'`, never a human impostor. It refuses a paging channel before writing.
- The constitution records this as an ACCEPTED DEVIATION from Principle V (v2.3.1).

**Rationale**: `CommsService.approve` appends through `appendEvent`, which hardcodes `actorType: 'human'` (`incidents.service.ts:434`). Using it with author `oncall-service` would pass the gate only by forging a human approval. The two existing automated senders approve as a real admin (`approval.approvedByUserId`). This feature has no such person: the operator chose automatic sends. So the gate is widened explicitly, by name, with tests.

**Alternatives**:
- 056's standing approval: it is bound to the escalation policy version.
- An admin opt-in: contradicts "automatic".
- A parallel sender: breaks the one gate.

## R4. Handoff trigger and delivery (review findings 1, 2, 3, 8, 10, 17)

**Decision**: `OnCallHandoffSweepService` calls `CatchUpService.deliverPendingHandoffBriefs(slug, incidentId)` for every open incident it already enumerates, after its own handoff check. It is wrapped in try/catch so a brief failure never breaks the sweep. `CatchUpService` is the last constructor parameter (finding 20).

`deliverPendingHandoffBriefs`:
1. Reads the timeline.
2. Takes `oncall.handoff.occurred` events from the last 24 h that have no `catchup.sent` with `triggerKey = handoff:<idempotencyKey>`. This turns `recorded: true` into a fast path, not the only path, so a crash between recording the handoff and sending is recovered on the next tick.
3. For each such event:
   - **Same person** (`outgoingResponderId === incomingResponderId`): record `catchup.sent{skipped, reason: 'same-person'}`.
   - **Incident not open** (`OnCallService.isOpen`): record `skipped, reason: 'resolved'`.
   - **Synthetic** (`isSyntheticTimeline`): record `skipped-synthetic`.
   - **Kill switch** (`CATCH_UP_AUTO_SEND=false`): record `skipped, reason: 'auto-send-off'`.
   - **Look up the incoming responder** from the newest `oncall.schedule.resolved` on the timeline (`toResponder`, `libs/oncall/src/schedule.ts:27-43`), by `incomingResponderId`. If not found: `skipped, reason: 'responder-not-found'`.
   - **Pick the channel** with the extracted `responderChannel(responder)` (`libs/oncall/src/paging.ts:106-111`). The `slack:unmatched:` sentinel means `unreachable`, recorded before any draft (finding 10).
   - **Draft** with `idempotencyKey = handoff:<key>:responder`, copying `sendEscalationPage`'s loop exactly (`oncall.service.ts:854-893`): re-read, re-check the key, append with `expectedSeq`, retry on conflict. If a draft with that key already exists (a crash after the draft), do not send. Reconcile instead: derive the outcome from that message's comms state (sent → delivered or simulated, failed → failed, neither → `failed, reason: 'interrupted'`) and record `catchup.sent` once.
   - **Approve and send**: `approveByRule`, then `comms.send`, one attempt only (finding 1). Then record `catchup.sent` with outcome `delivered` (sent, not simulated), `simulated` or `failed`.
4. The body comes from `renderCatchUpText` in `libs/oncall` (finding 19). It links the plain room URL `{WEB_BASE}/o/:slug/incidents/:id`. No share ticket is minted (finding 8).

**Latency**: a 10-minute sweep, so SC-001 allows 15 minutes.

## R5. Resolve trigger (review findings 3, 9, 12, 13)

**Decision**: `CatchUpResolveListener` subscribes to `INCIDENT_SUBJECT` in `onModuleInit`, gated by `runsBackgroundRole('reactors')`. It follows `incident-resolve-revocation.listener.ts:34-74`, and gets the slug through a `slugForTenant` lookup (`org-memory-extraction.service.ts:110` pattern). On `status.changed` with `actorType !== 'system'` it:
1. re-reads the timeline;
2. confirms the transition (status before this seq not resolved, status at it resolved), using the 5-status `DEFAULT_RESOLVED_STATUSES` (the resolve-email precedent; `isResolvedStatus` is module-private, so the feature uses the exported list);
3. calls `postResolveSummary(slug, incidentId, seq)`.

`postResolveSummary`:
- **Room post**: if no `catchup.sent{triggerKey: resolve:<seq>, destination: room}` exists, append it with the room-audience view and `reResolution` (an earlier resolve transition exists). The append is the first write, under the `(incidentId, seq)` conflict loop. This happens for synthetic incidents too (finding 9).
- **Channel post**: if a mirrored channel is bound (`projectChannelMirror`), the incident is not synthetic and auto-send is on, follow the R4 draft-keyed sequence with `idempotencyKey = resolve:<seq>:channel`, the external-audience text, and the "Still open at resolution" heading. Every replica running `reactors` receives every event (`nats-event-bus.ts:143-160`), which is exactly why dedup keys on the draft.

**Vocabulary**: the room card and the agent copy use `readFrame`'s `incidentOpen` (resolved/closed). The resolve summary fires on the 5-status set. A `mitigated` incident therefore gets a resolve summary while the sweep still treats it as open. That is accepted and tested: "mitigated" is a resolution for summary purposes, and further handoff briefs keep going while responders are still on it.

**Known limitation**: a resolve that lands while no reactor is subscribed posts no summary (bus delivery is at-most-once). The channel mirror and org memory accept the same. Recorded.

## R6. Event type and forgery

**Decision**: `catchup.sent` goes in `SERVER_ONLY_EVENT_TYPES`, with the enumerating test updated, and is written via `appendSystemEvent`. The generic controller is the only free-form append path (review finding 14).

**Follow-up (not this feature)**: `comms.message.approved` is postable by an edge principal through the public route. File an issue.

## R7. Late-join card (review findings 11, 18)

**Decision**:
- **Route**: `GET /o/:slug/incidents/:incidentId/oncall/catch-up` on `OnCallController`'s guards. An incident-scoped guest passes `member` and sees the card too, which is fine for a read-only projection.
- **Query**: `useCatchUp` is keyed on the head `seq` of the events `RoomPanel` already holds, with `enabled` only while the card is not dismissed (or was just reopened), and `staleTime: 15_000`.
- **Card**: `CatchUpCard` sits between `RoomBar` and `ChatStream`. It is hidden when `view.empty` or the incident is not open, and it swallows errors silently.
- **Dismissal**: `localStorage` `landfall.warroom.catchUpDismissed.<incidentId>`, try/catch wrapped, following the existing `lastSeen` pattern.

## R8. Agent copy (review findings 6, 15)

**Decision**: `assembleFrame` adds `brief.catchUp` with `audience: 'room'` and `pagesIncluded: false`. `incidentLabel` is optional in `CatchUpView`, and the agent copy omits it: `assembleFrame` has no org name or number, and the agent already has the incident in the frame. To keep the payload small, the agent copy's items carry only `seq`, `kind` and `text`.

It reaches agents through `get_brief`, which passes `brief` through verbatim. The external CLI bridge mode is unverified (uninitialised submodule), and this is recorded in `verification.md`.

## R9. External message format

**Decision**: `renderCatchUpText` lives in `libs/oncall`, which already has `escapeUntrusted`. It produces plain text with fixed headings, 5 items per section, "and N more in the room", and the room URL. The external audience drops working theories.

## R10. Kill switch

**Decision**: env `CATCH_UP_AUTO_SEND` (default `true`) via `AppConfigService`. When `false`, no automatic external send happens: handoff briefs record `skipped: auto-send-off`, and the channel summary is not drafted. The room card and the resolve room post are unaffected.

**Rationale**: default ON, because the operator asked for automatic. Real delivery is already gated by each org's own real-egress opt-in (`comms.service.ts:130-170`), so a fresh org's first output is simulated anyway.

## Senior design review

Run 2026-10-17 by a more capable model than the plan's author, read-only against `86378645`. It produced 22 findings: 6 MUST-FIX, 6 SHOULD-FIX, 10 NOTE. All are resolved in this revision:

| # | Finding | Resolution |
|---|---|---|
| 1 | A failed message cannot be retried on the same id | One attempt (R4) |
| 2 | A crash after the handoff record loses the brief | Backlog delivery every tick (R4) |
| 3 | Dedup keyed after the send | Draft-keyed, `sendEscalationPage` loop (R4, R5) |
| 4 | System approval passed only by being stamped human | Honest system approval plus a named-rule gate (R3) |
| 5 | Unacknowledged-page signal | `assembleJoinState` + `sentAtByResponder` (R2) |
| 6 | No incident label in `assembleFrame` | Optional in the agent copy (R8) |
| 7 | Principle V record | Constitution v2.3.1 deviation entry and a kill switch (R10) |
| 8 | Share ticket with no issuer | Plain room URL (R4) |
| 9 | Synthetic rooms lost the resolve card | Room post always (R5, FR-011) |
| 10 | Unreachable must be decided before drafting | R4 |
| 11 | Per-event refetch cost | Head-seq key, enabled only while visible, staleTime (R7) |
| 12 | Resolved vocabulary | Stated per trigger, `mitigated` tested (R5) |
| 13–22 | Notes | slug lookup and human-only gate (R5); forgery (R6); additive frame (R8); seq -1 ordering (R2); skipped records (R4); guests (R7); renderer in `libs/oncall` (R9); constructor order (R4); screenshots plus `verification.md` (plan); SC-005 reworded (spec) |
