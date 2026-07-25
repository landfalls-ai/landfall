# Contract: Artifact timeline events (libs/artifacts)

Event types + payload builder for the event-sourced artifact record (FR-008). Mirrors the
`libs/edge-consolidation` event-builder style: a pure `{ type, payload }` factory that core-api appends to the
incident timeline via `IncidentsService.appendEvent` under optimistic concurrency. `humanActorId` is stamped
from the verified session (never client input).

## `ARTIFACT_EVENT_TYPES`

```ts
export const ARTIFACT_EVENT_TYPES = {
  shared: 'artifact.shared',
} as const;
```

## `artifact.shared`

Appended on a successful, policy-passing upload. There is intentionally **no** `artifact.rejected` timeline
event — a rejected upload shares nothing (SC-003) and is captured only by the global `AuditInterceptor`.

**Payload**:
```jsonc
{
  "artifactId": "6f1c…",                 // server-issued UUID (public handle)
  "tenantId": "t_acme",                   // server-derived (RLS + object-key prefix)
  "filename": "origin-5xx-report.html",   // sanitized display label (untrusted; never a key/instruction)
  "contentType": "text/html",             // allowlisted, validated
  "size": 20481,                          // bytes, ≤ MAX_ARTIFACT_BYTES
  "sha256": "9f86d0818…",                 // content address (integrity + dedupe)
  "storageKey": "tenants/t_acme/incidents/inc_123/artifacts/9f86d0818….html",  // internal; not returned to clients
  "safeRenderMode": "sandboxed-iframe",   // classifySafeRenderMode(contentType)
  // attribution (feature 024) — a name + initials, NEVER a raw id:
  "humanActorId": "usr_…",
  "agentInstanceId": "…",                 // present if shared by an edge agent
  "edgeAgentLabel": "claude-code",        // when applicable
  "displayName": "Maya K",
  "initials": "MK",
  "kind": "member",                       // 'member' | 'guest' | 'agent'
  "at": "2026-07-25T12:00:00.000Z"
}
```

**Builder + guard** (`libs/artifacts/src/events.ts`):
```ts
export function artifactSharedEvent(input: SharedArtifact): { type: string; payload: Record<string, unknown> };
export function isArtifactShared(e: { type?: string }): boolean; // e.type === ARTIFACT_EVENT_TYPES.shared
```

## Projection consumers

- `projectArtifacts(events)` (`libs/artifacts/src/projection.ts`) folds `artifact.shared` events into
  `ArtifactView[]` (drops `storageKey`/`sha256`; derives `openUrl`; disambiguates duplicate filenames).
- The web participants'/sub-investigation window folds the same events via
  `apps/web/src/widgets/projectArtifacts.ts` (name + initials attribution).
- Feature 008 (postmortem) MAY list shared artifacts from these events (out of scope here; noted for polish).

## Realtime

Appending `artifact.shared` publishes on the incident's existing outbox → realtime topic, so every
participant's window updates live (FR-002) — no new realtime channel.
