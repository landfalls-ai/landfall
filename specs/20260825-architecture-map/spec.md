# Feature Specification: Architecture Map — a visible, correctable model of the organization's architecture

**Feature Branch**: `20260825-architecture-map`
**Created**: 2026-08-25
**Status**: Draft
**Input**: User description: "An organization can add documents and architecture charts describing its architecture — code, infrastructure, or security — and it is added to org memory and taken under consideration when starting a new incident investigation." Plus the operator's follow-up decision (2026-08-25): "In general, the map is a visible correctable artifact. It can be uploaded or created by scraping, and it can be updated on rescraping trigger or new artifact uploaded."

## Context and scope boundary

This feature defines **the Architecture Map itself** — one durable, per-organization artifact
that models what the org runs and what depends on what, which a human can see and correct,
and which feeds every investigation.

It ships **one** way to populate that map: **human-supplied documents and diagrams**.

A sibling feature (`20260825-architecture-auto-mapping`) adds a second ingestion path that
derives map content by reading the org's already-connected integrations. That feature depends
on this one and writes into the same artifact; it does **not** define a second, parallel map.
A third sibling (`20260825-vendor-status-watch`) consumes the map and adds nothing to it.

The operator's decision that the map is a single visible, correctable artifact fed by both
paths is the reason the artifact is specified here, separately from either ingestion path,
rather than being an implementation detail of whichever path happened to be built first.

## Clarifications

### Session 2026-08-25 (operator)

- **The map is a visible, correctable artifact** — not an invisible bundle of memory entries.
  A human can look at it, disagree with it, and fix it. This is a hard requirement, not a
  later enhancement: it is what makes an inferred or stale map safe to feed into an
  investigation at all.
- **Two ingestion paths, one artifact** — upload and scraping both write into the same map.
- **The map is updated, not replaced** — a rescrape trigger or a newly uploaded artifact
  revises the existing map and preserves human corrections. See FR-014.

### Session 2026-09-10 (autonomous — no human available; answered from `PRODUCT_PLAN.md`, this
spec's own text, `EDGE_AGENT_INTEGRATION.md`, and a live audit of `libs/org-memory`,
`libs/artifacts`, `libs/edge-redaction`, `libs/diagnosis-agent`, and the RBAC/migration/RLS
conventions actually in `dev`. Each answer is a plan-shaping decision the spec's own text
already assigned to "the plan phase" or left as an unstated mechanism — none is a business/
strategy fork, so none is deferred to `needs-human`.)

- **Q1 (extraction mechanism, FR-003): How is architecture content extracted from an uploaded
  document?** → **A: one LLM-based structured-extraction call, for every input type** (text
  document, text-encoded diagram, or image), reusing the diagnosis agent's own model-provider
  selection plumbing (`apps/core-api/src/diagnosis/resolve-model-provider.ts`'s
  `resolveModelProviderConfig()`, which already picks ollama/bedrock/anthropic/openai-compatible
  from `AppConfigService`, and `libs/diagnosis-agent/src/model.mjs`'s `buildModel()`, which turns
  that config into a `@strands-agents/sdk` `Model`) rather than building a bespoke deterministic
  parser per notation (C4-as-code, Mermaid, PlantUML, free-text runbook, infra-topology export)
  or a second "which LLM and how do I authenticate" mechanism. No such parser or
  LLM-document-extraction pipeline exists anywhere in the codebase today (confirmed by a
  full-repo search) — buy-over-build has nothing off-the-shelf to adopt for "understand what
  this document says about my architecture," and one prompt handling every notation uniformly
  is less surface area than N per-format parsers with no evidence any one of them would be more
  reliable. Applied to FR-003. See `research.md` R5.
