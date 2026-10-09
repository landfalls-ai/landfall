# Contract: Architecture Map HTTP API

**Revision 2026-09-10 (post senior design review)**: fixed for M3 (read routes were
under-guarded — corrected to the real `OrgMemorySummaryController` pattern), M4/S4/S10 (the
operator's retention decision — raw bytes retained, admin-only download, via the real
`ArtifactsController`-streaming pattern, not a nonexistent presigned-GET), M9 (`supersedesSourceId`
is now an explicit upload field; byte-identical re-upload is a documented no-op), S2 (ingestion is
queue-based, matching the four-process split), S6 (deletion is described as event-sourced, not a
direct field mutation).

New controller `apps/core-api/src/architecture-map/architecture-map.controller.ts`, mounted
under `/o/:slug/architecture-map`. Every route (mutating AND read) is gated
`SessionAuthGuard, PoliciesGuard` — the identical guard chain
`OrgMemorySummaryController`/`OrgMemoryIncidentHistoryController` already use
(`apps/core-api/src/org-memory/org-memory-summary.controller.ts:30-33,60-63`, `research.md` R15):

```ts
@Controller('o/:slug/architecture-map')
@UseGuards(SessionAuthGuard, PoliciesGuard)
export class ArchitectureMapController { ... }
```

- Mutating routes: `@RequirePermission('admin', { objectType: 'organization', param: 'slug' })`.
- Read routes: `@RequirePermission('member', { objectType: 'organization', param: 'slug' })` —
  this is the M3 fix. `SessionAuthGuard` ALONE (no `PoliciesGuard`) only checks token validity +
  an OPTIONAL org pin; an unpinned session legitimately spans every org its owner belongs to, and
  RLS does not save this because the handler resolves `:slug` → `tenantId` and sets
  `app.tenant_id` to that tenant regardless of whether the caller is actually a member. Every
  route below, mutating or not, carries `@RequirePermission`, only the relation differs.

Every route is audited automatically by the global `AuditInterceptor` (`research.md` R8) — no
per-route audit call.

## `POST /o/:slug/architecture-map/sources`

`@RequirePermission('admin', ...)`.

Upload an architecture document. Body (multipart or base64, matching `ArtifactsService`'s
existing base64 convention for consistency):

```json
{
  "filename": "topology.pdf",
  "contentType": "application/pdf",
  "dataBase64": "...",
  "domain": "infrastructure",
  "supersedesSourceId": null
}
```

`supersedesSourceId` (optional, M9/`data-model.md` §7b): when the uploader knows this document
replaces a specific earlier one, they name it explicitly here (picked from
`GET .../sources`) — this feature never infers "newer version of the same document" from
filename or timing. Omitting it means this is an independent source.

Server behavior (FR-001 through FR-006, FR-022):
1. `checkUploadPolicy`-equivalent check against this feature's own allowlist (`research.md` R2)
   and size cap — reject BEFORE any store write (`400 { code, reason }` — `unsupported_type` /
   `too_large` / `empty` / `missing_domain` / `unknown_supersedes_source_id`).
2. Store bytes content-addressed in the shared `ObjectStore` under
   `tenants/{tenantId}/architecture/{sourceId}/{sha256}{ext}` (`research.md` R1) — the RAW,
   un-redacted original (operator decision, M4). Compute `sha256` over the raw bytes.
3. **Byte-identical re-upload short-circuit (M9/`data-model.md` §7a)**: if `sha256` matches an
   existing `ArchitectureSource` for this tenant, create the row at `status: 'duplicate'`
   referencing the existing source and STOP here — no extraction, no events. Respond `202`
   immediately (see below); this is success, not an error.
