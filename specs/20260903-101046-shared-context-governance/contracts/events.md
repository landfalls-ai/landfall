# Contract: Timeline events added or extended

All events are appended to `timeline_events` through the existing append path
(`IncidentsService.appendEventInTx`, `apps/core-api/src/incidents/incidents.service.ts:342-427`, or
`EdgeService.append` with idempotency, `edge.service.ts:447-482`). Types are strings; the constants
live in the owning lib's `*_EVENT_TYPES` map, matching `libs/vetting/src/events.ts:31-38, :157-166`
and `libs/vetting/src/proposals.ts:80-89`.

## New: `context.pulled`
```
type:      'context.pulled'
actorType: 'agent'
actorId:   <agentInstanceId>
payload: {
  humanActorId: string,            // verified session subject
  agentInstanceId: string,         // server-minted at join (edge.service.ts:83)
  displayName?: string, kind: 'agent', edgeAgentLabel?: string,
  channel: 'agent-session' | 'edge-companion',
  route: 'frame' | 'delta' | 'events',
  throughSeq: number,              // head seq the read served
  at: string
}
```
Constant: `GOVERNANCE_EVENT_TYPES.pulled` in `libs/vetting/src/governance.ts`.
Appended by `ContextPullService.record(scope, grant, route, headSeq, channel)` only when the last
governance transition seq exceeds the pair's last recorded `throughSeq`. Idempotency key
`pull:<agentInstanceId>:<lastTransitionSeq>`.
Exclusions: `UNROUTABLE_TYPES` (`edge-routing.service.ts:111`); `excludeBookkeeping` at the context
filter; not in `filterChatEvents`' allow-list; not a human-presence signal.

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
- `RouteRoom.mainContextEntries: ReadonlyMap<number, { enteredAtSeq: number; subject?: string; contributors: ReadonlySet<string> }>`
- `RoutePolicy.retractionMode: 'urgency-routing' | 'always-interrupt' | 'next-interaction'`
- `INTERRUPT_RULES` gains the fifth frozen member; `route.spec.ts` asserts the list length and the
  new rule's four mode/dependency outcomes.

## Post-incident record
`PostmortemDraft.mainContext?: MainContextSection` (data-model §8), built in `buildPostmortem`
with the `hasGovernance → build → conditional spread` pattern (`libs/scribe/src/postmortem.ts:382-433`),
rendered in `export.ts` after "Considered, not admitted".
