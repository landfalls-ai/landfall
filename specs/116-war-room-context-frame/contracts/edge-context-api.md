# Contract: Edge context read surface

Two new routes on the existing `EdgeController` (`apps/core-api/src/edge/edge.controller.ts`),
base path `o/:slug/incidents/:incidentId/edge`, same guard stack as every existing route on that
controller (`SessionAuthGuard`, `PoliciesGuard`, `@RequirePermission('member', { objectType:
'organization', param: 'slug' })`) — an edge/guest-scoped session created by `join()` satisfies
this exactly as it does for every existing `EdgeController` route today. No new auth surface.

## `GET .../edge/context/frame`

Returns the current `ContextFrame` (data-model.md). Replaces what `join_war_room`/`get_brief` will
be updated to render (CLI-side follow-up, research.md D12).

**Query params**: none required.

**200 response body** (`ContextFrame`, see data-model.md for the full type):

```json
{
  "version": 42,
  "asOfSeq": 118,
  "freshnessMs": 3400,
  "incident": {
    "title": "[core-api] Log volume above expected on dev",
    "severity": "sev2",
    "status": "open",
    "alertSource": "datadog",
    "alertEntity": { "kind": "service", "id": "core-api" }
  },
  "brief": {
    "established": [{ "seq": 8, "statement": "Datadog monitor 313577855 recovered before trigger", "by": "jhonny · edge-agent", "basis": "recorded-fact" }],
    "workingTheory": [],
    "disproved": [],
    "open": [{ "seq": 16, "statement": "No safe fast-stabilization action found for the current event.", "by": "diagnosis-agent", "basis": "remediation-open" }]
  },
  "participants": [
    { "humanActorId": "019fb74a-...", "agentInstanceId": "b1018975-...", "displayName": "jhonny", "kind": "member", "edgeAgentLabel": "edge-agent", "doing": "investigating", "active": true, "lastActiveMs": 1200 }
  ]
}
```

**Errors**: identical to every existing `EdgeController` route — `401` unauthenticated, `403` not
a member/no valid edge grant for this incident (existing `PoliciesGuard`/session behavior,
unchanged). No new error shape introduced.

**Never returns**: raw timeline JSON, quarantined content (excludeQuarantined/admittedOnly applied
before assembly, per data-model.md and research.md D11), or a `humanActorId`/`agentInstanceId` in
place of `by` (always a display name).

## `GET .../edge/context/delta?sinceVersion=<n>`

Returns a `FrameDelta` (data-model.md) — what changed since `sinceVersion`, classified and ranked.
Replaces `get_updates`'/the in-band piggyback's current "newest 5, rest counted" rule (CLI-side
follow-up, research.md D12).

**Query params**: `sinceVersion` (integer, required — the frame's `asOfSeq` (or a prior delta's
`toVersion`) this viewer last saw, NOT `version` — `version = asOfSeq + 1` (data-model.md), so
passing `version` would skip the one event landing exactly at that seq. Corrected post-merge
(Fable review of feature 117, 2026-08-17): the shipped CLI (`context-render.mjs`'s
`frameCursor()`) already returns `asOfSeq`, not `version` — this line documented the wrong field,
the code was always right. An unparseable or missing value is treated as `0`, i.e. "everything").

**200 response body**:

```json
{
  "sinceVersion": 40,
  "toVersion": 42,
  "items": [
    { "seq": 121, "type": "chat.message", "by": "dana", "class": "addressed", "summary": "@jhonny can you check the ALB?" },
    { "seq": 122, "type": "edge.finding", "by": "dana · Codex", "class": "substantive", "summary": "origin pool unhealthy on 3 hosts" }
  ],
  "routineCount": 9
}
```

**Invariant** (data-model.md validation rules, CI-enforced): `items` never contains a `class:
"routine"` entry; routine activity is representable only via `routineCount`. `items` never
contains an entry authored by the requesting viewer's own `humanActorId`/`agentInstanceId`
(FR-009).

**Errors**: same as `context/frame`.

## `GET .../edge/context/search?q=<query>`

Returns ranked `FrameSearchHit[]` (data-model.md). Replaces `search_context`'s current
count-only response (CLI-side follow-up, research.md D12).

**Query params**: `q` (string, required, non-empty — a missing/empty query returns `400
INVALID_QUERY` with no search performed).

**200 response body**:

```json
{ "hits": [{ "seq": 8, "type": "edge.finding", "by": "jhonny · edge-agent", "snippet": "...Datadog monitor 313577855 recovered before trigger...", "occurredAt": "2026-08-15T09:47:34.916Z" }] }
```

**Errors**: `400` on empty/missing `q`; otherwise same as `context/frame`.

## Realtime (not an HTTP contract, documented here for completeness)

A new socket.io event, `presence.updated`, emitted to the existing `incidentRoom(tenantId,
incidentId)` room (`apps/core-api/src/realtime/realtime.publisher.ts`'s existing room-key
function). Payload: `{ incidentId, participants: FrameParticipant[] }`. Never persisted (research.md
D4), structurally identical in shape/guarantees to the existing `voice.partial` broadcast. No new
subscription mechanism — clients already connected to `incidentRoom` for `incident.event` receive
it on the same socket.
