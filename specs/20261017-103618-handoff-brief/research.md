# Research: Handoff Brief

All findings were verified against `origin/dev` at `86378645`.

## R1. Where the server code lives

**Decision**: everything goes in `OnCallModule` (`apps/core-api/src/oncall/`).

**Rationale**: `OnCallModule` already imports `EdgeModule` (`RoomStateService.readFrame`), `CommsModule` and `IncidentsModule`. It also owns the handoff sweep (`oncall-handoff-sweep.service.ts`), join states (`OnCallService.getJoinStates`, `oncall.service.ts:512`) and the channel-mirror binding (`ChatBridgeBindingService.findForIncident`, `projectChannelMirror`).

**Alternatives**:
- A new `CatchUpModule`: the sweep would have to call into it, and it would have to import `OnCallModule`, which is a cycle.
- Putting it in `IncidentsModule` next to the resolve email (`incidents.service.ts:566-573`): `IncidentsModule` cannot import `OnCallModule` (it is imported by it).

## R2. The content source

**Decision**: call `RoomStateService.readFrame(slug, incidentId)` with no `agentInstanceId`, then fold `frame.brief` with a new pure `buildCatchUp`.

**Rationale**: without a viewer the frame is not narrowed and records no pull (`room-state.port.ts:331,381`). `assembleFrame` already does the following:
- excludes quarantined claims inside `classifyClaim`;
- folds `disproved` from `line.ruled_out` plus the ❌ reaction (`brief.ts:364-401`);
- puts remediation suggestions in `open` with `basis` `remediation-proposed` or `remediation-applied-externally` (`brief.ts:406-413`).

Section mapping (contract in `contracts/catch-up-view.md`):

| Section | Built from |
|---|---|
| Known | `brief.established` |
| Tried | `brief.disproved`, plus `brief.open` items whose basis is `remediation-applied-externally` |
| Pending | `brief.open` minus applied, plus `brief.awaitingDecision`, plus pages not yet acknowledged (when supplied), plus `brief.workingTheory` (room audience only, labelled unconfirmed) |

Unacknowledged pages come from `getJoinStates` items whose `join === 'not-joined'` and that were paged. They are passed into `buildCatchUp` by the server. `assembleFrame` cannot read them, because `EdgeModule` cannot import `OnCallModule`. So the agent's `brief.catchUp` omits pages and sets `pagesIncluded: false` (FR-015).

**Alternatives**: the manager brief (`libs/mcp-gateway/src/brief.ts` `buildManagerBrief`). It is shaped for a manager's assistant (impact, ownership, stakeholder update), not for a responder, and it has no ruled-out section.

## R3. Authority for an automatic send

**Decision**: add `opts.viaRuleException?: 'catch-up-brief'` to `CommsService.approve`.
- It refuses paging channels exactly like `viaStandingApproval` (`comms.service.ts:409-411`).
- It records the approval with author `oncall-service` and an `exception: 'catch-up-brief'` field on the `comms.message.approved` payload.
- `canSend` is unchanged, because an approval for the current version exists.

**Rationale**: 056's `EscalationApprovalService.foldStatus` binds to `escalationPolicyVersionOf(config)` (`libs/oncall/src/escalation-approval.ts:24`), so it is an approval of the escalation chain, not of briefs. The chat-bridge binding approval is per-channel and opt-in. The operator decided on 2026-10-17 that rule-triggered notifications send automatically. Recording that as a named exception on every approval event keeps the audit trail honest: anyone reading the ledger sees that no human clicked, and why.

**Alternatives**: rejected in plan.md Complexity Tracking.

## R4. The handoff trigger

**Decision**: in `OnCallHandoffSweepService`, after `appendHandoffIfAbsent` returns `recorded: true`, call `CatchUpService.sendHandoffBrief(slug, incidentId, handoff, incomingResponder)`. It skips when `outgoingResponderId === incomingResponderId` (FR-012).

**Rationale**:
- Only the replica that won the write gets `recorded: true` (`oncall.service.ts:480-498`), and the sweep holds the job lock.
- The incoming responder's full `OnCallResponder`, with `email`, `slackHandle` and `slackReachable`, is in scope at `oncall-handoff-sweep.service.ts:170-172`. The handoff event itself carries none of these (`libs/oncall/src/events.ts:216-230`).
- The send is wrapped in try/catch, so a brief failure never breaks the sweep.
- `sendHandoffBrief` still re-reads the timeline for an existing `catchup.sent` with `triggerKey = handoff:<handoff idempotencyKey>` before drafting. That covers a retry after a crash between the draft and the event.

**Latency**: the sweep runs every 10 minutes. SC-001 was set to 15 minutes accordingly. Moving the sweep to 5 minutes was rejected: it doubles the per-org scan for a gain responders will barely notice.

