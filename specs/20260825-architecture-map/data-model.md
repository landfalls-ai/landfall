# Data Model: Architecture Map

**Revision 2026-09-10 (post senior design review)**: this file was revised for M1 (retrieval
predicate), M4 (retention decision — see operator decision below), M8 (write-port keying/
vocabulary reconciled with the sibling `20260825-architecture-auto-mapping`), M9 (match/
conflict/deletion algorithm), S1 (wrong `Confidence` type cited), S5 (conflict state
contradiction), S6 (deletion via event, not direct mutation), S9 (`degraded` semantics for the
architecture sub-query). The superseded text is not preserved inline; `research.md`'s R14–R21
and `plan.md`'s "Corrections applied by the mandatory senior design review" table are the record
of what changed and why. **Operator decision (2026-09-10, M4/S10)**: the map **retains the raw
original file**; downloading it is **admin-only**. This is built directly into §1 and the HTTP
contract, not the alternative ("never persist raw bytes") the review also offered.

All five tables below are new (migration `0058_architecture_map`, per `research.md` R7 — see
that section's note on the sibling feature's own claim on `0058`; the actual number is whichever
is free at implementation time). None extends an existing table.
`architecture_events`/`architecture_elements` and `architecture_events`/
`architecture_relationships` follow the event-then-projection shape `OrgMemoryEvent`/
`OrgMemoryEntry` already establishes (`schema.prisma:1205-1301`) — Constitution IV
(event-sourced truth): the events table is the append-only source of truth, the
element/relationship tables are projections rebuilt inline by the same service that appends.

Every table carries `tenant_id UUID NOT NULL` + the RLS block from `research.md` R7
(`ENABLE`/`FORCE ROW LEVEL SECURITY`, a `tenant_isolation` policy, `GRANT ... TO landfall_app`).

**Confidence vocabulary (S1 correction)**: every `confidence` field below uses
`MemoryConfidence` — `'established' | 'unconfirmed'` (`libs/org-memory/src/types.ts:39`) — org-
memory's OWN vocabulary, not `@landfall/mcp-gateway`'s `Confidence` type (which is actually
`'established' | 'working-theory'`, `libs/mcp-gateway/src/types.ts:85`). Every prior reference
in this feature's artifacts to "`@landfall/mcp-gateway`'s `Confidence` type" meant this one and is
corrected to cite `MemoryConfidence` directly.

## 1. `ArchitectureSource`

