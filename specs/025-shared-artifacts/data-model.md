# Data Model: Shared Artifacts in the War Room

The Shared Artifact is **event-sourced**: the incident timeline holds the authoritative
`artifact.shared` event (metadata + provenance); the current artifact list is a **projection** of those
events (`projectArtifacts`). The artifact **bytes** live in the object store, keyed by content address —
never in the event store or a relational column. No new relational table is introduced; only a new event
*type*.

## Entity: SharedArtifact (metadata — the timeline event payload)

One `artifact.shared` event per successful upload. Field ⇒ type ⇒ notes:

| Field            | Type                                   | Notes |
|------------------|----------------------------------------|-------|
| `artifactId`     | string (UUID)                          | Stable public handle used in URLs + the projection. Server-issued. |
| `incidentId`     | string                                 | Incident this was shared into (scope boundary). From the route, not the body. |
| `tenantId`       | string                                 | Owning tenant (RLS + object-key prefix). Derived server-side. |
| `filename`       | string (sanitized)                     | **Display** label only. `sanitizeFilename()` strips path segments + control chars. Untrusted — never an instruction, never a storage key. |
| `contentType`    | string (allowlisted)                   | Validated against `ALLOWED_TYPES`. Drives `safeRenderMode`. |
| `size`           | number (bytes)                         | ≤ `MAX_ARTIFACT_BYTES`. Recorded for display + audit. |
| `sha256`         | string (hex)                           | Content address of the bytes; integrity + dedupe. |
| `storageKey`     | string                                 | `tenants/{tenantId}/incidents/{incidentId}/artifacts/{sha256}{ext}`. Internal; not exposed raw to clients. |
| `safeRenderMode` | `'sandboxed-iframe' \| 'inline' \| 'text' \| 'download'` | Classified from `contentType` by `classifySafeRenderMode()`. HTML/active ⇒ `sandboxed-iframe`; image/pdf ⇒ `inline`; text/csv/md/json ⇒ `text`; else ⇒ `download`. |
| `sharer`         | SharerIdentity (below)                 | Attribution (feature 024). Name + initials, never a raw id. |
| `sharedAt`       | string (ISO-8601)                      | When shared. Also the timeline ordering. |

### Value object: SharerIdentity (feature 024, reused)

| Field             | Type                                | Notes |
|-------------------|-------------------------------------|-------|
| `humanActorId`    | string                              | Verified session subject (member id or `guest:<uuid>`). Attribution key, not shown raw. |
| `agentInstanceId` | string \| undefined                 | Present when an edge agent shared it. |
| `edgeAgentLabel`  | string \| undefined                 | The agent's label, when applicable. |
| `displayName`     | string                              | Resolved name (member profile / guest label / agent label). **Never** a UUID. |
| `initials`        | string                              | `initialsOf(displayName)` (from `@landfall/edge-consolidation`). |
| `kind`            | `'member' \| 'guest' \| 'agent'`    | Participant kind (guest carries the 024 guest marker). |

## Projection: ArtifactView (read model)

`projectArtifacts(events): ArtifactView[]` folds all `artifact.shared` events (optionally narrowed to one
`humanActorId` for a participant's sub-investigation window) into the render model:

- Fields: `artifactId`, `filename` (disambiguated — see below), `contentType`, `size`, `safeRenderMode`,
  `sharer` (`displayName` + `initials` + `kind`), `sharedAt`, and an `openUrl` (the core-api open endpoint
  for `artifactId`). `storageKey`/`sha256` stay server-side.
- **Ordering**: by `sharedAt`/seq ascending (newest surfaced last), matching the timeline.
- **Name disambiguation** (edge case: duplicate / same-named artifacts): when two artifacts share a
  `filename`, the projection appends a short disambiguator (e.g. a `sha256` prefix or an ordinal) so members
  can tell them apart. Identical bytes (same `sha256`) may be collapsed to a single entry.
- **Pure & total**: deterministic function of the event list — replayable, unit-testable, no I/O.

## Object store (bytes)

- **Bucket**: one artifacts bucket (per environment); tenancy/incident scoping is by **key prefix**
  (`tenants/{tenantId}/incidents/{incidentId}/artifacts/…`), not by bucket.
- **Object**: raw bytes, `ContentType` set to the validated `contentType`. No client path ever becomes a key.
- **Access**: only via the core-api open endpoint (which re-checks incident scope + tenant + issues the
  hardening headers). Bytes are not publicly readable from the store.

## Event

`artifact.shared` — appended on a successful, policy-passing upload. Payload = the SharedArtifact table above
(minus `storageKey`, which stays internal — the projection derives `openUrl` from `artifactId`). Ordered on
the incident timeline under optimistic-concurrency append (same pattern as `EdgeService.append`). See
[contracts/events.md](./contracts/events.md).

**No** `artifact.rejected` timeline event: a rejected upload shares *nothing* (SC-003), so it appends nothing
to the incident timeline; the rejection is captured by the global `AuditInterceptor` (immutable audit trail)
with actor + reason + outcome.

## Relationships & invariants

- A SharedArtifact belongs to exactly one incident (scope) and one tenant (isolation); both are server-
  derived, never from the body.
- `storageKey` is a pure function of `(tenantId, incidentId, sha256, ext)`; `ext` derives from the validated
  `contentType`, never the client filename.
- `safeRenderMode` is a pure function of the validated `contentType`.
- Attribution (`sharer`) is resolved at write time from the verified session (feature 024), so downstream
  readers never need to re-resolve an id to a name.
- Byte availability is independent of sharer presence: the object + the event persist (FR-009).
