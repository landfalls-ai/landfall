# Contract: Timeline events added or extended

All events are appended to `timeline_events` through the existing append path
(`IncidentsService.appendEventInTx`, `apps/core-api/src/incidents/incidents.service.ts:342-427`, or
`EdgeService.append` with idempotency, `edge.service.ts:447-482`). Types are strings; the constants
live in the owning lib's `*_EVENT_TYPES` map, matching `libs/vetting/src/events.ts:31-38, :157-166`
and `libs/vetting/src/proposals.ts:80-89`.

## New: `governance.pulled`
```
type:      'governance.pulled'
actorType: 'human'                 // the only shape the context driver writes (postgres-context-driver.ts:272-279)
actorId:   <humanActorId>
payload: {
  humanActorId: string,            // verified session subject
  agentInstanceId: string,         // server-minted at join (edge.service.ts:83), verified against the grant
  displayName?: string, kind: 'agent', edgeAgentLabel?: string,
  channel: 'agent-session' | 'edge-companion',
  route: 'frame' | 'delta' | 'events',
  throughSeq: number,              // head seq the read served
  at: string
}
```
Constant: `GOVERNANCE_EVENT_TYPES.pulled` in `libs/vetting/src/governance.ts`. The `governance.`
prefix is deliberate: `context.` would trip the web's prefix-matched vetting cache invalidation.
Appended by `ContextPullService.record(scope, grant, route, headSeq, channel)` through the injected
`CONTEXT_DRIVER`, only when the request carried an `agentInstanceId` that resolved to a grant and the
last governance transition seq exceeds the pair's last recorded `throughSeq`. Idempotency key
`pull:<agentInstanceId>:<lastTransitionSeq>`.
Exclusions: `UNROUTABLE_TYPES` (`edge-routing.service.ts:111`); `excludeBookkeeping` at the context
filter; `BOOKKEEPING_TYPES` deny-list in `RealtimeVettingFilter.isVisibleToEdge`
(`realtime-vetting.filter.ts:90-96`); not in `filterChatEvents`' allow-list; skipped by
`foldRoster` because `payload.kind === 'agent'`.

## Route changes that make pulls attributable
- `GET …/edge/context/frame` gains `@Req()` and optional `?agentInstanceId=`; `readFrame` gains the
  two parameters and resolves the viewer through the existing `viewerActor`
  (`room-state.port.ts:332-336`).
- `GET …/events` gains optional `?agentInstanceId=`, verified by `resolveAgentActor`; absent means a
  human read, no pull.
- `GET …/edge/context/delta` is unchanged; it already carries `agentInstanceId`.
- The Edge companion sends `agentInstanceId` on frame and events reads. The Go CLI's `get_brief`
  records a pull only after a CLI follow-up adds the query; its `get_updates` records pulls now.

## Extended: `context.voted`
Payload gains `reason?: string` (sanitized, ≤ the flag-reason bound). Server requires it when
`stance === 'concur'` and the target event type is `claim.staged` or `proposal.decided`.
`Vote.reason?` (`libs/vetting/src/types.ts:81-86`), `WrongContextSummaryEntry.voters[].reason?`
(`types.ts:203`).

## Extended: `claim.staged`
Payload gains `confidence?: number` (0..1, clamped). Not read by `decideAdmission`.

## Extended: `FLAGGABLE_TYPES`
`apps/core-api/src/vetting/vetting.service.ts:49-55` gains `'claim.staged'` and `'proposal.decided'`.
Bucketed as `ContextItemKind 'finding'` for `claim.staged` and a new `'verdict'` kind for
`proposal.decided` in the vetting projection's item kinds (`libs/vetting/src/types.ts`).

## Delivery: retraction (rides existing `incident.delivery`)
When `route.interrupt.pulled-item-retracted.v1` fires, the `Delivery` payload
(`libs/contracts/src/dto/edge-routing.ts`) carries `cause: { type: 'context.quarantined', seq }` and a
`retraction: { kind, statement, removal: RemovalTrail }` block. Tier per the org setting and the
budget clamp. `edge.interrupt.delivered` is appended exactly as today when the tier is `interrupt`.

## Routing input extensions (pure, `libs/context-frame/src/route.ts`)
- `RouteParticipant.pulledThroughSeq?: number`
- `RoomRoutingContext.mainContextEntries: ReadonlyMap<number, { enteredAtSeq: number; subject?: string; contributors: ReadonlySet<string> }>` (`route.ts:154`)
- `InterruptPolicy.retractionMode: 'urgency-routing' | 'always-interrupt' | 'next-interaction'`
  (`libs/contracts/src/dto/edge-routing.ts`; `defaultInterruptPolicy`/`mergeInterruptPolicy` updated)
- `INTERRUPT_TRIGGERS` (`edge-routing.ts:70-81`) gains `'pulled-item-retracted'`
- `INTERRUPT_RULES` gains the fifth frozen member, evaluated before rung-0 author suppression for
  derived vetting events; `route.spec.ts:114-116` (asserts four) is updated to five, plus the new
  rule's mode/dependency/author-suppression outcomes.

## Post-incident record
`PostmortemDraft.mainContext?: MainContextSection` (data-model §8), built in `buildPostmortem`
with the `hasGovernance → build → conditional spread` pattern (`libs/scribe/src/postmortem.ts:382-433`),
rendered in `export.ts` after "Considered, not admitted".