**Alternatives**:
- A bus listener on `oncall.handoff.occurred`: the event has no responder contact data, and bus delivery is not guaranteed (ephemeral deliver-new).
- A separate catch-up sweep: `timeline_events` is indexed only on `tenantId` and `(incidentId, seq)`, so a scan by type and time would read whole tenant timelines.

## R5. The resolve trigger

**Decision**: add a `CatchUpResolveListener` that subscribes to `INCIDENT_SUBJECT` in `onModuleInit`, gated by `config.runsBackgroundRole('reactors')`. It follows the template in `apps/core-api/src/signals/incident-resolve-revocation.listener.ts:34-74`. On `status.changed` it:
1. re-reads the timeline;
2. checks that the status before this seq was not resolved and the status at it is resolved (`isResolvedStatus`, the same vocabulary as `DEFAULT_RESOLVED_STATUSES`);
3. checks that the incident is not synthetic (`isSyntheticTimeline`);
4. calls `CatchUpService.postResolveSummary(slug, incidentId, seq)`.

`triggerKey = resolve:<seq>`. A re-resolution (FR-017) is a resolve transition with an earlier resolve transition before it, so its key differs and it posts its own summary with `reResolution: true`.

**Rationale**: this is the established reactor pattern, and it works for reopen followed by re-resolve because it tests the transition, not the status.

**Known limitation**: bus delivery is at-most-once per consumer. A resolve that lands while no reactor is subscribed posts no summary. The channel mirror and org-memory extraction accept the same limitation. Recorded, not fixed.

**Room post**: the `catchup.sent` event itself, with `destination: {kind: 'room'}` and the full `CatchUpView`, is the room post. It renders as a card in the chat stream (FR-016).

**Channel post**: when `projectChannelMirror` gives a `channelRef`, the summary also goes through draft, approve (`viaRuleException`) and send to that channel, plus a second `catchup.sent` with `destination: {kind: 'channel'}` and the outcome. Without real egress, the comms layer records it as simulated.

## R6. Event type and forgery

**Decision**: one new type, `catchup.sent`, added to `SERVER_ONLY_EVENT_TYPES` (`libs/contracts/src/dto/incidents.ts:155`), with the enumerating test updated (`libs/contracts/test/human-only-events.spec.ts:60-63`). It is written with `incidents.appendSystemEvent(..., 'oncall-service')`.

**Rationale**: a member able to post `catchup.sent` through the generic route could fake a "delivered" record. The `oncall.*` and `comms.*` types are postable today; this feature does not widen that.

## R7. Late-join card and dismissal

**Decision**:
- **Route**: `GET /o/:slug/incidents/:incidentId/oncall/catch-up` on the existing `OnCallController` guard stack (`SessionAuthGuard`, `PoliciesGuard`). It returns the room-audience `CatchUpView`, including unacknowledged pages.
- **Web**: `useCatchUp` (react-query) refetches when the live room's event count changes. `CatchUpCard` mounts in `RoomPanel.tsx` between `RoomBar` (`:414`) and `ChatStream` (`:431`).
- **Dismissal**: `localStorage` key `landfall.warroom.catchUpDismissed.<incidentId>`, try/catch wrapped, following `libs/warroom-ui/src/lib/projections/unread.ts`. A "Catch up" control reopens the card.

**Rationale**: there is no server-side per-member UI state anywhere in the schema. Every existing per-member room preference is local. A human-only event per dismissal would put personal view state on the shared timeline.

## R8. Agent copy

**Decision**: `assembleFrame` adds `brief.catchUp = buildCatchUp(brief, {audience: 'room', pages: undefined})`, with `pagesIncluded: false`.

**Rationale**: `get_brief` returns `brief: value.brief` verbatim (`apps/edge/src/mcp-serve/main.ts:324-355`), so a key inside `brief` reaches agents with no edge or CLI change. `join_war_room` returns text that already tells the agent to call `get_brief`. FR-015 was worded to match.

**Unverified**: the external `landfall-cli` bridge mode, which is an uninitialised submodule here. Recorded in verification.md.

## R9. External message format

**Decision**: a pure `renderCatchUpText(view, roomLink)` renders plain text with fixed headings:
- `Catch-up for <Org N>: <title>`
- `Known`, `Tried`, `Pending`
- `and N more in the room`
- the link

It uses `escapeUntrusted` from `libs/oncall/src/paging.ts:72` for Slack. The external audience drops working theories entirely (FR-005). The room link is built the same way as the paging link (minted share link where the paging path mints one, otherwise the room URL).

The section bound is 5 items per section (spec Assumptions).

**Delivery retry**: up to 3 `comms.send` attempts on `failed`, 1 s apart, before the final `catchup.sent` outcome `failed`.

## Senior design review

Not yet run. Results are recorded here before `/speckit.tasks`.