One piece of ingested material — either an **uploaded document** (`origin: 'upload'`) or, for the
sibling auto-mapping feature, one **connected integration's connection** (`origin: 'derived'`,
added for M8 — see §9). NOT event-sourced (it's a file/connection plus processing status, not a
fact with history worth replaying) — same shape choice as the existing `VoiceRecording` model.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | `UUID` (PK, `uuid(7)`) | |
| `tenantId` | `UUID` | FK → `organizations(id)` |
| `origin` | `TEXT` | `'upload' \| 'derived'` (M8). `'derived'` rows are written by the sibling feature's implementation of `ArchitectureMapWritePort` (`contracts/architecture-map-write-port.md`), never by this feature's own upload route. |
| `domain` | `TEXT` | `'code' \| 'infrastructure' \| 'security'` (FR-002). Human-set or human-overridden for `origin: 'upload'`; system-set (from the integration's own domain mapping — e.g. AWS ⇒ `infrastructure`, GitHub ⇒ `code`) for `origin: 'derived'`, per that feature's own contract. |
| `filename` | `TEXT?` | Display only, `origin: 'upload'` only — sanitized via `libs/artifacts/src/sanitize.ts`'s `sanitizeFilename` pattern; never used to derive the storage key or as a matching identity (FR-015 identity is `supersedesSourceId`, see §7 — filename is untrusted display text only, per the review's own correction). `NULL` for `origin: 'derived'`. |
| `contentType` | `TEXT?` | Normalized via `checkUploadPolicy`'s `normalizeContentType` (reused function, `research.md` R2). `origin: 'upload'` only. |
| `objectKey` | `TEXT?` | `tenants/{tenantId}/architecture/{id}/{sha256}{ext}` — content-addressed (R1). `origin: 'upload'` only; the RAW, un-redacted original bytes, per the operator's retention decision. `NULL` for `origin: 'derived'` (nothing to store — a connection has no file). |
| `redactedText` | `TEXT?` | The extracted, redacted text used for extraction, matching, and member-facing display (M4/R16) — never the raw bytes. `NULL` only when nothing could be extracted (`status: 'processed_empty'`) or for `origin: 'derived'` (which has no document text; its `redactedSummary`, below, plays the equivalent display role). |
| `redactedSummary` | `TEXT?` | `origin: 'derived'` only — a short, human-readable label for the connection this row represents (e.g. `"AWS — production (conn-a)"`), built from the `IntegrationConfig` row's own `label`/`connectionId`/`integrationId` (never a secret-bearing value; `IntegrationConfig` itself holds no credentials, per that model's own design). Plays the `redactedText`/"what a reader sees" role for a derived source. |
| `sha256` | `TEXT?` | `origin: 'upload'` only. Content-addressing and byte-identical-reupload detection (§7). `NULL` for `origin: 'derived'`. |
| `sizeBytes` | `INT?` | `origin: 'upload'` only. |
| `status` | `TEXT` | `'pending' \| 'processing' \| 'processed' \| 'processed_empty' \| 'failed'`. `'processed_empty'` is FR-005's "successful but produced nothing" case, distinct from `'failed'` (FR-004's "rejected, stating why"). `origin: 'derived'` rows are always `'processed'` (the sibling feature's own per-item try/catch means a failed derivation attempt never reaches this table at all — see §9). |
| `failureReason` | `TEXT?` | Set when `status = 'failed'`; human-readable (FR-004). Also set when a stalled `'processing'` row is swept (S2, `research.md` R22): `"processing did not complete within the expected window (worker restart or crash) — re-upload to retry"`. |
| `secretsRedactedCount` | `INT` | 0 if none found; FR-022's admin-facing report reads this. `origin: 'derived'` rows are always 0 (no free text is ever extracted from an integration read — its content is structured API output, not a document). |
| `supersedesSourceId` | `UUID?` | Self-FK, `origin: 'upload'` only. Set by the UPLOADER, explicitly, when this upload is a newer version of an already-ingested document (§7, resolving M9 — never inferred from filename or timing). |
| `connectionId` | `TEXT?` | `origin: 'derived'` only. The `IntegrationConfig.connectionId` this row represents (§9). Combined with `integrationId` (below) this row is upserted, never duplicated, per `(tenantId, integrationId, connectionId)`. |
| `integrationId` | `TEXT?` | `origin: 'derived'` only. The `IntegrationConfig.integrationId` (`'aws' \| 'github' \| …`) this row represents. |
| `uploadedByUserId` | `UUID?` | `origin: 'upload'` only. |
| `uploadedByName` | `TEXT?` | `origin: 'upload'` only. Resolved at upload time from the `User` row (same rule org-memory's `createdByName` already follows — never `SessionUser.displayName`, which is Keycloak-only). |
| `createdAt` / `updatedAt` | `TIMESTAMPTZ` | For `origin: 'derived'`, `updatedAt` bumps on every mapping pass that attests via this connection (§9) — this IS this row's own staleness signal, independent of any individual element's `lastObservedAt`. |

Indexes: `(tenantId)`, `(tenantId, status)`, `(tenantId, sha256)` (re-upload detection, `origin:
'upload'` only), unique `(tenantId, integrationId, connectionId)` where `origin = 'derived'`
(partial unique index).

**Validation**: exactly one of the `origin`-specific field groups above is populated; the other's
fields are `NULL`. Enforced at the application layer (the two write paths — this feature's own
upload route, and the sibling's `ArchitectureMapWritePort` implementation — never construct the
other origin's shape), not a DB CHECK constraint (mirrors this codebase's general preference for
service-level invariants over exotic constraints on already-RLS'd tables).

## 2. `ArchitectureEvent`

Append-only log, mirroring `OrgMemoryEvent` exactly (`schema.prisma:1205-1239`).

| Field | Type | Notes |
| --- | --- | --- |
| `id` | `UUID` (PK) | |
| `tenantId` | `UUID` | |
| `targetType` | `TEXT` | `'element' \| 'relationship'` |
| `targetId` | `UUID` | The `ArchitectureElement`/`ArchitectureRelationship` id this event applies to (generated client-side before the first insert, per `OrgMemoryEvent`'s own established pattern). |
| `seq` | `INT` | Monotonic per `(targetType, targetId)`, starting at 1. |
| `eventType` | `TEXT` | `element.created \| element.revised \| element.corrected \| element.conflict_flagged \| element.deleted \| element.attestation_stale` (and the `relationship.*` equivalents). `.attestation_stale` is new (M8/§9) — `markNotObserved`'s bookkeeping-only event, never mutating `status`/`sourceIds`. |
| `actor` | `TEXT` | `'system:extraction:<sourceId>'` (upload-derived) \| `'system:derivation:<connectionId>:<mappingPassId>'` (auto-mapping-derived, M8) \| `'user:<userId>'`. |
| `sourceId` | `UUID?` | The `ArchitectureSource` this event's content rests on. `NULL` only for a manual admin correction with no document basis (mirrors `OrgMemoryEvent.sourceIncidentId`'s own nullability rule). |
| `payload` | `JSONB` | Event-specific: new content for created/revised; both versions for conflict_flagged; correction diff for corrected; `{ attestation: { observationId, mappingPassId } }` for `.attestation_stale` (full-fidelity provenance detail that never needs to live on the coarser `sourceIds` projection field, M8). |
| `createdAt` | `TIMESTAMPTZ` | |

Indexes: `(tenantId)`, `(tenantId, sourceId)`, unique `(targetType, targetId, seq)`.

## 3. `ArchitectureElement`

Current-state projection over `ArchitectureEvent` where `targetType = 'element'`. One row per
element identity.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | `UUID` (PK) | Same value as its `ArchitectureEvent.targetId` rows. |
| `tenantId` | `UUID` | |
| `elementType` | `TEXT` | `'service' \| 'component' \| 'data_store' \| 'external_dependency'` (spec Key Entities) — the CANONICAL, closed vocabulary. The sibling auto-mapping feature's own richer categorization (`'external-managed'` / `'external-saas'`) maps onto `elementType: 'external_dependency'` + `externalKind` (below), per M8 — it is never a fifth/sixth `elementType` value. |
| `externalKind` | `TEXT?` | `'managed' \| 'saas'`, meaningful only when `elementType = 'external_dependency'` (M8) — preserves the distinction the sibling `20260825-vendor-status-watch` feature needs without widening the canonical enum. `NULL` for every other `elementType`, and `NULL` also for an `external_dependency` a human or a text document supplied with no such distinction stated. |
| `elementKey` | `TEXT` | Normalized identity for matching re-ingestion (FR-015) — for an uploaded document, a lowercased, whitespace-collapsed service name (`normalizeElementKey()`, §7); for a derived element, exactly the collision-safe string the sibling feature computes (its `subjectKey`, already revised by that feature's own review to carry the connection/account dimension, e.g. `"aws:conn-a:111122223333:ecs:prod/checkout"`, M8) — this feature never reinterprets or re-derives that string, only stores and matches on it verbatim. |
| `title` | `TEXT` | |
| `summary` | `TEXT` | |
| `confidence` | `TEXT` | `MemoryConfidence` — `'established' \| 'unconfirmed'` (S1; FR-009). Every `origin: 'derived'` write carries `'unconfirmed'` only (the sibling feature's own FR-009). |
| `status` | `TEXT` | `'active' \| 'conflicted' \| 'deleted'`. Per S5's fix: `'conflicted'` means "an open `ArchitectureConflict` exists targeting this row" — it changes ONLY this `status` field; every other field (`title`, `summary`, `confidence`, …) is unchanged from before the conflicting candidate arrived, exactly matching §7's "existing row unchanged until resolved." `'conflicted'` and "unchanged content" are not in tension once `status` is understood as a separate signal from content. |
| `revision` | `INT` | Mirrors the latest applied `seq`. |
| `sourceIds` | `UUID[]` | Denormalized "which sources attest to this" (FR-008) — a SET (deduplicated on append), so re-observing via the same connection/document does not grow this unboundedly; authoritative list is the event log. |
| `lastObservedAt` | `TIMESTAMPTZ` | The `createdAt` of the most recent event that touched this row — FR-016's staleness signal. `markNotObserved` (§9) never bumps this — "not observed" is the opposite of an observation. |
| `humanCorrected` | `BOOLEAN` | `true` once any `element.corrected` event has been applied — read by the ingestion-conflict check (FR-014) without re-walking the event log. |
| `createdByUserId` / `createdByName` | `UUID?` / `TEXT?` | Set only for a manually created element (never for an extracted or derived one) — same rule as `OrgMemoryEntry.createdByUserId`. |
| `embedding` | `Unsupported("vector(1024)")?` | Added for M1 (research.md R14) — the semantic-similarity half of retrieval, written AFTER the element's own create/revise transaction commits (mirrors `OrgMemoryEntry.embedding`/`indexEntry`'s established idiom exactly, `postgres-memory-retriever.ts:189-203`), embedding `${title}\n${summary}`. NULL until embedded; a NULL embedding does not exclude a row from the lexical half of matching (same graceful-degradation rule `org_memory_entries.embedding` already has). No index this pass, same rationale as `OrgMemoryEntry.embedding`'s own comment (an org's architecture element count is smaller still than its memory-entry count; a plain sequential scan is both simpler and, at this scale, not worse). |
| `createdAt` / `updatedAt` | `TIMESTAMPTZ` | |

Indexes: `(tenantId)`, `(tenantId, elementType, elementKey)` (matching/re-ingestion lookup),
`(tenantId, status)`.

**No persisted `tags` column (M1 design decision, deviating from the review's literal suggested
mechanism, `research.md` R14)**: `libs/org-memory/src/relevance.ts`'s `matchRelevantEntries` never
queries `org_memory_entries.tags` via SQL — `tags` is fetched into memory (`listActive`) and
filtered in-process. There is no correctness or performance reason an architecture element's tags
need to be persisted rather than computed on the fly, at read time, from the same
`computeTags(`${title} ${summary}`)` call org-memory already exports — a handful to a few hundred
elements per org is a negligible compute cost, and it can never go stale relative to a later
correction to `title`/`summary` the way a write-time-only column could. See `research.md` R14 for
the full reasoning and the exact re-hydration mechanics.

## 4. `ArchitectureRelationship`

Current-state projection over `ArchitectureEvent` where `targetType = 'relationship'`. The graph
edge `OrgMemoryEntry` cannot express (`research.md` R6) — the reason this is a dedicated table.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | `UUID` (PK) | |
| `tenantId` | `UUID` | |
| `fromElementId` | `UUID` | FK → `ArchitectureElement(id)`. The depending element. |
| `toElementId` | `UUID` | FK → `ArchitectureElement(id)`. The depended-upon element (may itself be `elementType = 'external_dependency'`). |
| `relationshipType` | `TEXT` | `'depends_on'` (underscore) for v1 — the ONE canonical value; the sibling auto-mapping feature's contract must send this exact string (its own draft used `'depends-on'`, hyphenated — corrected as part of M8's reconciliation). |
| `relationshipKey` | `TEXT` | `{fromElementId}::{relationshipType}::{toElementId}` — the matching key for re-ingestion (FR-015) and for detecting "the same edge observed from a second source" (FR-008 attestation, not a duplicate). Computed by THIS feature's implementation from resolved element ids — never client-supplied, and never the sibling's own `subjectKey`-shaped string, which names elements, not FK'd rows (M8). |
| `confidence` / `status` / `revision` / `sourceIds` / `lastObservedAt` / `humanCorrected` / `createdByUserId` / `createdByName` / `embedding` / `createdAt` / `updatedAt` | (same types and meaning as `ArchitectureElement`) | |

Indexes: `(tenantId)`, unique `(tenantId, relationshipKey)`, `(tenantId, fromElementId)`,
`(tenantId, toElementId)`, `(tenantId, status)`.

## 5. `ArchitectureConflict`

Current-state table (not event-sourced — a conflict is itself a piece of state a human resolves,
not a fact to replay; resolution IS recorded as a normal `element.corrected` /
`relationship.corrected` event against the target once settled).

| Field | Type | Notes |
| --- | --- | --- |
| `id` | `UUID` (PK) | |
| `tenantId` | `UUID` | |
| `targetType` | `TEXT` | `'element' \| 'relationship'` |
| `targetId` | `UUID` | |
| `existingSnapshot` | `JSONB` | The map content at the time of conflict (content fields only — `title`/`summary`/`confidence`/`elementType`/`externalKind`, never `status`, per S5). |
| `incomingSnapshot` | `JSONB` | The newly ingested/derived content that contradicts it, OR `{ absent: true }` for the "this subject disappeared from a superseding revision" case (§7, M9). |
| `incomingSourceId` | `UUID` | FK → `ArchitectureSource(id)`. |
| `status` | `TEXT` | `'open' \| 'resolved' \| 'dismissed'`. |
| `resolvedByUserId` / `resolvedAt` | `UUID?` / `TIMESTAMPTZ?` | |
| `createdAt` | `TIMESTAMPTZ` | |

Indexes: `(tenantId)`, `(tenantId, status)`.

## 6. Read-time adapter into `MemoryRetriever.findRelevant()` — and where it actually runs (M1/M2)

**Corrected placement (M2, `research.md` R14/R15)**: the fold-in does NOT live inside
`postgres-memory-retriever.ts` (a single backend implementation) — it lives ABOVE the
`MemoryRetriever`/`MemoryStore` port split entirely, in `OrgMemoryReadService.findRelevant()`
(`apps/core-api/src/org-memory/org-memory-read.service.ts:38`), the one method every one of
org-memory's three swappable backends (postgres / in-memory / Zep) is reached through. This means
an org on `ORG_MEMORY_BACKEND=zep` gets architecture context exactly like a postgres-backed org
does — the review's M2 concern (a silently backend-dependent capability) does not arise, because
the fold-in is backend-agnostic by construction rather than backend-specific by accident.

`ArchitectureElement`/`ArchitectureRelationship` rows are read-time-adapted into the existing
`MemoryEntry` wire shape (never persisted in that shape) so the SAME, UNCHANGED
`matchRelevantEntries`/`rankEntries` functions (`libs/org-memory/src/relevance.ts`,
`libs/org-memory/src/ranking.ts` — zero lines touched in either file) can be reused verbatim
against them, exactly as they already run against real `OrgMemoryEntry` rows:

| `MemoryEntry` field | Architecture source |
| --- | --- |
| `id` | A synthetic, collision-proof id: `arch:element:<ArchitectureElement.id>` / `arch:relationship:<ArchitectureRelationship.id>` — deliberately never a bare UUID, so a caller can tell an architecture-derived entry apart from a real `OrgMemoryEntry` id without a second lookup (this is exactly what lets `diagnosis.service.ts` exclude these ids from `recordCitation`, M6 — see `research.md` R17). |
| `subjectType` | `'service'` (elementType `service`/`component`/`data_store`) or `'vendor'` (elementType `external_dependency`) for an Element; `'dependency'` for a Relationship. All three values already exist in `MemorySubjectType`. |
| `subjectKey` | `elementKey` / `relationshipKey`. |
| `tags` | Computed AT READ TIME via `computeTags(`${title} ${summary}`)` — see §3's note. Not persisted. |
| `title` / `summary` | as stored. |
| `confidence` | as stored (`'established'` \| `'unconfirmed'`) — same field, same values, no mapping needed. |
| `status` | as stored (`'active'` only ever reaches this adapter — the read-time query filters to `status = 'active'`, matching `listActive`'s own filter). |
| `revision` | as stored. |
| `sourceIncidentIds` | `[]` always (an architecture fact's provenance is a document/connection, not an incident). |
| `createdByName` | as stored (only set for a manually-created element/relationship). |
| `createdAt` / `updatedAt` | as stored. |
| `ageDays` *(new, additive — M5)* | `Math.floor((now - lastObservedAt) / 86400000)`. Added directly to `MemoryEntry` itself (§9a) as an optional field — NOT only a tool-facing response object, per M5's fix — so FR-020 ("age travels with it") holds without a second, parallel shape. |
| `sourceDocumentTitles` *(new, additive — M5)* | `sourceIds` resolved to their `ArchitectureSource.filename` (upload) / `redactedSummary` (derived). Added to `MemoryEntry` itself for the same reason as `ageDays`. |

**Merge mechanics (the "third fused ranked list," nit fix)**: `OrgMemoryReadService.findRelevant`
now does, in full:

```ts
async findRelevant(tenantId: string, topic: string, limit = 5): Promise<MemoryEntry[]> {
  const [memResult, archResult] = await Promise.all([
    this.retriever.findRelevant(tenantId, topic, { limit: CANDIDATE_POOL }), // unchanged call
    this.architecture
      ? withTimeout(this.architecture.findRelevant(tenantId, topic, CANDIDATE_POOL), this.architectureQueryTimeoutMs, { entries: [], degraded: true })
      : Promise.resolve({ entries: [], degraded: false }),
  ]);
  const merged = [...memResult.entries, ...archResult.entries]
    .sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id))
    .slice(0, limit);
  return merged.map((r) => r.entry);
}
```

`this.architecture` is an `@Optional()`-injected `ArchitectureRelevancePort` (new, in
`libs/architecture-map`) — absent entirely in a deployment/test that never wires the architecture
module, so `OrgMemoryReadService` has no hard dependency on it (mirrors how `MEMORY_RETRIEVER`
itself is already swappable). `ArchitectureRelevancePort.findRelevant(tenantId, topic, pool)`
internally calls `matchRelevantEntries`/`rankEntries` a SECOND time — same functions, a second,
independently-scoped invocation over architecture-adapted `MemoryEntry[]` and their own
lexical/vector id lists (built the same way `postgres-memory-retriever.ts` builds the org-memory
ones: a tenant-scoped, `withTenant`-wrapped raw-SQL nearest-neighbor query against the new
`embedding` column, mirroring `findRelevantByEmbedding` exactly) — never mixed into the org-memory
pool's own `lexicalIds`/`vectorIds` arrays by list position, which is what the nit correctly
flagged as fragile. Cross-pool score comparison (org-memory's RRF score vs. architecture's own,
independently-computed RRF score) is an approximation — both use the identical formula and `k`,
which is sufficient for graceful ranking, not perfect calibration; a true 3-way single fusion is
a tuning refinement, not a correctness requirement, and is deferred.

**`degraded` semantics, extended (S9)**: `RelevantEntries.degraded` on the org-memory side still
means only "the embedding call failed" (unchanged). The MERGED result's overall degradation
(surfaced, if at all, only for diagnostics/logging — no caller currently branches on it, and this
feature does not add one) is `memResult.degraded || archResult.degraded`; `archResult.degraded`
is `true` in exactly two cases: the architecture embedding call itself failed/timed out (mirrors
org-memory's own meaning), OR the architecture sub-query's OWN inner timeout
(`architectureQueryTimeoutMs`, new config, defaulting like `ORG_MEMORY_EMBED_TIMEOUT_MS`) elapsed
before the whole architecture lookup (lexical AND vector) returned — in which case `entries: []`
is substituted and `findRelevant()` proceeds with the org-memory-only result, never blocking or
throwing (FR-018).

## 7. Re-ingestion / correction / conflict / deletion algorithm (M9 — fully re-derived)

The prior version of this section left "CONTRADICTS" undefined, gave no rule for
`supersedesSourceId`, and had no branch for content that disappears from a revised document — all
three are fixed below with a concrete, implementable algorithm.

### 7a. Source-level identity — byte-identical re-upload is a no-op, never a re-extraction

Extraction is one LLM call; two runs over LITERALLY identical bytes can still produce differently
worded output (Clarifications/Q1). Re-running extraction on a byte-identical re-upload would
therefore manufacture spurious wording-drift conflicts — this is the bug the review's own
"re-upload the identical file" example caught. Fixed by short-circuiting BEFORE extraction ever
runs: if the new upload's `sha256` exactly matches an existing `ArchitectureSource.sha256` for
this tenant, the new upload is recorded as `status: 'duplicate'` (a new terminal status, alongside
`'processed'`/`'processed_empty'`/`'failed'`), references the existing source's id, and NO
extraction call is made and NO events are appended. This is not a rejection (FR-004 is about
material the system cannot process, not material it already has) — it succeeds, trivially.

### 7b. Revision-level identity — `supersedesSourceId` is explicit, never inferred

The spec's own Key Entities note that `filename` is "untrusted display text... never used to
derive... identity" — so "is this upload a newer version of that earlier one?" cannot be answered
from filename, and cannot be answered from content either (that's circular — extraction hasn't
run yet). **Resolution**: the uploader states it explicitly. The upload request carries an
optional `supersedesSourceId` (contract: `contracts/http-api.md`) — the admin picks the prior
source being replaced from the existing sources list, exactly the same class of explicit action
as "reply to this thread" elsewhere in this codebase. Omitting it means the new upload is
independent — it is matched purely by element/relationship identity key (7c), with no
supersession relationship and no deletion pass (7d).

### 7c. Content-level matching — identity key, and a NARROW, MECHANICAL definition of "contradicts"

Every candidate element/relationship the extraction call proposes (or, for the sibling feature,
every `upsertDerived` call, M8) is matched against existing rows by identity key:
`(tenantId, elementType, elementKey)` for an element, `(tenantId, relationshipKey)` for a
relationship (`relationshipKey` computed from the RESOLVED element ids, not client input — see
§4). Given a match:

- If `humanCorrected = true` on the matched row: **always** raise an `ArchitectureConflict`
  (status `open`), regardless of what the candidate says or whether it would otherwise count as a
  "revise" below. Per FR-014 — unconditional, never re-litigated per candidate.
- Else, decide "revise" vs. "conflict" by a MECHANICAL, STRUCTURAL test, never by comparing prose:
  - **Element**: a conflict is raised only if the candidate's `elementType` differs from the
    existing row's `elementType` (a real structural claim — "this is now a `service`, not a
    `data_store`") — or if the candidate is itself an "absent" marker from a superseding revision
    (7d). A candidate whose `title`/`summary`/`confidence`/`externalKind` merely differs in
    wording or detail is **always** a revise (`element.revised`): `sourceIds` gets this source
    appended (if absent), `lastObservedAt` bumps, and the field values are overwritten with the
    candidate's — this is the fix for the "identical file re-extracted with different wording"
    failure mode the review named: by the time content-level matching runs at all, 7a has already
    ruled out the byte-identical case, and a genuinely revised document's differently-worded
    but-not-structurally-different content is expected, ordinary revision, not a conflict.
  - **Relationship**: existence at a given identity key IS the only structural fact ("A depends
    on B") — there is no field on a relationship that can structurally contradict itself at the
    SAME identity key. A repeat observation of the same edge is always a revise (attestation
    accumulates, `lastObservedAt` bumps); it is never a conflict at this level. (A *contradictory*
    claim about the SAME pair of elements — e.g. "A does NOT depend on B" — has no representation
    in this data model at all; the spec does not ask for negative relationship claims in v1.)

### 7d. Deletion — only under an explicit `supersedesSourceId`, always via an event (S6)

Only evaluated when the new upload names `supersedesSourceId` (7b). After the new version's full
candidate set is computed, for every element/relationship whose `sourceIds` currently contains
`supersedesSourceId` and is ABSENT from the new candidate set:

- If `sourceIds` has other attesting sources besides `supersedesSourceId`: no deletion — the
  target is still real per those other sources. Append nothing beyond removing
  `supersedesSourceId`'s own contribution to `sourceIds` (still via a `.revised` event carrying
  the updated `sourceIds`, never a bare UPDATE — Constitution IV, S6).
- Else, if `humanCorrected = false`: append `element.deleted` / `relationship.deleted`
  (`actor: 'system:extraction:<newSourceId>'`, `sourceId: newSourceId`,
  `payload: { reason: 'absent_from_superseding_revision', supersededSourceId }`), which the
  projection rebuild applies as `status: 'deleted'`. This is the S6 fix: the HTTP contract
  previously described this as elements being "marked `status: 'deleted'`" as if by direct write;
  it is now, correctly, an appended event like every other state change in this table set.
- Else (`humanCorrected = true`): raise an `ArchitectureConflict` with
  `incomingSnapshot: { absent: true }` instead of deleting — a human's correction is never
  silently retired just because a later document stopped mentioning the subject (FR-014's spirit
  applied to disappearance, not just to contradiction).

### 7e. Full flow diagram

```
New ArchitectureSource uploaded
        │
        ▼
sha256 matches an existing tenant source? ──yes──► status: 'duplicate', no extraction, done (7a)
        │ no
        ▼
Extraction produces candidate elements/relationships
        │
        ▼
For each candidate, match by (elementType, elementKey) or relationshipKey (7c):
        │
        ├── No existing row ──────────────────────────► element.created / relationship.created
        │
        ├── Existing row, humanCorrected = false,
        │   no STRUCTURAL contradiction (7c) ──────────► element.revised / relationship.revised
        │                                                (sourceIds appended, lastObservedAt bumped,
        │                                                 fields overwritten — wording drift is not
        │                                                 a conflict)
        │
        ├── Existing row, humanCorrected = false,
        │   STRUCTURAL contradiction (7c) ─────────────► ArchitectureConflict created (status: open),
        │                                                existing row's status → 'conflicted',
        │                                                content fields unchanged (S5)
        │
        └── Existing row, humanCorrected = true ───────► ArchitectureConflict created (status: open)
                                                           unconditionally (FR-014)
        │
        ▼
If supersedesSourceId was given (7b/7d): elements/relationships attested ONLY by it and absent
from the new candidate set are deleted (humanCorrected = false, via .deleted event) or conflicted
(humanCorrected = true) — never silently dropped, never a bare UPDATE.
```

A human correction (`PATCH`/`DELETE` on an element or relationship) always appends
`element.corrected`/`relationship.corrected`, sets `humanCorrected = true`, and is reversible
(FR-012): reverting appends a further `.corrected` event restoring the prior payload rather than
deleting history.

## 8. Validation rules

- Upload: `domain` required (one of the three enum values), `contentType` in the architecture
  docs allowlist (`research.md` R2), size ≤ the configured cap, non-empty body,
  `supersedesSourceId` (if given) must reference an existing, non-deleted `ArchitectureSource` of
  `origin: 'upload'` in the same tenant.
- Element/Relationship correction: caller must hold the org's OpenFGA `admin` relation
  (`research.md` R4); `elementType`/`relationshipType` must be one of the enumerated values;
  `externalKind` only settable when `elementType = 'external_dependency'`; a `Relationship`'s
  `fromElementId`/`toElementId` must reference elements in the same tenant.
- Conflict resolution: caller must hold `admin`; resolving with "accept incoming" applies the
  incoming snapshot (or, for an `{ absent: true }` conflict, the deletion) as a normal
  `.corrected`/`.deleted` event (so it becomes `humanCorrected = true` too — a human explicitly
  chose it); resolving with "keep existing" simply closes the conflict and flips `status` back to
  `'active'`.

## 9. Auto-mapping write path — how `ArchitectureMapWritePort` maps onto these tables (M8)

Full interface and behavioral contract: `contracts/architecture-map-write-port.md` (this
feature's own authoritative definition, per the review's instruction that the implementer of the
port — this feature — owns its exact shape). Summary of how each call lands here:

- **`upsertDerived` (element)**: resolves/creates an `ArchitectureSource` row keyed
  `(tenantId, integrationId, connectionId)` with `origin: 'derived'` (upserted, never duplicated —
  one row per connection, not per mapping pass or observation). Matches an `ArchitectureElement`
  by `(tenantId, elementType, elementKey)` exactly as an uploaded document's candidates would,
  and applies the identical §7c decision (revise / conflict / unconditional-conflict-if-
  human-corrected) — the auto-mapping feature gets EXACTLY the same safety property an upload
  re-ingestion gets, because it is the same code path, not a parallel one.
- **`upsertDerived` (relationship)**: resolves `fromElementKey`/`toElementKey` to element ids by
  `(tenantId, elementType, elementKey)` lookup. If either is unresolvable (never yet upserted for
  this tenant), the call REJECTS with a typed error rather than auto-creating a placeholder
  element with no real attrs — the auto-mapping feature's own Mapping Pass is required to upsert
  both endpoint elements before upserting a relationship between them within the same pass (a
  sequencing requirement stated in the port contract), and that feature's own per-item try/catch
  (its `mapping-pass-lifecycle.md`) already treats exactly this kind of per-subject failure as an
  expected, recorded `skipped` outcome, not a system defect.
- **`markNotObserved`**: appends `element.attestation_stale` / `relationship.attestation_stale`
  (§2) — bookkeeping only, per the sibling feature's own FR-016 ("never deletes"). Deliberately
  does NOT touch `status`, `sourceIds`, or `lastObservedAt`: an actual retirement decision stays a
  human correction (User Story 3) in v1. A future feature reading "how many consecutive passes has
  connection X failed to reconfirm subject Y" can do so directly from the event log
  (`ArchitectureEvent` rows of this type) without this feature needing to pre-aggregate it.

**Vocabulary bridged, not duplicated (M8)**: the sibling feature's `elementType` values
(`'external-managed'`/`'external-saas'`) map to `elementType: 'external_dependency'` +
`externalKind: 'managed'|'saas'` here (§3); its `relationshipType` value (`'depends-on'`,
hyphenated) must be sent as `'depends_on'` (underscore) to match this feature's canonical
vocabulary; its `subjectKey` (already collision-safe per that feature's own review) is stored
verbatim as `elementKey`. These are requirements ON the sibling's implementation against THIS
feature's schema, not flexibility this feature's own tables need to accommodate multiple
spellings of the same thing.