- **Q2 (diagram-image fidelity, Assumptions): does raster-image diagram extraction ship in v1,
  as the spec's own "Diagram handling scope for v1" note assigns to the plan phase?** →
  **A: yes, ships in v1**, via the same extraction call from Q1 given an image content block
  instead of (or alongside) text — Claude's Messages API already accepts image input, so this
  is reuse of the Q1 mechanism, not a second OCR pipeline. Output from an image input is
  recorded at `unconfirmed` confidence and the map UI names the fidelity gap per FR-020,
  matching this spec's own expectation that image-derived content is "expected to be lower
  fidelity." Deferring it would have required standing up more infrastructure (a separate OCR
  step), not less. Applied to the Assumptions section (replaces the open "plan phase must
  decide" note).
- **Q3 (secret handling, FR-022): does a detected credential block the upload, or does
  ingestion continue?** → **A: ingestion continues; the credential is redacted before
  anything is persisted, and the detection is surfaced to the uploading admin as part of the
  ingestion report (FR-005), not as a rejection.** Reuses `libs/edge-redaction` (the
  gitleaks-corpus + ported-pattern scanner already used to keep credentials out of postmortem
  records and Edge captures) against any text the ingestion pipeline extracts from the
  document (its own text, or OCR/vision-extracted text from an image/PDF) — following that
  library's existing fail-closed idiom (redact, then verify no residual secret survives). This
  resolves the tension the spec's own edge case leaves open: FR-006 requires the source material
  stay "retained and retrievable," but every org member can read the map (FR-010), so a live
  credential sitting in something every member reads would be a standing exposure to the whole
  org, not a contained one. **Superseded by the operator's 2026-09-10 retention decision (M4/
  S10, see the Clarifications entry above)**: rather than redacting the retained original
  in place (impossible for a PDF/image's raw bytes regardless), the RAW original is retained
  and downloadable by an admin only; the REDACTED extracted text — always the output of this
  scan — is what every other member reads. Both FR-006 (retained) and this secret-handling
  requirement (never exposed to the whole org) hold simultaneously because they now target two
  different readers, not because the retained artifact is itself redacted. A document with no
  extractable text layer at all (rare for architecture material) has nothing for the scanner to
  see, which is the same documented residual limitation `edge-redaction`'s own header already
  states, not a new gap this feature introduces. Applied to FR-006, FR-022, and the "document
  contains secrets" edge case.
- **Q4 (data model, Assumptions "existing memory retrieval seam is reused, not duplicated"):
  does the Architecture Map live in `OrgMemoryEntry`, or in new dedicated tables?** →
  **A: new dedicated tables** (`Architecture Source` / `Architecture Element` /
  `Architecture Relationship` / `Correction` / `Conflict`, per this spec's own Key Entities).
  `OrgMemoryEntry` (shipped by `20260823-grandbo-memory-architecture`) is a flat, independent
  fact list — one row per subject, no relational structure between rows — while an
  `Architecture Relationship` is by definition a directed edge between two named elements;
  forcing that graph shape into a table designed as an unlinked fact list would be a riskier
  retrofit of a just-shipped feature than adding new, purpose-built tables that reuse its
  *conventions* verbatim: the `established`/`unconfirmed` confidence vocabulary
  (`@landfall/mcp-gateway`'s `Confidence` type, already reused by org-memory itself), the same
  tenant-scoped RLS migration boilerplate, and the same provenance/audit shape. FR-017 requires
  the *same retrieval path* to reach every existing consumer "without per-consumer work" — that
  is a stronger claim than a new sibling port would satisfy (a sibling port still needs each of
  the three existing call sites touched once each). It is satisfied literally: the ONE function
  three call sites already share, `MemoryRetriever.findRelevant()`, is extended to also read the
  new architecture tables and fold matches into the same fused, ranked result — read-time-
  adapted into the existing entry shape (an Architecture Element of type `service`/
  `external_dependency` reads as `subjectType: 'service'`/`'vendor'`; a Relationship as
  `'dependency'` — types `OrgMemoryEntry` already has) — behind its own inner timeout so a
  failure there degrades to exactly today's org-memory-only result, never the reverse. No new
  port, no new tool, no touched call site: all three existing consumers (the diagnosis tool,
  chat-reaction, the MCP incident-reader) receive architecture content the moment this one
  function does, which is what "without per-consumer work" requires. **Coordination point for
  the sibling
  `20260825-architecture-auto-mapping` (#2028):** these new tables, not `OrgMemoryEntry`, are
  the one shared artifact both features write into — #2028's plan must target this schema
  rather than introducing a second one. Applied to the Assumptions section and Key Entities.
- **Q5 (permission model, Assumptions "correcting the map is an organization-configuration-
  level permission"): which concrete mechanism gates it?** → **A: the same `PoliciesGuard` +
  `@RequirePermission('admin', { objectType: 'organization', param: 'slug' })` OpenFGA pattern
  already gating the Settings → Governance admission-gate toggle (migration `0055`,
  `governance-settings.controller.ts`)** — i.e., the org's OpenFGA `admin` relation, not a new
  bespoke permission relation invented for this feature. Uploading a document and correcting
  map content both require it (both are org-configuration writes); viewing the map (FR-010)
  only requires the existing baseline authenticated-org-member read gate every other org-wide
  read surface uses, with no `PoliciesGuard` involved. This resolves User Story 3 Scenario 4
  concretely. Applied to the Assumptions section.

### Session 2026-09-10 (continued — mandatory senior design review, operator + autonomous resolution)

The plan-phase design review (adversarial, verified against live source) found nine must-fix and
ten should-fix issues. One was a genuine product decision, put to the operator; the rest were
mechanism gaps in the plan/data-model/contracts, fixed there (`research.md` R14-R22,
`data-model.md` §6/§7/§9, `contracts/*.md`) without reopening this spec's own FRs, except where
noted below.

- **Retention (M4/S10, operator decision)**: the map **retains the raw original uploaded file**;
  downloading it is **admin-only**. Regular members read the redacted extracted text (already
  required by FR-022) — never the raw bytes. This resolves FR-006's "retained and retrievable"
  requirement precisely: retained for admins (raw), retrievable for everyone (redacted).
  Superseding the prior "redacted original only" framing. See FR-006 and FR-022 below.
- **Re-upload identity (M9)**: FR-015's "re-ingesting an updated version of an already-ingested
  source" is now resolved by an EXPLICIT `supersedesSourceId` the uploader states at upload time
  (picked from the existing sources list) — never inferred from filename (already documented
  elsewhere in this spec as untrusted display text) or from upload timing. A byte-identical
  re-upload (same sha256) is a documented no-op, not a re-extraction — this is what keeps
  wording-drift across two LLM extraction runs over the same bytes from ever being mistaken for a
  contradiction. See FR-015 below and `data-model.md` §7 for the full algorithm.
- **Read permission (M3)**: FR-010's "viewable by organization members" is gated by the org's
  `member` OpenFGA relation via `PoliciesGuard` (the real Grandbo pattern), not the
  `SessionAuthGuard`-only baseline an earlier Clarifications answer (Q5) incorrectly described as
  the existing convention. An unpinned session spans every org its owner belongs to, so a
  member-relation check is required to stop a cross-tenant read, not merely RLS. See FR-010 and
  the Assumptions section (Q5 revision) below.
- **Size limitation named explicitly (S3)**: the existing 5 MiB upload cap (already implied by
  reuse of `libs/artifacts`' allowlist/size policy) is now stated directly as a v1 limitation
  rather than only appearing in `research.md` — see Assumptions.
- **Docs-site requirement formalized as an FR (S8)**: previously stated only in the "Definition of
  Done additions" section; now also FR-025 below, per the constitution's own DoD-items-are-FRs
  expectation.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An organization uploads its architecture documentation (Priority: P1)

An admin uploads the architecture material the org already has — a C4 diagram, an
infrastructure topology export, a design doc, a security/threat model, a runbook — and tags
each one as describing code, infrastructure, or security. Landfall accepts it, extracts the
architecture it describes, and shows the admin what it understood.

**Why this priority**: Nothing else in this feature exists without an ingestion path. This is
also the highest-trust source of architecture content in the product — a human deliberately
stating how their system is built.

**Independent Test**: Upload one architecture document to an org with an empty map. Confirm
the document is stored, the extracted content is visible in the map, and the map cites the
document it came from.

**Acceptance Scenarios**:

1. **Given** an org with no architecture content, **When** an admin uploads an architecture
   document and classifies it as `infrastructure`, **Then** the document is stored and the
   architecture it describes appears in the org's Architecture Map.
2. **Given** an uploaded document, **When** a member views any map content derived from it,
   **Then** that content names the source document, so a reader can check the claim against
   the original.
3. **Given** a file type the system cannot extract architecture from, **When** it is uploaded,
   **Then** the upload is rejected with a reason naming what is supported — never silently
   accepted and then ignored.
4. **Given** an upload that succeeds but from which no architecture content could be
   extracted, **When** the admin views the result, **Then** the system says so explicitly
   rather than reporting a successful import that added nothing.

---

### User Story 2 - The investigating agent starts with the org's architecture in hand (Priority: P1)

An incident opens. Before anyone types anything, the investigation already knows which
services exist, what they depend on, and which of those dependencies are external — because
the org's Architecture Map is retrieved as context the same way institutional memory already is.

**Why this priority**: This is the entire point. A map nobody reads during an incident is
documentation, not a product capability.

**Independent Test**: Populate a map with a known dependency (service X depends on vendor Y).
Open an incident naming service X. Confirm the investigation surfaces the dependency on Y
without a human mentioning it.

**Acceptance Scenarios**:

1. **Given** a populated Architecture Map, **When** an investigation begins on a service the
   map describes, **Then** the relevant architecture content is available to the investigating
   agent as context.
2. **Given** architecture content that is retrieved and used, **When** the agent states
   something that rests on it, **Then** the source is attributable — a reader can tell the
   claim came from the org's own architecture material and which document stated it.
3. **Given** an org with an empty Architecture Map, **When** an investigation begins,
   **Then** it proceeds exactly as it does today — an empty map degrades to current behavior
   and never blocks or delays an investigation.
4. **Given** architecture retrieval is slow or failing, **When** an investigation begins,
   **Then** it proceeds without that context rather than waiting on it, identically to how a
   failed institutional-memory lookup already degrades.

---

### User Story 3 - A human sees the map and corrects it (Priority: P1)

A member opens the Architecture Map and reads it as a picture of their system. Something is
wrong — a service that was decommissioned last quarter, a dependency that never existed, a
diagram that was accurate two reorganizations ago. They fix it, and the fix sticks.

**Why this priority**: P1, equal to the ingestion path, on the operator's explicit decision.
An architecture model the org cannot inspect is one nobody can trust, and a wrong model fed
confidently into an incident is worse than no model at all. Correctability is what makes the
whole feature line safe — including the inferred content the sibling auto-mapping feature
will add.

**Independent Test**: Introduce a deliberately wrong entry into a map. Confirm a member can
find it, correct it, and that the correction is what the investigation subsequently sees.

**Acceptance Scenarios**:

1. **Given** a populated map, **When** a member views it, **Then** they can see its content as
   a structured whole — the services, the dependencies between them, and where each came from
   — not only as isolated search results.
2. **Given** map content a member knows to be wrong, **When** they correct or remove it,
   **Then** subsequent investigations use the corrected content.
3. **Given** map content a member knows to be wrong, **When** they correct it, **Then** the
   correction is attributed to them and the previous content remains on the record, so an
   incorrect "correction" can itself be reviewed and undone.
4. **Given** a member without permission to change org-wide configuration, **When** they view
   the map, **Then** they can read it but not alter it.

---

### User Story 4 - Re-uploading updates the map instead of duplicating it (Priority: P2)

Six months later the org's architecture has changed and someone uploads the new version of
the same diagram. The map reflects the new reality — it does not accumulate two contradictory
generations of the same architecture side by side.

**Why this priority**: P2 because a map can deliver value before update semantics are perfect,
but not much later — this is exactly how an architecture model rots into being untrustworthy,
which would undermine User Story 3's whole premise.

**Independent Test**: Upload a document, then upload a revised version of the same document
with one dependency changed. Confirm the map shows the new dependency, does not show the
removed one as still current, and retains the history of both.

**Acceptance Scenarios**:

1. **Given** a document already ingested, **When** a newer version of that same document is
   uploaded, **Then** the map content it produced is revised in place rather than duplicated.
2. **Given** a revision that contradicts existing map content, **When** it is ingested,
   **Then** the contradiction is surfaced for a human to settle rather than being resolved
   silently in either direction.
3. **Given** map content a human corrected by hand, **When** a later ingestion would overwrite
   that correction, **Then** the human correction is not silently discarded — see FR-014.

---

### User Story 5 - Stale architecture is visibly stale (Priority: P3)

An admin looking at the map can tell which parts of it are current and which rest on material
nobody has touched in a year.

**Why this priority**: P3 — real, but the map is useful before this exists, and the highest-
value staleness signal (a document's own age) is available without any additional mechanism.

**Independent Test**: Ingest content from a document with an old timestamp. Confirm its age is
visible to a reader of the map and available to the investigation as a qualifier.

**Acceptance Scenarios**:

1. **Given** map content derived from material last updated long ago, **When** a member views
   it, **Then** its age is visible.
2. **Given** stale map content, **When** it is used as investigation context, **Then** its age
   travels with it, so the agent does not present year-old architecture as current fact.

---

### Edge Cases

- A document describes a service that appears nowhere else in the org's telemetry or repos.
  It is still recorded — the map is the org's stated architecture, and a gap between stated
  and observed architecture is itself a finding worth surfacing, not an error to suppress.
- Two documents uploaded on the same day contradict each other. Neither is automatically
  authoritative; the contradiction is surfaced (FR-013).
- A document is uploaded that contains secrets (a config dump with live credentials). See
  FR-022 — this is an expected occurrence, not an exceptional one; the credential is redacted
  before persistence and the admin is told, per Clarifications Q3 — the upload is not rejected.
- A very large document (a several-hundred-page architecture PDF) is uploaded. Ingestion must
  either complete or fail cleanly with a stated reason; it must never appear to succeed while
  having processed only part of the file.
- An upload is deleted after its content has been used in an investigation. The historical
  incident record must remain readable — an incident's own timeline is immutable and does not
  retroactively lose content because a source document was later removed.
- A diagram image is uploaded that is illegible or contains no extractable architecture. See
  User Story 1, scenario 4.
- The map is empty. Every consumer must treat this as normal (User Story 2, scenario 3).

## Requirements *(mandatory)*

### Functional Requirements

**Ingestion**

- **FR-001**: An organization MUST be able to upload architecture material: text documents,
  diagram files, and images of diagrams.
- **FR-002**: Each uploaded item MUST carry a domain classification of `code`,
  `infrastructure`, or `security`. Where the system can infer the domain it MUST still let a
  human override it.
- **FR-003**: The system MUST extract architecture content — services, dependencies between
  them, and external dependencies — from uploaded material, and MUST record which source
  document each piece of extracted content came from. Extraction is one LLM-based structured-
  extraction call per document (text or image input), not a per-format deterministic parser —
  see Clarifications Q1.
- **FR-004**: The system MUST reject material it cannot process, stating why, rather than
  accepting it and silently extracting nothing.
- **FR-005**: The system MUST report what an ingestion actually produced, including when it
  produced nothing.
- **FR-006**: Uploaded source material MUST be retained and retrievable, so extracted content
  can be checked against the original. Per the operator's retention decision (Clarifications
  2026-09-10 continued, M4/S10): the RAW original file is retained and is downloadable by an
  organization admin only; every other reader is served the redacted extracted text (FR-022),
  never the raw bytes.

**The map as an artifact**

- **FR-007**: The system MUST maintain one Architecture Map per organization, holding the
  org's services, the dependencies between them, and its external dependencies.
- **FR-008**: Every piece of map content MUST carry its provenance — which source it came
  from, which ingestion path produced it (uploaded, derived, or human-entered), and when.
- **FR-009**: Every piece of map content MUST carry a confidence level distinguishing content
  a human stated or confirmed from content the system inferred.
- **FR-010**: The map MUST be viewable by organization members as a structured whole showing
  services, their dependencies, and each item's provenance and confidence.
- **FR-011**: Members with the appropriate permission MUST be able to correct, add, and remove
  map content directly.
- **FR-012**: Human corrections MUST be attributed and reversible: the prior content stays on
  the record and a correction can be undone.
- **FR-013**: When newly ingested content contradicts existing map content for the same
  subject, the system MUST surface the conflict for a human to settle rather than silently
  choosing a winner.
- **FR-014**: When an ingestion would overwrite content a human has explicitly corrected, the
  human correction MUST take precedence and the incoming content MUST be surfaced as a
  conflict (FR-013) rather than applied. A map that quietly discards its operator's
  corrections on the next scheduled run is unusable — this rule is what makes User Story 3's
  "the fix sticks" true in the presence of the sibling auto-mapping feature.
- **FR-015**: Re-ingesting an updated version of an already-ingested source MUST revise the
  content it previously produced rather than creating a parallel duplicate. Per Clarifications
  2026-09-10 continued (M9): the uploader states which prior source this upload updates
  (`supersedesSourceId`) explicitly — this is never inferred from filename or upload timing. A
  re-upload of byte-identical content (same sha256) MUST be treated as a no-op, not a fresh
  extraction — running extraction twice over identical bytes can produce differently-worded
  output from the same underlying LLM call, and re-running it would manufacture a false
  contradiction where none exists.
- **FR-016**: The age of the material each piece of map content rests on MUST be visible to a
  reader and available to consumers of the map.

**Consumption**

- **FR-017**: Architecture Map content MUST be available as context to an investigation
  through the same retrieval path institutional memory already uses, so that every existing
  consumer of that path receives it without per-consumer work.
- **FR-018**: A failed, slow, or empty architecture retrieval MUST degrade exactly as a failed
  institutional-memory lookup already does — the investigation proceeds without it. Retrieving
  architecture context MUST NOT be able to delay or block the start of an investigation.
- **FR-019**: When map content informs an agent's stated conclusion, the source MUST be
  attributable in the room.
- **FR-020**: Map content used as context MUST carry its confidence (FR-009) and age (FR-016),
  so that inferred or stale architecture is not presented to responders as confirmed fact.

**Security and tenancy**

- **FR-021**: Architecture material and map content MUST be isolated per organization, subject
  to the same tenant-isolation guarantees as all other tenant data.
- **FR-022**: Uploaded material MUST be scanned for credentials and other secrets on
  ingestion, and a detection MUST be surfaced to the uploading admin. Architecture documents
  are a realistic vector for a config dump containing live credentials; this is an expected
  case, not an edge case. Per Clarifications Q3: any text the ingestion pipeline extracts from
  the document MUST be run through the existing `libs/edge-redaction` scanner and detected
  secrets redacted BEFORE persistence — a detection surfaces as a report to the uploader, not
  as a rejection, and never blocks ingestion.
- **FR-023**: Upload, correction, and deletion of architecture material MUST be audited.
- **FR-024**: Deleting a source document MUST remove it and the map content derived from it
  from current use, while leaving historical incident records intact.

**Documentation**

- **FR-025**: This feature MUST ship a public docs-site setup guide (upload flow, reading
  confidence/staleness, correcting the map) with annotated screenshots, registered in the docs
  navigation and index — per the constitution's docs requirement (v1.1.0/v1.2.0) and formalized
  here as an FR per Clarifications 2026-09-10 continued (S8), rather than living only in the
  "Definition of Done additions" section below.

### Key Entities

Per Clarifications Q4, these are new, dedicated tables — not an extension of org-memory's
`OrgMemoryEntry` — reusing that feature's confidence vocabulary and tenant-isolation
conventions, not its schema. This is the shared artifact the sibling
`20260825-architecture-auto-mapping` feature (#2028) must write into.

- **Architecture Source**: One piece of ingested material. Its origin (an uploaded file, a
  link, or — in the sibling feature — a connected integration), its domain classification,
  when it was last updated, and who supplied it.
- **Architecture Element**: One thing in the map — a service, a component, a data store, or an
  external dependency. Carries its identity, its provenance, its confidence, and the Sources
  that attest to it.
- **Architecture Relationship**: A directed dependency between two Elements. Same provenance
  and confidence properties as an Element; the edges are as important as the nodes and are
  what makes vendor-dependency reasoning possible for the sibling status-watch feature.
- **Correction**: A human's deliberate change to an Element or Relationship. Attributed,
  reversible, and authoritative over subsequent ingestion (FR-014).
- **Conflict**: Two irreconcilable claims about the same subject, awaiting human resolution.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An admin can upload an architecture document and see the resulting map content
  in a single sitting, without assistance from Landfall staff.
- **SC-002**: For an org with a populated map, an investigation into a mapped service surfaces
  that service's mapped dependencies without a human stating them.
- **SC-003**: A member who spots incorrect map content can correct it in under a minute, and
  the next investigation uses the corrected content.
- **SC-004**: A human correction survives a subsequent ingestion of the same subject — verified
  by re-ingesting a source that contradicts a correction and confirming the correction stands
  and the conflict is raised.
- **SC-005**: Every piece of map content presented in an investigation can be traced by a
  reader back to the source that produced it.
- **SC-006**: An org with an empty map experiences no measurable change in investigation
  start-up behavior compared to before this feature shipped.
- **SC-007**: An uploaded document containing a credential is flagged to the uploader at
  ingestion time, in a test using a document seeded with a synthetic credential.

## Assumptions

- **Sequencing**: This feature is built on the hybrid lexical + vector retrieval delivered by
  `20260823-grandbo-memory-architecture`, and is sequenced after it merges. Building
  architecture retrieval on the prior keyword-only matching would ship a known retrieval-
  quality defect on day one — the very defect that feature exists to fix.
- **The existing memory retrieval seam is reused literally, not just in pattern** (Clarifications
  Q4). `MemoryRetriever.findRelevant()` is the one function the diagnosis agent, the in-room
  chat lookup, and the external MCP tool surface already all call; it is extended to also read
  the new architecture tables (see Key Entities) and fold matches into its existing fused,
  ranked result, read-time-adapted into the entry shape those three callers already understand.
  No new port, no new agent tool, no touched call site — FR-017's "without per-consumer work" is
  satisfied exactly. A second, parallel retrieval *mechanism* is explicitly rejected; a second
  *table* is not — the two are different questions, and the graph shape a Relationship needs
  (two named, FK'd endpoints) does not fit `OrgMemoryEntry`'s flat, unlinked-fact-per-row schema.
- **The existing object storage is reused** for uploaded material — the shared `ObjectStore`
  port (`apps/core-api/src/object-store/`, S3-backed) that `ArtifactsService` and voice
  recordings already bind to, as a third consumer with an org-scoped (not incident-scoped) key
  prefix; no new storage layer.
- **The existing confidence vocabulary is reused** for FR-009 rather than a competing one.
  A human-stated architecture document and a machine-inferred dependency are precisely the
  distinction that vocabulary already draws (`established`/`unconfirmed`, per
  `@landfall/mcp-gateway`'s `Confidence` type, already reused verbatim by org-memory itself).
- **Diagram handling scope for v1** (resolved, Clarifications Q2): text-encoded diagram
  formats are extracted structurally via the LLM extraction call (Q1); raster images of
  diagrams ship in v1 too, via the same call given an image input, recorded at `unconfirmed`
  confidence with the fidelity gap visible per FR-020 — not deferred.
- **Permission model** (resolved, Clarifications Q5; corrected 2026-09-10 continued, M3):
  correcting the map, and uploading to it, require the org's OpenFGA `admin` relation via the
  existing `PoliciesGuard` + `@RequirePermission('admin', { objectType: 'organization' })`
  pattern (the same one gating Settings → Governance). **Reading it also requires `PoliciesGuard`**
  — `@RequirePermission('member', { objectType: 'organization' })`, the real pattern
  `OrgMemorySummaryController`/`OrgMemoryIncidentHistoryController` already use. Q5's original
  answer described reading as needing only a `SessionAuthGuard`-only baseline "every other
  org-wide read surface already uses" — verified false: `SessionAuthGuard` alone permits an
  unpinned session (one that legitimately spans every org its owner belongs to) to read ANY org's
  map by slug, since RLS is scoped to whatever tenant the slug resolves to, not to whether the
  caller is actually a member of it. The `member` relation check is what actually stops that.
- **Upload size cap is a stated v1 limitation** (Clarifications 2026-09-10 continued, S3): the
  reused `libs/artifacts` allowlist/size policy's existing 5 MiB cap applies to architecture
  uploads too. A several-hundred-page architecture PDF (this spec's own edge-case example) will
  routinely exceed it and must be rejected cleanly (FR-004) — splitting the document or waiting
  for a future increase (justified by a real customer document, not speculatively) are the v1
  workarounds; there is no bespoke, larger cap for this feature.
- **Out of scope for v1**: automatic derivation of the map from connected integrations (the
  sibling feature), and any use of the map to trigger incidents (the sibling status-watch
  feature). Also out of scope: exporting the map to third-party diagramming tools.

## Dependencies

- Existing per-organization tenant isolation (RLS) and the `PoliciesGuard`/OpenFGA
  authorization mechanism (Clarifications Q5).
- Existing object storage (`ObjectStore` port / `S3ObjectStore`, Clarifications Q4/Assumptions).
- Existing institutional-memory retrieval function `MemoryRetriever.findRelevant()`, as
  upgraded by `20260823-grandbo-memory-architecture` — extended in place to fold in architecture
  content (Clarifications Q4), not a new port and not a shared table.
- Existing secret-redaction engine (`libs/edge-redaction`, Clarifications Q3).
- Existing audit infrastructure (the global audit interceptor; no per-feature wiring needed).

## Definition of Done additions

Per the project constitution's docs requirement (v1.1.0/v1.2.0), this feature is not Done
without a public docs-site setup guide covering the upload flow and the map view, with
annotated screenshots, registered in the docs navigation and index.

This feature is not an externally-facing *integration*, so the remaining three integration
Definition-of-Done items (dynamic agent access via the signal catalog, incident-triggering,
and the Integrations Architecture page) do not apply here. They **do** apply to the sibling
`20260825-vendor-status-watch` feature, which is one.
