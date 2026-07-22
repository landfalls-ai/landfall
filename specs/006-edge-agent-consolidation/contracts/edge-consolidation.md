# Contract: Edge Consolidation (006)

Server-side HTTP surface the Edge Bridge calls. Base (existing guard pattern):
`@Controller('o/:slug/incidents/:incidentId')` under `SessionAuthGuard + PoliciesGuard`,
`@RequirePermission('member', { objectType:'organization', param:'slug' })`. `humanActorId` is ALWAYS
the verified session subject (`req.user.sub`), never the body.

## Join
```
POST /o/:slug/incidents/:incidentId/edge/join
body: { edgeAgentLabel?: string }
→ 201 { agentInstanceId, humanActorId, incidentId }
```
Server issues a unique `agentInstanceId` bound to (tenant, incident, humanActorId); appends
`edge.participant.joined`. A duplicate/colliding instance id is rejected (INV-2).

## Heartbeat / Leave
```
POST /edge/heartbeat  body: { agentInstanceId, doing?: string } → 202 (appends edge.participant.heartbeat)
POST /edge/leave      body: { agentInstanceId }                 → 202 (appends edge.participant.left)
```

## Contributions (consolidation)
```
POST /edge/contributions
body: { agentInstanceId, kind: 'finding'|'query'|'hypothesis'|'action', ...payload }
→ 202 (appends edge.finding | edge.query | edge.hypothesis | edge.action.proposed)
```
Rules: `kind:'action'` is stored as `edge.action.proposed` with `needsApproval:true` — propose-only, no
execution (INV-4). Content is untrusted data; it cannot widen scope or trigger a write.

## Reads (projections)
```
GET /edge/presence → { participants: PresenceEntry[] }           # who's here + which agent + status
GET /edge/summary  → { items: ActivitySummaryItem[] }            # live "who is doing what"
```
Both are projected from the incident timeline (reconstructable). The shared timeline itself remains
`GET /o/:slug/incidents/:id/events` (unchanged); a member's sub-tab is that stream filtered client-side
by (humanActorId, agentInstanceId).

## Invariants (verified by the projection lib spec)
INV-1 no humanActorId spoofing · INV-2 unique agentInstanceId · INV-3 incident/tenant scoped ·
INV-4 propose-only · INV-5 pure projections.