4. Create the `ArchitectureSource` row (`status: 'pending'`) and, in the SAME transaction,
   outbox-enqueue an `architecture.source.ingest-requested` event (`{ tenantId, sourceId }`) —
   mirroring `DiagnosisLauncher`'s queue path (`diagnosis-launcher.ts`) exactly (S2, `research.md`
   R22). Extraction (steps 5-7) never runs inline in `core-api` (`BACKGROUND_ROLES=none` there);
   it runs in `background-worker` via a durable consumer, registered as a root `provider` of
   `WorkerAppModule` only — never dual-imported into `AppModule` — the same placement
   `DiagnosisConsumerService` uses for exactly the same reason (a genuine durable-queue consumer,
   not a `ScheduledJob`).
5. Extract text (native for text/markdown/PDF-with-text-layer; vision-model call for images and
   image-only PDFs — `research.md` R5/R18).
6. Run extracted text through `libs/edge-redaction` (`research.md` R3); persist the REDACTED
   text as `ArchitectureSource.redactedText` (source-of-record for matching/display, `data-model.md`
   §1); record `secretsRedactedCount`. The RAW bytes at `objectKey` are retained as-is (M4) — this
   step never mutates them.
7. Run the LLM extraction call (`research.md` R5/R18) against the redacted text/image to produce
   candidate elements/relationships; apply the match/conflict/deletion algorithm
   (`data-model.md` §7).
8. On worker crash/restart mid-processing: a `status: 'processing'` row with no forward progress
   for longer than `ARCHITECTURE_INGEST_ABANDON_AFTER_MS` is found by a daily sweep
   (`ArchitectureIngestRecoverySweep`, `ownedBy: 'sweeps'`) and marked `status: 'failed'` with a
   stated reason (S2, `research.md` R22) — never silently stuck at `'processing'` forever, and
   never blindly auto-retried (a poison-pill document would otherwise crash-loop the worker).

Responses:
- `202 { sourceId, status: "pending" | "duplicate" }`
- `400` policy rejection (see above)
- `403` caller is not an org admin

## `GET /o/:slug/architecture-map/sources`

`@RequirePermission('member', ...)`. List `ArchitectureSource` rows for the org (id, `origin`,
filename, domain, status, failureReason, secretsRedactedCount, uploadedByName, supersedesSourceId,
createdAt). A `origin: 'derived'` row shows `redactedSummary` in place of `filename`.

## `GET /o/:slug/architecture-map/sources/:sourceId`

`@RequirePermission('member', ...)`. One source's detail, including its ingestion report (FR-005):
what was produced (element/relationship ids created/revised/deleted) or why nothing was
(`status: "processed_empty"` with a stated reason), plus the REDACTED text
(`ArchitectureSource.redactedText`) inline — this is what every member reads; it is not a link to
the raw bytes (M4/S4/S10).

## `GET /o/:slug/architecture-map/sources/:sourceId/download`

