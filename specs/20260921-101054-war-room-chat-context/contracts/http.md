# Contract: HTTP routes

All routes are under core-api, session-authenticated, `PoliciesGuard` with the organization
permission shown. Existing routes are marked (existing); their changes are additive.

| Method | Path | Permission | Change |
|---|---|---|---|
| GET | `/o/:slug/incidents/:id/events` (existing) | member | adds `?limit=` (1..500) and `?beforeSeq=`; when `limit` is given without `sinceSeq`, returns the newest `limit` rows below `beforeSeq` (default: newest). Applied after `visibleTo`. Response unchanged: bare `TimelineEvent[]`. |
| POST | `/o/:slug/incidents/:id/events` (existing) | member | accepts the new human-only types; `chat.reaction`, `context.*`, `steer.recorded`, `beacon.listening.changed`, `memory.proposal.decided`, `related.judged`, `repo.mapping.confirmed` get `displayName` stamped like `chat.message`. Validates payloads with the new schemas; 400 on failure. |
| POST | `/o/:slug/incidents/:id/diagnose` (existing) | member | optional body `{ focus?: string }` (≤ 500). |
| GET | `/o/:slug/incidents/:id/context/sources` | member | `{ attachments: Attachment[], memoryInPlay: number, integrations: Array<{source, connection, label}>, repos: Array<{owner, repo, service, status}>, listening: boolean }` for the roster. |
| POST | `/o/:slug/incidents/:id/context/attachments` | member | body = `ContextAttachedPayload` without `displayName`; validates the ref (see data-model), enriches `label`, appends `context.attached`; 201 with the event. Exists so validation is server-side; the web may also append directly, but the UI uses this route. |
| POST | `/o/:slug/incidents/:id/artifacts` (existing) | member | unchanged; the web composer now calls it for pastes (base64 body). |
| GET | `/o/:slug/incidents/:id/edge/context/search?q=` (existing) | member | unchanged; used by the room search box. |
| GET | `/o/:slug/instructions` | member | `{ version, body, componentSections, updatedAt, updatedBy }` or `{ version: 0, body: '', componentSections: {} }`. |
| PUT | `/o/:slug/instructions` | admin | body `{ body, componentSections }`; appends a new version; audit `instructions.changed`; 200 with the new version. |
| GET | `/o/:slug/instructions/versions` | admin | `Array<{ version, actorId, createdAt, bodyLength }>`. |
| GET/PATCH | `/o/:slug/governance-settings` (existing) | admin | gains `chatQuestionGraceMs: number \| null`. |
| POST | `/o/:slug/integrations/github/repo-mappings/confirm` | member | body `{ service, owner, repo }`; patches the ConfigStore entry to `confirmed`, audits `github.repo-mapping.confirmed`, appends `repo.mapping.confirmed` on every open incident for that service. |
| GET | `/o/:slug/memory/entries` (existing) | member | rows gain `expiresAt?`. |
| POST | `/o/:slug/memory` (existing) | admin | body gains `expiresAt?`. |

| POST | `/o/:slug/incidents/:id/edge/presence/heartbeat` | member | body `{ tabId: string }` (≤ 64); records the viewer as present (`agentInstanceId = web:<sub>:<tabId>`, `kind: member`); 204. |
| POST | `/o/:slug/incidents/:id/edge/presence/leave` | member | body `{ tabId }`; marks that tab away; 204. Called with `navigator.sendBeacon` on unload. |
| GET | `/o/:slug/incidents/:id/plugins` and `/o/:slug/plugins` (existing) | member | when the incident has a `source` attachment, the incident-scoped catalog is filtered to it. |
| PUT | `/o/:slug/agent-definition` (existing) | admin | now writes a new instructions version (same as PUT `/instructions` with empty sections). |

## Realtime

- `presence.updated` (existing channel): participants now include web viewers, distinguishable
  by `agentInstanceId` starting with `web:` and no `edgeAgentLabel`. No new socket messages.
