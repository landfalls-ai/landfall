# Research: Architecture Map — org-uploaded docs & diagrams feed the investigation

**Feature**: `specs/20260825-architecture-map/spec.md` | **Date**: 2026-09-10

All decisions below are grounded in the live source at commit `13ea71bf` (this worktree's base,
`origin/dev`). Every citation was read directly, not assumed from CLAUDE.md prose.

**Revision 2026-09-10 (post senior design review)**: R9 is corrected in place (it described a
retrieval predicate that does not actually match any architecture row — M1/M2). R10 is corrected
for a wrong type citation (S1). R14 through R22 are new, added for the review's other must-fix
and should-fix findings. Everything else below (R1-R8, R11-R13) was verified accurate by the
review and is unchanged.

## R1: Ingestion storage — the shared `ObjectStore` port, third consumer

**Decision**: Bind `ArchitectureDocsModule` to the existing `ObjectStore` DI token
(`apps/core-api/src/object-store/object-store.port.ts`), the same abstract class
`ArtifactsModule` and `VoiceModule` already bind to via `ObjectStoreModule`
(`apps/core-api/src/object-store/object-store.module.ts`: "Both ArtifactsModule and VoiceModule
import this rather than each providing their own S3 binding, so exactly ONE ObjectStore adapter
is bound across the whole application (asserted structurally, SC-011)"). No new S3 client, no
new bucket setting — architecture documents live in the same `ARTIFACTS_BUCKET` under a new key
prefix, exactly how `VoiceRecording` already shares that bucket under its own prefix rather than
adding a second bucket config.

**Rationale**: Constitution I (buy/adopt over build) and the module's own explicit
one-adapter invariant. A second S3 client would be the exact regression that invariant exists
to prevent.

**Key scheme (new)**: `ArtifactsService`'s key function
(`libs/artifacts/src/storage-key.ts`) is `tenants/{tenantId}/incidents/{incidentId}/artifacts/
{sha256}{ext}` — incident-scoped by construction, and Architecture Map documents are
org-scoped (an admin uploads them outside any incident, and they outlive every incident). A new
`architectureDocKey(tenantId, docId, sha256, ext)` → `tenants/{tenantId}/architecture/{docId}/
{sha256}{ext}` is needed; the *pattern* (content-addressed, server-derived, tenant-prefixed,
never client input) is copied from `storage-key.ts`, not the function itself.

**Alternatives considered**: Riding `ArtifactsService`/`upload_artifact` directly (the MCP tool
this session itself has) — rejected: that service's route, key scheme, and policy are
incident-scoped by construction (`POST /o/:slug/incidents/:incidentId/artifacts`), and its
content is folded from `TimelineEvent`s, which an org-level document that predates and outlives
every incident cannot be. `libs/scribe`'s postmortem export rides `ArtifactsService.share()`
directly for the same reason it fits there: a postmortem *is* incident-scoped. An architecture
document is not, so the precedent doesn't transfer to the service, only to its library pieces
(next section).

## R2: Upload policy — reuse the library pieces, not the incident-scoped service

**Decision**: `checkUploadPolicy`, `sanitizeFilename`, and the content-addressing helpers in
`libs/artifacts/src/{policy,sanitize,storage-key}.ts` are reused as a *library* by the new
`libs/architecture-map` package (S7 — the canonical name; an earlier draft of this section said
`libs/architecture-docs`, corrected here), with its own `ALLOWED_TYPES` set (starting from
`libs/artifacts/src/policy.ts`'s existing allowlist — `text/plain`, `text/markdown`,
`application/pdf`, `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `application/json` all
already cover text documents, Mermaid/PlantUML-as-text, and raster diagram images without any
change) and its own size cap (the existing `MAX_ARTIFACT_BYTES = 5 * 1024 * 1024` in
`libs/artifacts/src/policy.ts` is retained as the v1 default; the spec's own edge case about "a
several-hundred-page architecture PDF" is handled by this same cap plus FR-004's clean-rejection
requirement, not by raising the limit).

**Rationale**: `checkUploadPolicy`'s own header states the reason to keep this shape: "deny by
default so an unforeseen dangerous type is refused (Constitution II)... the SERVER is the source
of truth." A second deny-by-default allowlist, kept small and reusing the same functions, is
consistent with that; forking `ArtifactsService` itself is not, per R1.

**Deferred, not decided here**: whether to widen the allowlist for binary diagram formats
(`.drawio`/`vsdx`) is a v1-scope call for `/speckit-tasks`, not this plan — the spec's FR-001
only requires "diagram files" generically and Clarifications Q1/Q2 already resolved the
*extraction* mechanism to handle any input uniformly via the LLM call; adding a content type to
the allowlist is a one-line change whenever a real customer document needs it, and speculative
allowlisting ahead of a real corpus example does not de-risk anything.

## R3: Secret scanning — `libs/edge-redaction`, not a new detector

**Decision**: Text extracted from an uploaded document (its own text, or LLM/vision-extracted
text from an image/PDF, per R5) is run through `libs/edge-redaction`'s `redactText`/`redactDeep`
(`libs/edge-redaction/src/index.ts` exports) before that text is persisted as source-of-record
content or handed to the extraction step. `libs/edge-redaction`'s own header confirms it is
already the platform's one redaction boundary for exactly this kind of content: "this identical
module runs in two places... inside a notarized macOS bundle on a responder's laptop... and
server-side inside `apps/core-api` when a post-incident record is served" — it detects via two
tiers, five hand-ported regex families from the CLI's `redact.go` (`bearer`, vendor-prefixed
keys, `key=value` by key name) plus a generated corpus adopted from gitleaks
(`gitleaks.generated.ts`), per Constitution I's "don't hand-write more secret regexes."

**Rationale**: real, tested, already-shipped prior art for exactly this problem
(FR-022). Building a second secret scanner would violate Constitution I with no rejected
alternative to cite.

**Enforcement idiom reused, not the function**: `libs/edge-redaction/src/serialize.ts`'s
`serializeCapture()` establishes the idiom this feature copies — redact, then verify no residual
secret pattern survives, throwing `EdgeRedactionViolation` (fail-closed) rather than silently
serving a redaction that missed something. Architecture-doc ingestion follows the same shape:
redact the extracted text, then re-scan the redacted text before it is stored; a residual match
is treated as an ingestion failure for that document (FR-004's "reject... rather than accepting
it and silently extracting nothing" — here, silently persisting a live credential).

**Resolved tension (Clarifications Q3)**: FR-006 requires source material stay "retained and
retrievable," while FR-010 makes the map readable by every org member. Storing the *redacted*
text as the retained source-of-record (not the raw, pre-redaction bytes) is what makes both true
at once without exposing a live credential to the whole org merely by uploading a document that
contained one.

**Limitation carried forward, not newly introduced**: `libs/edge-redaction`'s own module header
states its scope precisely — "It cannot catch a secret that does not look like one." A document
with no extractable text layer at all (a scanned image with no readable text) has nothing for
the scanner to see; this is `edge-redaction`'s documented limitation already, not a new gap.

## R4: RBAC — `PoliciesGuard` + `@RequirePermission('admin', ...)`, the governance-settings pattern

**Decision**: Upload and correction routes are gated with the identical guard/decorator pair
already gating org-config mutations, cited verbatim from
`apps/core-api/src/organizations/governance-settings.controller.ts`:

```ts
@Controller('o/:slug/governance-settings')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class GovernanceSettingsController { ... }
```

`PoliciesGuard` (`libs/auth/src/policies.guard.ts`) resolves `:slug` → tenant id, builds the
OpenFGA object id via `orgObject(tenantId)`, and calls `authz.check(userSubject(sub), 'admin',
object)` — default-deny (`ForbiddenException`) on any unresolved/negative outcome. Reading the
map uses the existing baseline `SessionAuthGuard`-only, authenticated-org-member gate every
other org-wide read surface (e.g. the Grandbo Context Lake Explorer) already uses — no
`PoliciesGuard` involved for GET routes.

**Rationale**: Constitution II requires guards + default-deny on every new route; reusing the
exact pattern already proven for an org-configuration mutation (the admission-gate toggle,
migration `0055`) is lower-risk than inventing a new OpenFGA relation, and the spec's own
Assumptions call this "an organization-configuration-level permission, not a per-incident one"
— which is precisely what the `admin` relation on the `organization` object type already means
in this codebase.

## R5: Extraction mechanism — one LLM-based call, reusing the diagnosis agent's model-provider plumbing

**Decision**: A new, narrowly-scoped extraction call — not a full agentic tool-use loop —
built on the SAME provider-selection plumbing the diagnosis agent's own reasoning model uses:
`apps/core-api/src/diagnosis/resolve-model-provider.ts`'s `resolveModelProviderConfig()` (reads
`AppConfigService.modelProvider`, the single source of per-provider defaults — ollama / bedrock
/ anthropic / openai-compatible) and `libs/diagnosis-agent/src/model.mjs`'s `buildModel(config)`,
which turns that config into a `@strands-agents/sdk` `Model` instance. The extraction call
issues a single-turn structured-output request (text and/or an image content block) asking for
JSON matching the Architecture Element/Relationship shape, with no tools and no multi-turn loop
— this is a one-off document-understanding call at ingestion time, not an investigation.

**Rationale (Clarifications Q1/Q2)**: no diagram/document parser, OCR pipeline, or
vision/multimodal call exists anywhere in this codebase today (confirmed by a full-repo search
for "OCR", "tesseract", "textract", "mermaid", "drawio", "vision" — all empty or false
positives). Building N deterministic parsers (one per diagram notation: C4-as-code, Mermaid,
PlantUML, a free-text runbook, an infrastructure-topology export) is more surface area, with no
evidence any one of them would out-perform a single well-prompted extraction call reused across
all of them. Reusing the diagnosis agent's own provider-selection code means this feature adds
no second "which LLM provider and how do I authenticate to it" mechanism — Constitution I is
satisfied by adopting what's already there rather than a parallel client.

**Vision/raster-image input (Q2)**: the Anthropic Messages API (used by the `anthropic` and
`bedrock` provider branches) already accepts image content blocks; feeding an uploaded diagram
image to the same extraction call needs no second pipeline. Locally, the default `ollama`
provider (`qwen3-coder:30b` per CLAUDE.md) is not confirmed vision-capable — ingestion in local
dev with `MODEL_PROVIDER=ollama` may therefore need to explicitly fall back to text-only
extraction for image uploads, surfacing that as a stated limitation rather than a silent
failure (FR-004's "reject... stating why"); this is a `/speckit-tasks`-level detail, not a
blocker to this plan, since production/deployed environments already default toward
Bedrock/Anthropic per `PRODUCT_PLAN.md` §6.

**Alternatives considered**: A dedicated OCR service (Textract/Tesseract) — rejected per
Constitution I with no evidence a raw OCR text layer would extract architecture semantics any
better than a vision-capable model reading the image directly, and it is strictly more
infrastructure to operate than reusing an already-present model client.

## R6: Data model shape — new dedicated tables, event-sourced like org-memory, not an `OrgMemoryEntry` extension

**Decision**: New tables `architecture_sources`, `architecture_events`, `architecture_elements`,
`architecture_relationships`, `architecture_conflicts` (see `data-model.md`), mirroring the
event-then-projection shape `OrgMemoryEvent`/`OrgMemoryEntry` already establishes
(`libs/persistence/prisma/schema.prisma:1205-1301`) — an append-only event log per
element/relationship, and a current-state projection table rebuilt inline by the same service
that appends to the log (Constitution IV).

**Rationale (Clarifications Q4)**: `OrgMemoryEntry` is a flat, independent fact list — one row
per subject, no relational structure between rows (confirmed:
`libs/persistence/prisma/schema.prisma:1248-1301` has no foreign key between entries). An
`Architecture Relationship` is, by this spec's own Key Entities, "a directed dependency between
two Elements" — it needs two real FK'd endpoints (`fromElementId`/`toElementId`), which
`OrgMemoryEntry`'s schema cannot express without becoming a different kind of table. Building
that graph shape into a table designed and just shipped (PR #1970, 2026-08-25 era) as an
unlinked fact list is a riskier retrofit than new, purpose-built tables — which reuse that
feature's *conventions* verbatim instead: the `established`/`unconfirmed` confidence vocabulary
(`Confidence` type, `libs/mcp-gateway/src/types.ts`, already reused by org-memory itself per
`libs/org-memory/src/types.ts:39`), the same tenant-scoped RLS migration boilerplate (R7 below),
and the same event-log-then-projection pattern.

**Coordination point for `20260825-architecture-auto-mapping` (#2028)**: these are the tables
that sibling feature's derivation pass must write into — the shared artifact both features
populate. `20260825-architecture-auto-mapping`'s own plan (when written) should target this
schema, not `OrgMemoryEntry` and not a second parallel schema.

## R7: Migration and RLS — copy `0057_source_installs`'s block, number is `0059` (revised, R19)

**Decision**: `libs/persistence/prisma/migrations/` currently ends at `0057_source_installs`
(confirmed: `command ls libs/persistence/prisma/migrations` — sequence tail `0053_governance_
defaults → 0054_audit_log_tenant_occurred_at_idx → 0055_admin_admit_setting →
0056_buzz_integration → 0057_source_installs`). This feature's migration is `0058_
architecture_map` — `0058` was claimed by the sibling `20260825-architecture-auto-mapping`
feature's own `MappingPass`/`Observation` tables, which merged to `dev` first (PR #2200,
2026-09-10) — see R19 for the resolution. Every new table gets the identical RLS block `0057`'s own migration.sql
uses verbatim (tenant_id column + FK to `organizations(id)`, `ENABLE ROW LEVEL SECURITY` +
`FORCE ROW LEVEL SECURITY`, a `tenant_isolation` policy on `tenant_id = current_setting
('app.tenant_id', true)::uuid`, and `GRANT SELECT, INSERT, UPDATE, DELETE ... TO
"landfall_app"`) — there is no shared decorator/base class; it is copy-the-boilerplate-per-
migration, per `0057`'s own comment ("the block below is 0056's, name substituted").

**Rationale**: Constitution II (tenant isolation) requires RLS on every new table; this is the
only convention this codebase has for it, proven across at least four consecutive migrations.

## R8: Audit — the global interceptor, zero extra wiring

**Decision**: No special audit wiring. `libs/observability/src/audit/audit.interceptor.ts`'s
`AuditInterceptor` is a global Nest interceptor firing on every `POST/PUT/PATCH/DELETE` request,
resolving tenant from the `/o/:slug/` path segment and persisting `{actor, action, target,
tenant, outcome}` best-effort — already what audits `ArtifactsController`'s routes (its own
comment: "Audited by the global AuditInterceptor (rejections too)"). Any new controller under
`/o/:slug/...` using ordinary `@Post`/`@Patch`/`@Delete` gets this automatically.

**Rationale**: satisfies FR-023 with zero new code, consistent with how every other mutating
route in this codebase is audited.

## R9: Diagnosis-agent context assembly — CORRECTED: `matchRelevantEntries`/`rankEntries` never see an architecture row as specified (M1), and the fold-in point was wrong (M2)

**What was wrong**: the original decision below described extending `postgres-memory-retriever.ts`'s
`findRelevant()` to "fold matches into its existing candidate pool" — but `matchRelevantEntries`
(`libs/org-memory/src/relevance.ts:89-104`) filters strictly on tag overlap `> 0`, and
`rankEntries` (`libs/org-memory/src/ranking.ts:9-36`) re-hydrates ONLY ids present in the
`entries` array it was called with. `ArchitectureElement`/`ArchitectureRelationship` have no
`tags` column and no `embedding` column, and were never going to be in that `entries` array — so
every architecture row would score 0 and be silently dropped, with no code anywhere that actually
queried the new tables. Separately, doing this inside `postgres-memory-retriever.ts` specifically
would make architecture context invisible to any org on `ORG_MEMORY_BACKEND=zep` or `in-memory`
(`resolve-memory-backend.ts:22`), since those are different `MemoryRetriever` implementations
that never call this file at all (M2). Both are fixed below; see `data-model.md` §6/§9 for the
mechanics in full, this section records the decision and rationale.

**Fix 1 (M1) — real, working predicate, reusing `matchRelevantEntries`/`rankEntries` UNCHANGED**:
rather than adding a `tags` column + write-time `computeTags` step (the review's own suggested
mechanism) and a persisted `embedding` column with a second `indexEntry`-shaped write step for
the LEXICAL half, this feature computes tags AT READ TIME. Grep evidence
(`apps/core-api/src/org-memory/`, `libs/org-memory/src/`) shows `org_memory_entries.tags` is
NEVER queried via SQL anywhere in this codebase — `listActive()` fetches all active rows into
memory and `matchRelevantEntries` filters them in-process. Since `computeTags()` is a pure, cheap
string function (regex + split, `libs/org-memory/src/relevance.ts:48-73`), calling it on-the-fly
against a handful to a few hundred architecture rows per org, at read time, from
`${title} ${summary}`, produces IDENTICAL matching behavior to a persisted column with zero
migration column, zero write-time step, and zero staleness risk (a persisted tags column would go
stale the moment a human corrects `title`/`summary` without a corresponding tag recompute; the
read-time version cannot go stale by construction). The EMBEDDING half genuinely does need
persistence (an efficient pgvector nearest-neighbor SQL query cannot be computed on the fly per
query without one embedding call per candidate row) — so `ArchitectureElement`/
`ArchitectureRelationship` DO get a `Unsupported("vector(1024)")?` column, written after each
row's own create/revise transaction commits, mirroring `PostgresMemoryRetriever.indexEntry()`
(`postgres-memory-retriever.ts:189-203`) exactly, including its "AFTER the write's own transaction,
in a separate `withTenant` transaction" rule and its "provider degrades → leave NULL, never block
the write" rule.

With tags computed at read time and embeddings persisted, this feature's own
`ArchitectureRelevancePort.findRelevant()` (new, `libs/architecture-map`) does:
```ts
const archEntries = adaptArchitectureRows(await listActiveArchitecture(tenantId)); // → MemoryEntry[], tags computed inline
const archLexicalIds = matchRelevantEntries(archEntries, topic, CANDIDATE_POOL).map((e) => e.id); // reused UNCHANGED
const archVectorIds = queryEmbedding ? await findRelevantArchitectureByEmbedding(tenantId, queryEmbedding, CANDIDATE_POOL) : [];
return { entries: rankEntries(archEntries, archLexicalIds, archVectorIds, CANDIDATE_POOL), degraded: queryEmbedding === null };
```
Zero lines of `libs/org-memory/src/relevance.ts` or `ranking.ts` change — both functions are
generic over `MemoryEntry[]` already, and the architecture-adapted rows are exactly that shape.
This is precisely "how architecture rows enter `rankEntries`' `entries` argument," stated
precisely per the review's own ask: as a second, independent call over a second,
independently-hydrated `MemoryEntry[]` array, not mixed into the org-memory pool's own
`lexicalIds`/`vectorIds` by list position (the nit).

**Fix 2 (M2) — fold-in point moved above the port, to `OrgMemoryReadService`**: the merge of the
two independently-ranked pools (org-memory's own, and the new architecture one) happens in
`apps/core-api/src/org-memory/org-memory-read.service.ts`'s `findRelevant()` — the ONE method all
three swappable backends (`postgres`/`in-memory`/`zep`) are reached through — via an
`@Optional()`-injected `ArchitectureRelevancePort`. An org on any backend gets architecture
context identically; nothing about it is backend-specific. See `data-model.md` §6 for the exact
merge code and the "third fused ranked list" mechanics (the nit).

**FR-017/FR-018 still hold literally**: zero of the three real call sites
(`diagnosis.service.ts:494-524`, `chat-reaction.service.ts:292`, `mcp-gateway/incident-reader.ts:
701`) needs to change to START receiving architecture content — `OrgMemoryReadService.
findRelevant()`'s signature (`Promise<MemoryEntry[]>`) is unchanged. `diagnosis.service.ts`'s OWN
projection of that result DOES change, for a different, narrower reason — see R17 (M5/M6) below;
that is not a change to the retrieval seam itself.

## R10: Confidence and staleness — reuse the vocabulary, add the age field (S1 correction: wrong type name)

**Decision**: `confidence` on every new element/relationship row uses the exact string values
`'established' | 'unconfirmed'` — **`MemoryConfidence`, org-memory's OWN type**
(`libs/org-memory/src/types.ts:39`), **not** `@landfall/mcp-gateway`'s `Confidence` type as this
section previously (incorrectly) claimed. Verified directly: `libs/mcp-gateway/src/types.ts:85`
defines `Confidence = 'established' | 'working-theory'` — a different vocabulary org-memory
itself only reuses for ADMISSION classification (`classifyClaims`), re-labeling
`'working-theory'` as `'unconfirmed'` on its own `MemoryConfidence` type specifically because,
per that type's own doc comment, "'unconfirmed' reads better than 'working-theory' in a memory
entry a human will read." This feature's confidence field is the same case — cite
`MemoryConfidence`, not `Confidence`, everywhere in `plan.md`/`data-model.md`. Code written
against `Confidence`'s actual two values would not even accept the string `'unconfirmed'` and
would fail to typecheck.

Staleness (FR-016, User Story 5) is a `lastObservedAt` timestamp on the projection row (the most
recent event that touched it), read directly by the map view and returned alongside `confidence`
in the read-time-adapted entry the agent sees (FR-020) — no separate staleness-detection
mechanism is needed; the existing timestamp already answers "how old is this."

## R11: Signal catalog — confirmed not applicable

**Decision**: `@landfall/signals` (`libs/signals`) — the credential-proxied, read-only telemetry
source plugin system behind `get_signal_catalog`/`query_signals` — is not a mechanism this
feature touches. Architecture Map is document-upload-fed and org-admin-facing, not an
externally-facing telemetry integration; the spec's own "Definition of Done additions" section
already states this explicitly ("This feature is not an externally-facing integration"). The
four Integration Definition-of-Done items (constitution v1.2.0/v1.4.0) do not apply here — only
the docs-site setup guide (v1.1.0/v1.2.0's base requirement) does.

## R12: `libs/scribe` — confirmed not directly reusable

**Decision**: `libs/scribe` folds an incident's own `TimelineEvent` log into a postmortem draft
(`buildPostmortem`) — it holds no attachment/upload mechanism of its own and no Prisma model
(postmortems, like artifacts, are projections over `TimelineEvent`, confirmed via
`schema.prisma`'s absence of a `Postmortem`/`Attachment` model). It is not a precedent for
architecture-document storage; it IS a precedent (alongside `VoiceRecording`) for "redact via
`libs/edge-redaction` before serving/persisting," which R3 already follows.

## R13: `libs/org-memory/src/extraction.ts` and `OrgMemoryExtractionService` — confirmed a different mechanism

**Decision**: `apps/core-api/src/org-memory/org-memory-extraction.service.ts` extracts
already-admitted incident claims into org memory ON INCIDENT CLOSE (feature 054) — a
claim-driven, event-reactive pipeline over an incident's own admitted timeline content, with no
document-upload or free-text-parsing step anywhere in it. It is not prior art for "parse an
uploaded document into structured facts"; the only transferable piece is `deriveSubject()`'s
structured-provenance-walk *pattern* (walk to the origin, read a named field, never parse free
text) — worth mirroring conceptually for attributing an Architecture Element to its source
document's identity rather than to free-text tags, but not code this feature calls.

## R14: Real predicate + backend-agnostic fold-in — see R9 above

R9 (above) is where M1/M2's fix now lives (revised in place rather than left as a dangling
forward-reference) — this entry exists only so the review's finding numbers have a direct home
in the section list. See R9 for the full decision.

## R15: Read-route permission gate — the real `OrgMemorySummaryController` pattern (M3)

**What was wrong**: R4 claimed reading the map uses "the existing baseline `SessionAuthGuard`-
only... gate every other org-wide read surface (e.g. Grandbo Context Lake Explorer) already
uses." Verified directly against `apps/core-api/src/org-memory/org-memory-summary.controller.ts`
— this is false. Both controllers there (`OrgMemoryIncidentHistoryController`,
`OrgMemorySummaryController`) declare:
```ts
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
```
`SessionAuthGuard` alone only validates the token and an OPTIONAL org pin — an unpinned session
legitimately spans every org its owner belongs to. RLS does not save this: the handler resolves
`:slug` → `tenantId` and sets `app.tenant_id` to THAT tenant regardless of whether the caller is
actually a member of it, so a `SessionAuthGuard`-only route would let any authenticated Landfall
user read any org's architecture map by slug.

**Decision**: every GET route in `contracts/http-api.md` carries
`@RequirePermission('member', { objectType: 'organization', param: 'slug' })` alongside
`PoliciesGuard`, identically to the real Grandbo pattern — not the imagined baseline this
feature's artifacts previously described. Mutating routes keep `admin`, unchanged.

## R16: Retention — operator decision (M4/S10) made concrete, plus the download route (S4)

**Operator decision (2026-09-10)**: retain the raw original file; downloading it is admin-only.
This resolves the tension the original Clarifications Q3 answer left unaddressed — the prior
draft said only "the redacted original" is retained, with no column to hold redacted content
separately from raw bytes (a stored PDF/PNG's bytes cannot be redacted in place; redaction only
ever operates on extracted TEXT, `libs/edge-redaction`'s own scope).

**Decision**: `ArchitectureSource` (data-model.md §1) gets a `redactedText` column, separate from
`objectKey` (the raw bytes, retained as-is, never mutated by redaction). Ingestion redacts
EXTRACTED text and persists it to `redactedText`; the raw bytes at `objectKey` are untouched. Every
member-facing read (`GET .../sources/:sourceId`, `GET .../architecture-map`) serves `redactedText`
— never the raw bytes. A NEW route, `GET .../sources/:sourceId/download`, admin-only
(`@RequirePermission('admin', ...)`), serves the raw bytes for audit/verification. This satisfies
FR-006 ("retained and retrievable") for both the raw original (admin) and the practical, safe
content every other member actually reads (redacted text) — quickstart.md's SC-007 check is
corrected to test both routes separately, not describe one route as if it served redacted content.

**S4 (no `presignGet` on `ObjectStore`)**: confirmed — `apps/core-api/src/object-store/
object-store.port.ts` declares `put`/`get`/`exists`/`delete`/`presignPut` only; no `presignGet`.
The download route therefore reuses `ArtifactsController`'s `:artifactId/open` CSP-sandboxed
streaming-download pattern verbatim (`apps/core-api/src/artifacts/artifacts.controller.ts:68-95`
— `Content-Security-Policy: default-src 'none'; ...; sandbox`, `X-Content-Type-Options: nosniff`,
`Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-site`,
`Content-Disposition`), not a presigned-S3-GET URL that would bypass all of that hardening —
important given the architecture upload allowlist includes `text/html`-adjacent text formats.

## R17: `MemoryEntry` extended fields + citation exclusion (M5/M6)

**M5 fix**: `diagnosis.service.ts:494-524`'s tool-facing projection hard-codes exactly 5 fields
(`subjectKey, title, summary, confidence, sourceIncidentIds`) and `OrgMemoryReadService.
findRelevant` narrows `RankedEntry` → `MemoryEntry[]`, discarding `score`/`lexical`/`vector`. For
FR-019 (attribution)/FR-020 (age/confidence travel with the content) to reach the agent at all,
`ageDays` and `sourceDocumentTitles` are added as new, OPTIONAL fields directly on `MemoryEntry`
itself (`libs/org-memory/src/types.ts`) — additive, so every existing `OrgMemoryEntry`-sourced
`MemoryEntry` simply leaves them `undefined`, backward compatible with every current consumer.
**Correcting the plan's over-claim**: `diagnosis.service.ts:511-518`'s projection DOES change —
it grows two conditionally-included fields when present. This is a small, honest scope
correction, not a redesign; `chat-reaction.service.ts`/`incident-reader.ts` are NOT required to
change (FR-019/020 name "the investigating agent"/"the room" specifically, which is the
`diagnosis.service.ts` path — the other two consumers are secondary and out of this feature's
required scope, verified they do their own separate field-narrowing already and neither is named
by any FR here).

**M6 fix**: `diagnosis.service.ts:509` calls `recordCitation()` for every entry `findRelevant`
returns — confirmed the ONLY call site of `recordCitation` outside the store implementations
themselves (`grep -rn recordCitation apps/core-api/src | grep -v org-memory/` returns exactly
this one line). Writing an architecture-derived synthetic entry's id into `org_memory_citations`
would corrupt that table and `GET /o/:slug/memory/:entryId/citations` for a non-`OrgMemoryEntry`
id. Fixed by giving every architecture-derived `MemoryEntry` a synthetic, recognizably-prefixed id
(`arch:element:<uuid>` / `arch:relationship:<uuid>`, data-model.md §6) and filtering
`entries.filter((e) => !e.id.startsWith('arch:'))` before the `recordCitation` fan-out — a one-line
guard at the one real call site, not a new citation mechanism.

## R18: Extraction seam — confirmed against the INSTALLED SDK, a new export is needed (M7)

**What the review asked to verify**: whether `@strands-agents/sdk`'s `Model` surface actually
supports single-turn structured output + image input, since it wasn't installed in the worktree
at review time. **Verified directly** against the real installed package
(`node_modules/.pnpm/@strands-agents+sdk@1.10.0.../node_modules/@strands-agents/sdk`,
`package.json` confirms `1.10.0`, matching `libs/diagnosis-agent/package.json`'s
`^1.10.0` pin):
- `dist/src/agent/agent.d.ts`: `Agent`'s constructor options include `structuredOutputSchema?:
  z.ZodSchema`; `agent.invoke(args: InvokeArgs, options?): Promise<AgentResult>`.
- `dist/src/types/agent.d.ts`: `InvokeArgs = string | ContentBlock[] | ContentBlockData[] | ...`;
  `AgentResult.structuredOutput?: z.output<z.ZodType>`.
- `dist/src/types/media.d.ts`: real `ImageBlock` (bytes/S3/URL source, `format: ImageFormat`) and
  `DocumentBlock` (bytes/text/content source, `format: DocumentFormat`) content-block classes —
  confirming R5's claim that image/PDF input is a real, typed SDK capability, not aspirational.

So the underlying model-invocation mechanism is real and does exactly what R5 assumed. What is
STILL missing, confirmed directly against `apps/core-api/src/diagnosis/esm-loader.ts`: its
`DiagnosisEngine` interface re-exports only `buildModel, runInvestigation, answerDirectedMessage,
BASE_INSTRUCTIONS, HARD_RULES, SCENARIO` from `@landfall/diagnosis-agent` — `buildModel` alone
returns a raw `Model` (typed `unknown` on the CJS side), not an `Agent`, and there is no existing
no-tools/single-turn/structured-output/image-content-block export anywhere in
`libs/diagnosis-agent/src/index.mjs`.

**Decision (the M7 fix, named as an explicit deliverable)**: add ONE new ESM export,
`extractArchitecture(model, opts)`, in a new `libs/diagnosis-agent/src/extraction.mjs`
(re-exported from `index.mjs`, and added to `esm-loader.ts`'s `DiagnosisEngine` interface and
`loadDiagnosisEngine()`'s cached import) — a thin wrapper, mirroring `answer.mjs`'s existing
single-turn-entry-point PRECEDENT (bounded, no multi-phase run) rather than inventing new
capability:
```js
// libs/diagnosis-agent/src/extraction.mjs
import { Agent } from '@strands-agents/sdk';
import { ImageBlock, TextBlock } from '@strands-agents/sdk'; // (or the media/messages submodule, per the installed package's actual export map)
import { z } from 'zod';

export const ArchitectureExtractionSchema = z.object({
  elements: z.array(z.object({ elementType: z.enum(['service','component','data_store','external_dependency']), elementKey: z.string(), title: z.string(), summary: z.string().optional(), externalKind: z.enum(['managed','saas']).optional() })),
  relationships: z.array(z.object({ fromElementKey: z.string(), toElementKey: z.string() })),
});

export async function extractArchitecture(model, { text, imageBytes, imageFormat }) {
  const agent = new Agent({ model, structuredOutputSchema: ArchitectureExtractionSchema, tools: [], printer: false });
  const content = [new TextBlock({ text: buildExtractionPrompt(text) })];
  if (imageBytes) content.push(new ImageBlock({ format: imageFormat, source: { bytes: imageBytes } }));
  const result = await agent.invoke(content);
  return result.structuredOutput; // { elements, relationships }
}
```
This is this feature's own document-understanding prompt/schema (Landfall's product core, per the
plan's Constitution I row) built on capability the SDK already provides — no new agentic
tool-use loop, no second model client. **This is a second existing package touched** (correcting
the plan's earlier "only file modified" scope claim): `libs/diagnosis-agent` gains one new `.mjs`
file plus one export line in `index.mjs`; `esm-loader.ts` gains one interface field. Named
explicitly as a task in `tasks.md`, not left implicit.

**Local vision fallback (unchanged from R5)**: the local `ollama` default is not confirmed
vision-capable; when `imageBytes` is given and the resolved provider is `ollama`, the extraction
call degrades to text-only (omit the `ImageBlock`) and the ingestion report states this
explicitly as a limitation, not a silent quality loss.

## R19: Migration numbering — resolved: the sibling merged first, this feature renumbers to `0059`

`libs/persistence/prisma/migrations/` started at `0057_source_installs` when both this feature
and the sibling `20260825-architecture-auto-mapping` feature planned against the same `dev` tip
and both initially claimed `0058`. The sibling's `MappingPass`/`Observation` tables merged to
`dev` first (PR #2200, 2026-09-10, as `0058_architecture_mapping_pass`), so this feature's
migration renumbers to `0059_architecture_map` at rebase time, exactly as originally anticipated
here (no FK dependency exists between the two migrations either way — this was always a pure
numbering question, not a schema dependency). See M8's own resolution note below for the more
consequential fact PR #2200 also surfaced: it shipped a `NoopArchitectureMapWritePort` bound as
the default `ARCHITECTURE_MAP_WRITE_PORT` provider (its own token, `apps/core-api/src/
architecture/architecture-map-write.port.ts`) — this feature's implementation swaps in the real
one (see the new "M8 resolution, post-merge" note in `plan.md`).

## R20: Match/conflict/deletion algorithm — see `data-model.md` §7 (M9)

The full re-derived algorithm (sha256-level duplicate short-circuit, explicit
`supersedesSourceId`, a narrow mechanical definition of "structural contradiction" that never
treats prose/wording drift as a conflict, and an event-sourced deletion branch for content absent
from a superseding revision) lives in `data-model.md` §7 — this entry is the pointer for anyone
scanning research decisions by review-finding number. See that section for the full reasoning;
the short version: two extraction runs over BYTE-IDENTICAL input never re-run extraction at all
(so wording drift never has a chance to manufacture a spurious conflict), and two runs over
genuinely DIFFERENT bytes are matched by an explicit, human-stated `supersedesSourceId`, never an
inferred one.

## R21: Ingestion execution model — queue-based, not inline in `core-api` (S2)

**What was wrong**: the plan described extraction running "synchronously-after-upload inside
`core-api`," which is exactly the correlated-load, wrong-process coupling the four-process split
(CLAUDE.md, PR #2008) and `BACKGROUND_ROLES=none` on `core-api` exist to prevent — an LLM
extraction call (seconds to low tens-of-seconds, longer for a large vision-heavy PDF) has no
business running on the same process that serves ordinary HTTP traffic.

**Decision**: reuse the REAL, already-shipped precedent for exactly this shape —
`DiagnosisLauncher`'s `DIAGNOSIS_EXECUTION=queue` path (`apps/core-api/src/diagnosis/
diagnosis-launcher.ts`): the upload route writes the `ArchitectureSource` row and
outbox-enqueues an `architecture.source.ingest-requested` `DomainEvent` in the SAME transaction
(never calls the extraction logic itself); a durable consumer,
`ArchitectureIngestConsumerService`, registered as a root `provider` of `WorkerAppModule` ONLY —
never dual-imported into `AppModule` — dequeues it and runs extraction. This is the EXACT
placement `mapping-pass-lifecycle.md` (the sibling feature's own, freshly-corrected contract)
documents for its structurally identical `on-demand` trigger and cites as mirroring
`DiagnosisConsumerService`'s own placement — confirming this is now the established idiom in
this codebase for "an HTTP-request-originated background job," not a one-off invention.
Ingestion is therefore ALWAYS queue-based (no `inline` mode) — there is no legacy behavior to stay
byte-compatible with here, unlike `DIAGNOSIS_EXECUTION`'s own default.

**Restart recovery**: mirrors `OrgMemoryExtractionService`'s "started/completed marker,
`ABANDON_AFTER_MS`" idiom (`org-memory-extraction.service.ts:9-21`) in spirit, adapted because
this feature has no natural "next event on the same subject" to retry on (unlike org-memory
extraction, which retries on the incident's next event). A daily `ScheduledJob`
(`ArchitectureIngestRecoverySweep`, `ownedBy: 'sweeps'`) finds `ArchitectureSource` rows at
`status: 'processing'` with `updatedAt` older than `ARCHITECTURE_INGEST_ABANDON_AFTER_MS` and
marks them `status: 'failed'` with a stated reason — a deliberately SIMPLER choice than blind
re-enqueue, since a poison-pill document that crashes the worker every time would otherwise
crash-loop indefinitely; a human re-uploads to retry (FR-004's "reject... stating why" spirit,
applied to a stall rather than a rejection).

## R22: Explicit v1 limitation — the artifact size cap vs. a several-hundred-page PDF (S3)

`libs/artifacts/src/policy.ts`'s `MAX_ARTIFACT_BYTES = 5 * 1024 * 1024` (5 MiB), reused verbatim
per R2, will reject the spec's own edge-case example of "a several-hundred-page architecture
PDF" outright — a real PDF of that size routinely exceeds 5 MiB. This was previously only
mentioned in `research.md`; **it is now also stated directly in `spec.md`'s Assumptions** as an
explicit, named v1 limitation (not merely implied by an edge case description), so it is visible
without cross-referencing research: an org with a genuinely oversized architecture document must
split it before uploading, or wait for a future increase to the cap once a real customer document
demonstrates the need — speculative early widening is not justified by this spec alone (R2's own
reasoning against widening ahead of a real corpus example still applies).

## Constitution Check evidence summary

See `plan.md`'s table; each PASS/decision above cites the row it substantiates.