**New route (M4/S4/S10 — the operator's retention decision made concrete).**
`@RequirePermission('admin', ...)` — admin-only, unlike every other read route in this
controller. Streams the RAW original bytes at `objectKey`, reusing
`ArtifactsController`'s `:artifactId/open` hardening pattern verbatim
(`apps/core-api/src/artifacts/artifacts.controller.ts:68-95`) rather than a presigned-GET link —
`ObjectStore` has no `presignGet` method (only `presignPut`, S4), and this reuse also gets the
existing CSP/`nosniff`/`Referrer-Policy`/`Cross-Origin-Resource-Policy` hardening for free,
important here since the architecture allowlist includes `text/html`-adjacent text formats:

```ts
res.setHeader('Content-Type', source.contentType);
res.setHeader('Content-Security-Policy', "default-src 'none'; base-uri 'none'; form-action 'none'; sandbox");
res.setHeader('X-Content-Type-Options', 'nosniff');
res.setHeader('Referrer-Policy', 'no-referrer');
res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(sanitizedFilename)}"`);
res.status(200).send(bytes);
```

Always `attachment` (never `inline`) — this route exists specifically for an admin to retrieve
the ORIGINAL, potentially-unredacted-looking document for audit/verification purposes, not for
casual viewing. `404` for `origin: 'derived'` (no bytes exist) or an unknown/cross-tenant id (no
leak, matching `ArtifactsController`'s own SC-004 precedent). `403` for a non-admin caller — this
is the one point in the whole feature where "member can read, admin can write" does not hold;
reading the MAP is member-level (FR-010), reading the RAW SOURCE BYTES is admin-level (operator
decision).

## `DELETE /o/:slug/architecture-map/sources/:sourceId`

`@RequirePermission('admin', ...)`. Deletes the source and removes its contribution from current
map content (FR-024): for every element/relationship whose `sourceIds` contains this source,
apply `data-model.md` §7d's deletion logic (an appended `.deleted` event when no other source
attests it and it is not `humanCorrected`; otherwise just `sourceIds` shrinks via a `.revised`
event, or a conflict is raised if `humanCorrected`) — **always via an appended event, never a
direct field mutation** (S6 fix; the prior text said elements were "marked `status: 'deleted'`"
as if by direct write). The object-store bytes are deleted; historical incident records that
already cited this content via `findRelevant()` at investigation time are unaffected (that
citation was a point-in-time read, same as an `OrgMemoryCitation` row today).

## `GET /o/:slug/architecture-map`

`@RequirePermission('member', ...)`. The map as a structured whole (User Story 3, FR-010): all
active elements and relationships, each with `confidence`, `elementType`/`externalKind`,
`lastObservedAt`/`ageDays`, `sourceIds` (resolved to source titles/`redactedSummary`), and
`humanCorrected`. Open `ArchitectureConflict` rows are returned alongside (a separate `conflicts`
array), not merged into the element/relationship lists.

## `PATCH /o/:slug/architecture-map/elements/:elementId`

## `PATCH /o/:slug/architecture-map/relationships/:relationshipId`

`@RequirePermission('admin', ...)`. Body: any subset of the corrigible fields (`title`, `summary`,
`confidence`, `externalKind` (element only), `status: 'deleted'`, and for a relationship
`relationshipType`). Appends a `.corrected` event, sets `humanCorrected = true` (FR-011, FR-012).
`PATCH` with `{ "revertToRevision": N }` restores a prior payload as a new `.corrected` event
rather than deleting history (FR-012's "the previous content remains on the record").

## `POST /o/:slug/architecture-map/elements`

## `POST /o/:slug/architecture-map/relationships`

`@RequirePermission('admin', ...)`. Manually add a new element/relationship with no source
document — `createdByUserId`/`createdByName` set, `sourceId: null` on its `element.created` event
(mirrors `OrgMemoryEvent.sourceIncidentId`'s existing nullability rule for a manual entry).

## `POST /o/:slug/architecture-map/conflicts/:conflictId/resolve`

`@RequirePermission('admin', ...)`. Body `{ "resolution": "keep_existing" | "accept_incoming" }`.
`keep_existing` closes the conflict and flips the target's `status` back to `'active'` with no
content change. `accept_incoming` applies the `incomingSnapshot` (or, for an `{ absent: true }`
conflict, the deletion) as a `.corrected`/`.deleted` event — see `data-model.md` §8.

## Diagnosis-agent / MCP surface

No new tool and no new `AgentPorts` field (`research.md` R14/R15). The existing `query_org_memory`
tool (`libs/diagnosis-agent/src/tools.mjs`) and the existing `orgMemory.query` port
(`apps/core-api/src/diagnosis/diagnosis.service.ts:494-524`) begin returning architecture content
as part of the same result the moment `OrgMemoryReadService.findRelevant()` is extended — zero
change to the tool's declared schema, zero change to `chat-reaction.service.ts` or
`mcp-gateway/incident-reader.ts`. `diagnosis.service.ts`'s own projection (lines 511-518) DOES
change (M5 correction to the plan's earlier "zero call sites changed" over-claim): it grows two
fields, `ageDays` and `sourceDocumentTitles`, when present on the returned `MemoryEntry`, so
FR-019/FR-020 (attribution/age reaching the agent) actually hold; and it excludes any entry whose
`id` starts with `arch:` from the `recordCitation` fan-out (M6) — an architecture-derived entry is
not an `OrgMemoryEntry` row and must never be written into `org_memory_citations`.
