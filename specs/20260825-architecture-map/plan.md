# Implementation Plan: Architecture Map — a visible, correctable model of the organization's architecture

**Branch**: `20260825-architecture-map` | **Date**: 2026-09-10 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `/specs/20260825-architecture-map/spec.md`

**Revision 2026-09-10 (post senior design review)**: the mandatory senior design review (Opus,
adversarial, verified against live source) found 9 must-fix and 10 should-fix issues. All are
fixed below and in `research.md`/`data-model.md`/`contracts/*.md`; see each section's own
"(M#/S#)" markers. One finding (M4/document retention) was a genuine product decision, resolved
by the operator: retain the raw original file, admin-only download.

## Summary

Give every organization one durable, correctable Architecture Map — services, external
dependencies, and the directed dependencies between them — populated in v1 by admin-uploaded
documents and diagrams (text, PDF, or image), and consumed by the investigation the moment an
incident opens. Uploaded bytes land in the existing shared `ObjectStore` under a new org-scoped
key prefix and are RETAINED AS-IS (operator decision, M4/S10) — the raw original is
admin-download-only; any text the ingestion pipeline extracts (native or vision-model-read) is
scanned and redacted through the existing `libs/edge-redaction` engine and the REDACTED text
(not the raw bytes) is what every other member reads. Extraction runs on the background-worker
via the existing outbox/durable-consumer pattern (`DiagnosisLauncher`'s `queue` mode, S2 — never
inline in `core-api`, which runs `BACKGROUND_ROLES=none`): a new `extractArchitecture()` export
from `libs/diagnosis-agent` (M7 — confirmed against the installed `@strands-agents/sdk@1.10.0`
that single-turn structured output + image content blocks are real, typed capabilities) turns
extracted text/image into candidate services, external dependencies, and directed relationships,
matched against the existing map by a normalized key via a fully-specified algorithm (M9,
`data-model.md` §7: byte-identical re-upload is a no-op, an explicit `supersedesSourceId` — never
inferred — identifies a genuine revision, and only a STRUCTURAL field change, never wording
drift, counts as a conflict) so a re-upload revises in place (never duplicates) and a human's
prior correction is never silently overwritten (surfaced as a conflict instead, always via an
appended event, never a direct field mutation, S6). The map itself is five new, event-sourced,
tenant-isolated tables — not an extension of org-memory's flat `OrgMemoryEntry`, because a
Relationship needs two real FK'd endpoints that model can't express — reusing that feature's OWN
`MemoryConfidence` vocabulary (S1 — not `@landfall/mcp-gateway`'s differently-valued `Confidence`
type, a wrong citation in the original draft) and RLS conventions. Retrieval is real and
backend-agnostic (M1/M2, `research.md` R9 revised): tags are computed at READ time (reusing
org-memory's own `matchRelevantEntries`/`rankEntries` completely unchanged) and a genuinely new
`embedding` column is written at write time (mirroring `indexEntry`'s exact idiom); the merge of
this pool with org-memory's own happens in `OrgMemoryReadService.findRelevant()` — the ONE seam
above all three swappable memory backends (postgres/in-memory/Zep), not inside one backend's
implementation — behind its own inner timeout, degrading to today's org-memory-only result on
failure, so every existing consumer receives architecture context regardless of which memory
backend the org runs. Correcting and uploading are gated by the org's existing OpenFGA `admin`
relation; READING the map is gated by the org's `member` relation via the same `PoliciesGuard`
pattern (M3 — corrected from an earlier, incorrect claim that a `SessionAuthGuard`-only baseline
was the existing convention; it is not, and would have let any authenticated user read any org's
map by slug). This is the first of a two-feature pair — the sibling `20260825-architecture-
auto-mapping` (#2028) derives map content from connected integrations instead of uploads and
writes into these same five tables through `ArchitectureMapWritePort`, now fully and
authoritatively defined by this feature (M8, `contracts/architecture-map-write-port.md`) with
vocabulary/keying the sibling's own plan must conform to.

## Technical Context

**Language/Version**: TypeScript 5 / Node 22 (monorepo), NestJS (core-api), React 18 (web,
docs). No Go — this is neither a hot path nor a distributed CLI (Constitution VI's carve-out
does not apply).
**Primary Dependencies**: existing `@landfall/persistence` (Prisma), `apps/core-api/src/
object-store` (`ObjectStore`/`S3ObjectStore`), `libs/artifacts` (policy/sanitize/key-derivation
functions, reused as a library — not `ArtifactsService` itself, `research.md` R1/R2),
`libs/edge-redaction` (secret scanning, `research.md` R3), `libs/auth` (`PoliciesGuard`,
`research.md` R4/R15), `libs/diagnosis-agent` (`model.mjs`'s `buildModel` PLUS a new
`extraction.mjs` export, `apps/core-api/src/diagnosis/resolve-model-provider.ts`, `research.md`
R5/R18 — **this feature now also touches `libs/diagnosis-agent/src/index.mjs` and
`esm-loader.ts`, corrected from an earlier "only file modified" scope claim, M7**),
`@landfall/org-memory`'s `MemoryConfidence` type (`research.md` R10 — corrected citation, S1),
`apps/core-api/src/org-memory` (extending `OrgMemoryReadService.findRelevant()`, NOT
`postgres-memory-retriever.ts`, `research.md` R9/R14/R15 — corrected fold-in point, M1/M2),
`apps/core-api/src/diagnosis/diagnosis-launcher.ts` (the `queue`-execution precedent reused for
ingestion, `research.md` R21, S2), `libs/observability`'s global `AuditInterceptor` (`research.md`
R8, no new code), `apps/core-api/src/artifacts/artifacts.controller.ts` (the CSP-hardened
streaming-download pattern, reused for the new admin-only raw-bytes route, `research.md` R16,
M4/S4/S10). New: a small `libs/architecture-map` package (pure port/type definitions, mirroring
`libs/org-memory`'s split between pure types and NestJS runtime implementation) plus its NestJS
home under `apps/core-api/src/architecture-map/`, PLUS a root `provider` of `WorkerAppModule`
(`ArchitectureIngestConsumerService`) for the background-worker process.
**Storage**: PostgreSQL via Prisma — 5 new tables, migration `0059_architecture_map`
(`research.md` R7/R19 — `0058` went to the sibling feature's `MappingPass`/`Observation` tables,
which merged first, PR #2200); document bytes (RAW, retained) in the existing S3-compatible
`ObjectStore` (`ARTIFACTS_BUCKET`, new key prefix, `research.md` R1); redacted extracted text in
a new `ArchitectureSource.redactedText` column, not the object store (`research.md` R16).
**Testing**: Jest unit specs for the match/conflict/deletion algorithm (`data-model.md` §7, now
fully specified — M9), the redaction-before-persist path, and the read-time adapter/tag
computation (M1); a Testcontainers integration suite in core-api for the controller routes (RLS
isolation, `member`/`admin` permission gating on EVERY route including reads — M3, re-upload/
conflict/deletion flow, the admin-only download route) and for `OrgMemoryReadService.
findRelevant()`'s extended merge (a slow/failing architecture sub-query must not regress the
existing org-memory-only test suite's latency assertions, across all three memory backends —
M2); the local investigation harness (`libs/diagnosis-agent/local-harness`) gains a scenario
that seeds an `ArchitectureElement`/`Relationship` pair and asserts it surfaces in a real
investigation's `query_org_memory` result.
**Target Platform**: the existing `core-api` image (four processes, per CLAUDE.md); no new
container. Extraction runs on `background-worker` via the outbox/durable-consumer pattern
(`research.md` R21, S2 — corrected from an earlier "synchronously-after-upload inside `core-api`"
design, which would have run an LLM call on the traffic-serving process contrary to
`BACKGROUND_ROLES=none`); `ArchitectureIngestConsumerService` is registered ONLY in
`WorkerAppModule`, mirroring `DiagnosisConsumerService`'s placement.
**Project Type**: monorepo libs + NestJS app + one React SPA (`apps/web`) + docs site
(`apps/docs`).
**Performance Goals**: the architecture sub-query's own inner timeout
(`ARCHITECTURE_QUERY_TIMEOUT_MS`, new config, defaulting like `ORG_MEMORY_EMBED_TIMEOUT_MS`)
bounds `OrgMemoryReadService.findRelevant()`'s total added latency regardless of the underlying
memory backend (`research.md` R9); upload response (`202`) returns before extraction runs,
regardless of document size, because extraction is now a durable background job, not a
same-request async callback.
**Constraints**: FR-018 — architecture retrieval must never delay or block investigation start;
FR-014 — a human correction is never silently overwritten by ingestion, including by the sibling
auto-mapping feature's derived writes (M8); FR-022 — a detected secret never reaches the
member-facing redacted text unredacted (`research.md` R3/R16 — the raw original is retained
separately, admin-only, per the operator's M4/S10 decision); additive on `origin/dev` (new
tables, new routes; no existing table altered; `MemoryEntry` gains two new OPTIONAL fields,
additive, M5).
**Scale/Scope**: v1 ingestion path only (uploads); the sibling auto-mapping feature (#2028) is
explicitly out of scope here per the spec's own scope boundary, though this feature now also
authors the write-port contract that feature must conform to (M8). Five new tables, one new
NestJS module (core-api) + one new provider (background-worker), one new library, one extended
service method (`OrgMemoryReadService.findRelevant()`), one new `libs/diagnosis-agent` export,
one new docs page, one new sweep job (`ArchitectureIngestRecoverySweep`).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No new object storage (`ObjectStore`/`S3ObjectStore` reused, `research.md` R1), no new secret scanner (`libs/edge-redaction` reused, R3), no new LLM client (the diagnosis agent's own `resolve-model-provider.ts`/`model.mjs` provider plumbing reused, plus one new thin wrapper export confirmed against the SDK's OWN existing structured-output/image-block support, not new capability, R5/R18), no new confidence vocabulary (`MemoryConfidence` reused — corrected citation, R10), no new audit mechanism (global `AuditInterceptor`, R8), no new download-hardening mechanism (the real `ArtifactsController` CSP-streaming pattern reused for the admin download route, R16), no new queue mechanism (`DiagnosisLauncher`'s existing `queue` precedent reused for ingestion, R21). What IS built new: the extraction prompt/matching logic and the graph-shaped schema itself — both are Landfall's own product core, not infra plumbing with an OSS alternative to adopt. `research.md` R5 records the one alternative considered (a dedicated OCR service) and why it was rejected. |
| II. Security & tenant isolation | PASS | Every new table gets the `0057_source_installs` RLS block verbatim (`research.md` R7): `ENABLE`/`FORCE ROW LEVEL SECURITY`, `tenant_isolation` policy, `landfall_app` grant. EVERY route, mutating or read, is `SessionAuthGuard` + `PoliciesGuard` + `@RequirePermission(...)` — `admin` for mutations, `member` for reads (corrected from an earlier, verified-false claim that reads needed only `SessionAuthGuard`, M3/`research.md` R15 — the real `OrgMemorySummaryController` pattern). Secrets: `libs/edge-redaction` redacts extracted text before it becomes the member-facing `redactedText`; the raw original is retained separately and gated admin-only, per the operator's retention decision (M4/S10/R16) — never exposed to the whole org either way. Cross-tenant read is stopped by RLS at the database layer AND by the `member` relation check, not RLS alone. |
| III. Stateless & N-up safe | PASS | No in-process extraction on `core-api` (corrected from the original draft, S2/R21) — ingestion is a durable, outbox-enqueued job consumed by `background-worker` (`ArchitectureIngestConsumerService`, a root provider of `WorkerAppModule` only, mirroring `DiagnosisConsumerService`'s exact placement). Restart recovery is a concrete, named mechanism, not hand-waved: a daily `ArchitectureIngestRecoverySweep` marks a stalled `'processing'` row `'failed'` with a stated reason after `ARCHITECTURE_INGEST_ABANDON_AFTER_MS` (R21). |
| IV. Event-sourced truth & provenance | PASS | `ArchitectureEvent` is the append-only source of truth; `ArchitectureElement`/`ArchitectureRelationship` are projections rebuilt inline by the same service that appends (`data-model.md` §2-4), mirroring `OrgMemoryEvent`/`OrgMemoryEntry` exactly (`research.md` R6). Deletion (FR-024) is now explicitly an appended `.deleted` event, not a direct field mutation (corrected, S6, `data-model.md` §7d). Every claim an agent receives from the map carries provenance: `sourceIds` resolve to `ArchitectureSource` documents, exactly as FR-008/FR-019 require — and an architecture-derived `MemoryEntry` is never mistaken for a real `OrgMemoryEntry` in the citation record, since it carries a distinguishing synthetic id excluded from `recordCitation` (M6). |
| V. Suggest only, one approval | PASS | No approve/execute surface anywhere — this feature adds no remediation, no comms-gate interaction, and no state-changing action against any customer system. Corrections are the org's own configuration data, applied directly by an admin (the same class of action as editing a governance setting), not a suggestion needing a separate approval step. |
| VI. Monorepo & NestJS | PASS | New code lands entirely in `libs/architecture-map`, `apps/core-api/src/architecture-map`, one new provider in `apps/core-api/src/worker` (background-worker's root module), and one new export in `libs/diagnosis-agent` (M7 — a genuine second package touched, honestly scoped rather than claimed as zero); the docs page lands in `apps/docs`. No Go, no new deployable service. |
| VII. Spec-driven, test-backed | PASS | Contracts in `contracts/http-api.md` and `contracts/architecture-map-write-port.md` (M8, now fully specified); unit coverage for the fully-specified match/conflict/deletion algorithm (`data-model.md` §7, M9) and redaction-before-persist; integration coverage for RLS/permission (read AND write routes, M3)/re-upload/conflict/deletion flows, and the admin-only download route; a deterministic local-harness scenario for the agent-consumption path (no reliance on a real LLM's extraction output for that specific test — the harness seeds rows directly, per its own existing pattern of scripted, non-LLM checks). |

**Integration Definition of Done** — N/A. Per the spec's own "Definition of Done additions"
section and `research.md` R11: this is not an externally-facing integration (no telemetry
source, cloud account, comms/paging, auth, or source-control provider is added or changed) — it
is an internal, document-upload-fed artifact. The base docs-site requirement (constitution
v1.1.0) still applies and is tracked directly below, not through the four-item integration table.

| Requirement | Status | Evidence |
|---|---|---|
| Docs-site setup guide + annotated screenshots | PLANNED | `apps/docs/src/pages/architecture-map/ArchitectureMap.tsx` (new page: how to upload, how to read confidence/staleness, how to correct), route registered in `App.tsx`, `nav.ts` entry, `DocsIndex` card — the `apps/docs/src/pages/integrations/Aws.tsx` pattern, adapted (this page lives outside `pages/integrations/` since it is not an integration). Screenshots captured in the deployed walkthrough, per the operator's established pattern for other recent features. |

**Post-design re-check (after Phase 1)**: re-run 2026-09-10 after the senior design review's
fixes (below) were applied to `research.md`/`data-model.md`/`contracts/*.md`. No row above
changed status (all still PASS); several gained corrected or strengthened evidence, as reflected
in the table.

**Mandatory senior design review** (constitution v1.3.0): **run 2026-09-10 (Opus, adversarial,
verified against live source)** — 9 must-fix, 10 should-fix, 3 nits. All fixed; see
`research.md` R9(revised)/R10(revised)/R14-R22, `data-model.md` (rewritten §1, §3, §6, §7 in
full; new §9), `contracts/http-api.md` (rewritten), `contracts/architecture-map-write-port.md`
(new — the M8 fix), and `spec.md`'s 2026-09-10-continued Clarifications entry. One finding
(M4/document retention) was a genuine product decision, resolved by the operator: retain the raw
original file, admin-only download.

**Corrections applied by the mandatory senior design review** (2026-09-10):

| # | Finding | Fix |
|---|---|---|
| M1 | Retrieval predicate never matches an architecture row (no `tags`/`embedding` column, `matchRelevantEntries`/`rankEntries` silently drop everything) | `research.md` R9 (revised)/R14; `data-model.md` §3/§6 — tags computed at READ time (reusing org-memory's functions unchanged), `embedding` column added, written like `indexEntry` |
| M2 | Fold-in was backend-specific (`postgres-memory-retriever.ts`), invisible on Zep/in-memory backends | `research.md` R9 (revised) — moved to `OrgMemoryReadService.findRelevant()`, above the port |
| M3 | Read routes under-guarded (`SessionAuthGuard`-only claim was false) — cross-tenant read hole | `research.md` R15; `contracts/http-api.md` — every route carries `PoliciesGuard` + `@RequirePermission` |
| M4 | No column for redacted text; retention policy undecided | Operator decision (retain raw, admin-only download) + `data-model.md` §1 (`redactedText` column) + `contracts/http-api.md` (new download route) |
| M5 | FR-019/020 (attribution/age) can't reach the agent without touching `diagnosis.service.ts`'s projection | `research.md` R17; `MemoryEntry` gains `ageDays`/`sourceDocumentTitles`; scope-corrected to admit this one call site changes |
| M6 | Architecture entries would corrupt `org_memory_citations` via `recordCitation` | `research.md` R17 — synthetic `arch:`-prefixed ids, excluded from the citation fan-out |
| M7 | No callable single-turn/structured-output/image extraction seam exists | `research.md` R18 — confirmed against the installed SDK; new `extractArchitecture()` export named as an explicit deliverable |
| M8 | Sibling `#2028`'s write-port draft used incompatible keying/vocabulary | `contracts/architecture-map-write-port.md` (new) — this feature's authoritative definition; `data-model.md` §9 |
| M9 | "CONTRADICTS" undefined; re-upload-identical-file test read as a bug; no deletion branch | `data-model.md` §7, fully re-derived (sha256 short-circuit, explicit `supersedesSourceId`, structural-only conflict test, event-sourced deletion) |
| S1 | Wrong `Confidence` type cited | `research.md` R10 (revised) — `MemoryConfidence` |
| S2 | In-process extraction on `core-api` contradicts the 4-process split | `research.md` R21 — queue-based, `DiagnosisLauncher` precedent, named restart-recovery sweep |
| S3 | 5 MiB cap vs. "several-hundred-page PDF" edge case | `research.md` R22; `spec.md` Assumptions — stated explicitly |
| S4 | No `presignGet` on `ObjectStore` | `research.md` R16 — reuse `ArtifactsController`'s streaming pattern instead |
| S5 | `status: 'conflicted'` vs. "unchanged" self-contradiction | `data-model.md` §3 — `status` and content fields are separate axes, made explicit |
| S6 | Deletion described as a direct mutation, not an event | `data-model.md` §7d; `contracts/http-api.md` |
| S7 | `libs/architecture-docs` vs. `libs/architecture-map` naming drift; `Correction` entity vs. data model | `libs/architecture-map` is canonical (Project Structure below); `Correction` folded into `ArchitectureEvent`, `spec.md`/data-model already agree |
| S8 | Docs requirement was prose only, not an FR | `spec.md` FR-025 |
| S9 | `degraded` semantics undefined for the new sub-query | `data-model.md` §6, "degraded semantics, extended" |
| S10 | (resolved by the same operator decision as M4) | — |
| Nit | Stale "SPECIFIED ONLY" banner | Removed from `spec.md` |
| Nit | Third fused ranked list vs. mixing into `lexicalIds`/`vectorIds` | `data-model.md` §6 — a second, independent `rankEntries` call, merged afterward |
| Nit | "review: not yet run" | This line |

**M8 resolution, post-merge (2026-09-10)**: while this feature's implementation was in
progress, the sibling `20260825-architecture-auto-mapping` feature merged to `dev` first (PR
#2200) — necessarily against the OLD, pre-reconciliation `ArchitectureMapWritePort` shape (flat
`subjectKey`/`kind`/`attrs: Record<string, unknown>`, `apps/core-api/src/architecture/
architecture-map-write.port.ts`), bound to a `NoopArchitectureMapWritePort` default (`written:
false` always) with an explicit comment inviting "the sibling feature's real implementation"
once it ships. Rather than leave that swap as a dangling future PR, this implementation includes
it directly: `apps/core-api/src/architecture/real-architecture-map-write-port.ts` is an ADAPTER
implementing that EXISTING (already-merged, already-tested) interface, translating its
`subjectKey`/`kind`/`attrs` shape onto this feature's own canonical schema and matching
algorithm (`libs/architecture-map`) — `attrs.elementType` values `'external-managed'`/
`'external-saas'` map onto `elementType: 'external_dependency'` + `externalKind`; every
`attrs.relationshipType` value actually used by the shipped inference services (`'depends-on'`,
`'routes-to'`) collapses onto this feature's own single v1 edge kind, `'depends_on'` (the spec's
own "doesn't ask for more than one directed-dependency kind" scoping, applied to an input
vocabulary neither this feature's design review nor the auto-mapping one anticipated would carry
two spellings). `libs/architecture-map`'s OWN contract (`contracts/architecture-map-write-port.md`)
remains the clean, authoritative design for any FUTURE consumer of these tables — it is not
retrofitted onto the auto-mapping feature's already-shipped, already-tested call sites, which
would be a needless, riskier rewrite of working code for an aesthetic-only gain. One real,
disclosed gap: `markNotObserved` receives only a bare `subjectKey` with no element/relationship
discriminant in the shipped interface; the adapter resolves it by checking known element keys
first and no-ops (logged, never throws) when the subjectKey belongs to a relationship it cannot
otherwise identify — a missed staleness-bookkeeping opportunity for that one case, never an
incorrect deletion or mutation (FR-016 is not violated either way, since markNotObserved never
deletes regardless of whether it fires).

## Project Structure

### Documentation (this feature)

```text
specs/20260825-architecture-map/
├── plan.md              # this file
├── research.md          # Phase 0 output (revised)
├── data-model.md         # Phase 1 output (revised)
├── quickstart.md         # Phase 1 output (revised)
├── contracts/
│   ├── http-api.md       # Phase 1 output (revised)
│   └── architecture-map-write-port.md   # NEW — the M8 fix, authoritative for the sibling feature
└── tasks.md              # /speckit-tasks output (not yet created)
```

### Source Code (repository root)

```text
libs/architecture-map/src/
├── types.ts                    # ArchitectureElement/Relationship/Source/Conflict shapes, MemorySubjectType reuse note
├── ports.ts                    # ArchitectureMapStore + ArchitectureRelevancePort + ArchitectureMapWritePort interfaces (mirrors libs/org-memory/src/ports.ts's split)
├── matching.ts                 # elementKey/relationshipKey normalization; the match/conflict/deletion decision (data-model.md §7, M9), pure + unit-tested
├── policy.ts                   # this feature's own checkUploadPolicy-shaped allowlist (starts from libs/artifacts/src/policy.ts's ALLOWED_TYPES)
├── storage-key.ts               # architectureDocKey(tenantId, sourceId, sha256, ext) — pattern copied from libs/artifacts/src/storage-key.ts, not the function
├── relevance-adapter.ts         # read-time MemoryEntry adapter + on-the-fly computeTags call (data-model.md §6, M1)
└── in-memory/store.ts          # test double, mirrors libs/org-memory/src/in-memory/store.ts

apps/core-api/src/architecture-map/
├── architecture-map.module.ts   # imports ObjectStoreModule; binds ArchitectureMapStore/ArchitectureMapWritePort/ArchitectureRelevancePort to Postgres impls
├── architecture-map.controller.ts   # routes in contracts/http-api.md, including the new admin-only /download route (M4)
├── architecture-map.service.ts      # upload orchestration: policy check → ObjectStore.put (raw) → sha256 dup check (M9 §7a) → outbox enqueue (S2) → 202
├── architecture-ingest-consumer.service.ts   # NEW (S2/R21) — durable consumer: extract → redact → LLM extraction → match/conflict/deletion (data-model.md §7) → event append. Registered ONLY in WorkerAppModule.
├── architecture-ingest-recovery-sweep.ts     # NEW (S2/R21) — ScheduledJob, ownedBy 'sweeps', marks a stalled 'processing' row 'failed'
├── postgres-architecture-map-store.ts   # ArchitectureMapStore impl: event append + projection rebuild, mirrors postgres-memory-store.ts's shape
├── postgres-architecture-map-write-port.ts   # NEW (M8) — implements contracts/architecture-map-write-port.md against the same tables/matching logic
├── postgres-architecture-relevance.ts   # NEW (M1/M2) — implements ArchitectureRelevancePort: read-time tag/embedding query, reuses matchRelevantEntries/rankEntries unchanged
└── test/                         # integration specs: upload/policy, RLS isolation, permission gating (read AND write, M3), re-upload/conflict/deletion flow, download route

libs/diagnosis-agent/src/
├── extraction.mjs               # NEW (M7) — extractArchitecture(model, opts): Agent + structuredOutputSchema, no tools, optional ImageBlock
└── index.mjs                    # +1 export line for extraction.mjs

apps/core-api/src/diagnosis/
└── esm-loader.ts                 # DiagnosisEngine interface + loadDiagnosisEngine() gain extractArchitecture (M7)

apps/core-api/src/org-memory/
├── org-memory-read.service.ts   # findRelevant() extended with the @Optional() ArchitectureRelevancePort merge (research.md R9 revised, M1/M2) — the ONLY org-memory file this feature modifies
└── types.ts / index.ts (libs/org-memory/src/types.ts)  # MemoryEntry gains ageDays/sourceDocumentTitles (optional, additive, M5)

apps/core-api/src/diagnosis/diagnosis.service.ts   # lines 494-524's projection gains ageDays/sourceDocumentTitles when present, and excludes `arch:`-prefixed ids from recordCitation (M5/M6) — the plan's earlier "zero call sites changed" claim is corrected here

libs/persistence/prisma/
├── schema.prisma                 # +5 models (data-model.md)
└── migrations/0059_architecture_map/migration.sql   # 0058 went to the sibling feature, which merged first (research.md R19)

apps/web/src/features/architecture-map/
├── ArchitectureMapPage.tsx        # the map view: elements, relationships, confidence/staleness badges, conflicts
├── UploadArchitectureDocModal.tsx  # includes the supersedesSourceId picker (M9)
└── api/architecture-map.ts

apps/docs/src/pages/architecture-map/ArchitectureMap.tsx ; nav.ts ; App.tsx ; DocsIndex.tsx

libs/diagnosis-agent/local-harness/checks/architecture-map.ts   # seeds a row, asserts query_org_memory surfaces it
```

**Structure Decision**: a new `libs/architecture-map` library (pure types/ports, mirroring
`libs/org-memory`'s own pure/runtime split) plus its NestJS home in
`apps/core-api/src/architecture-map/` — the same shape every other tenant-data feature in this
codebase already uses (org-memory, artifacts, voice), PLUS one root provider in
`WorkerAppModule` for durable ingestion (S2). The files this feature modifies OUTSIDE its own new
module/library, corrected to be exhaustive per the review (M2/M5/M6/M7 all named an
under-scoped or wrong touch point in the original draft): `org-memory-read.service.ts` (the
actual fold-in seam, not `postgres-memory-retriever.ts`), `libs/org-memory/src/types.ts`
(`MemoryEntry`'s two new optional fields), `diagnosis.service.ts` (its projection + citation
fan-out), and `libs/diagnosis-agent/src/index.mjs` + `esm-loader.ts` (the new extraction export).

## Phase ordering (for `/speckit-tasks`)

1. **Foundation**: migration `0059` (5 tables + RLS, `redactedText`/`origin`/`externalKind`/
   `embedding` columns from the start per the review's fixes), `libs/architecture-map`'s
   types/ports/matching (full M9 algorithm)/policy/storage-key (pure, unit-tested in isolation),
   the Postgres store implementation and its module wiring, `ArchitectureMapWritePort`'s
   implementation (M8) and `ArchitectureRelevancePort`'s implementation (M1/M2) from the start —
   these are foundation-layer, not deferred to later phases, since the review's fixes touch the
   schema itself.
2. **US1 ingestion**: upload route (with `supersedesSourceId`, M9) + policy check + `ObjectStore`
   write (raw bytes) + sha256 duplicate short-circuit (M9 §7a) + outbox enqueue (S2, never
   inline); the background-worker consumer (`ArchitectureIngestConsumerService`) + recovery sweep
   (S2/R21); text extraction (native text/markdown/PDF-text-layer path first); `libs/edge-redaction`
   integration writing `redactedText`; the new `libs/diagnosis-agent` `extractArchitecture` export
   (M7) called text-only first; the full match/conflict/deletion algorithm (`data-model.md` §7);
   the ingestion-report read route; the admin-only `/download` route (M4).
3. **US1 continued — vision**: image/PDF-image-layer extraction via `extractArchitecture` with an
   `ImageBlock`; the local-dev fallback behavior when the resolved provider isn't vision-capable
   (`research.md` R5/R18).
4. **US2 consumption**: `OrgMemoryReadService.findRelevant()` extended with the `@Optional()`
   `ArchitectureRelevancePort` merge and its own inner timeout (`research.md` R9 revised);
   `MemoryEntry`'s two new optional fields; `diagnosis.service.ts`'s projection + citation-fan-out
   fix (M5/M6); the local-harness scenario.
5. **US3 correction**: the map read route (member-gated, M3); element/relationship
   `PATCH`/manual `POST`/revert routes; permission gating tests on EVERY route including reads
   (admin vs. member vs. non-member-of-this-org, M3).
6. **US4 re-ingestion**: conflict creation and the `resolve` route; the re-upload-revises-in-
   place path end to end, including the byte-identical-duplicate and deletion-on-supersession
   paths (M9).
7. **US5 staleness**: `lastObservedAt`/`ageDays` surfaced in both the map view and the
   agent-facing read (already modeled from the start in `data-model.md`, so this phase is
   UI/response-shape work, not schema work).
8. **Docs and web UI**: `ArchitectureMapPage.tsx` (incl. the `supersedesSourceId` picker), the
   docs-site page + nav/registry entries, annotated screenshots, deployed walkthrough.

## Complexity Tracking

No constitution violations. Recorded design choices against the spec's own initial framing (not
violations, resolved ambiguities/gaps the senior design review required be closed with real
mechanism, not prose):

- The spec's Assumptions section originally described reuse of "the existing memory retrieval
  seam" without specifying whether that meant a shared table or a shared function; Clarifications
  Q4 (and `research.md` R6/R9) resolve it as a shared function over separate tables, specifically
  because FR-017's "without per-consumer work" is a stronger requirement than a
  same-shaped-but-separate port would satisfy. The review (M1/M2) found the FIRST specification
  of that shared-function extension didn't actually work (wrong predicate, wrong file) — fixed in
  place, same underlying design decision, corrected mechanism.
- Re-upload identity (FR-015) is resolved as an explicit, uploader-stated `supersedesSourceId`
  rather than an inferred one (M9) — a deliberate rejection of "clever" inference (filename/
  timing-based) in favor of a mechanism that is always correct, at the cost of one extra field a
  human fills in only when it matters.
- This feature's `ArchitectureMapWritePort` contract (M8) is now the authoritative interface the
  sibling `20260825-architecture-auto-mapping` feature must conform to, including two vocabulary
  corrections to that feature's own draft (`elementType` closed-set + `externalKind`, and
  `relationshipType: 'depends_on'` not `'depends-on'`) — a coordination cost accepted because this
  feature owns the persisted schema and a second, parallel vocabulary would be worse.
