# Data Model: Edge-Agent Consolidation (006)

No new tables. All state is event-sourced on the incident timeline. This defines the actor-model fields,
the edge event vocabulary, and the projection shapes.

## Actor model (added to edge event payloads)
- `humanActorId: string` — the member (from the verified session; never client-supplied).
- `agentInstanceId: string` — the specific edge agent instance (server-issued at join).
- `edgeAgentLabel?: string` — human-friendly agent name (e.g. "Claude Code", "Cursor").
`TimelineEventDto` keeps `actorType`('human'|'system') + `actorId`; edge events use actorType `human`
with actorId = humanActorId, and carry the fields above in the payload for attribution.

## Edge event vocabulary (timeline event types; pass through the forward-compatible default)
| Event type | When | Key payload |
|------------|------|-------------|
| `edge.participant.joined` | member joins with an edge agent | `{ humanActorId, agentInstanceId, edgeAgentLabel, at }` |
| `edge.participant.heartbeat` | periodic liveness + current activity | `{ humanActorId, agentInstanceId, at, doing }` |
| `edge.participant.left` | explicit leave | `{ humanActorId, agentInstanceId, at }` |
| `edge.finding` | consolidated finding | `{ humanActorId, agentInstanceId, text, resource?, provenance? }` |
| `edge.query` | a read the edge agent ran (narration) | `{ humanActorId, agentInstanceId, source, operation, resource }` |
| `edge.hypothesis` | a hypothesis | `{ humanActorId, agentInstanceId, statement, confidence? }` |
| `edge.action.proposed` | approval-gated remediation proposal | `{ humanActorId, agentInstanceId, description, dryRunPreview, needsApproval: true }` |

## Projections (pure functions in `libs/edge-consolidation`)
- **PresenceEntry**: `{ humanActorId, agentInstanceId, edgeAgentLabel, joinedAt, lastActiveAt, status: 'present'|'away'|'left' }`
  — fold joined/heartbeat/left; `away` when `now - lastActiveAt > staleMs` and not left.
- **ActivitySummaryItem**: `{ humanActorId, agentInstanceId, edgeAgentLabel, doing, at }` — the most
  recent meaningful action (heartbeat.doing or latest finding/query/hypothesis) per present participant.
- **Member trail**: `filterTrail(events, humanActorId, agentInstanceId?)` → the events attributed to that
  member (their sub-tab), preserving order.

## Invariants
- **INV-1**: humanActorId is derived from the verified session, never the request body (no spoofing).
- **INV-2**: an agentInstanceId is unique per (incident, humanActorId) grant; a collision at join is
  rejected.
- **INV-3**: a grant for incident X cannot post to / read incident Y or another tenant.
- **INV-4**: `edge.action.proposed` is propose-only + `needsApproval:true`; no execution field is
  honored (execution is feature 007).
- **INV-5**: presence/summary/trail/shared-timeline are all pure projections of the event log
  (reconstructable).
