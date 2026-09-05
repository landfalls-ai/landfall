> # ⏳ SPECIFIED ONLY, NEVER PLANNED OR IMPLEMENTED
>
> **Verified 2026-09-05: no code exists for this feature.** This directory holds
> `spec.md` and nothing else — no `plan.md`, no `tasks.md`, no `research.md` — and
> no commit touching it has ever touched a file under `apps/` or `libs/`.
> A search of the whole monorepo for its central concept returns nothing.
>
> It is one of a **trio of related specs written on 2026-08-25** that share this
> state: `20260825-architecture-map` (an organization's correctable architecture
> model), `20260825-architecture-auto-mapping` (deriving that model from connected
> integrations instead of uploads), and `20260825-vendor-status-watch` (watching
> external dependencies against that model). They build on each other in that
> order and none of the three was carried past `/speckit.specify`.
>
> The date is not the signal — `20260825-service-extraction-roadmap`, specified
> the same day, shipped in PR #2008. This trio simply stopped.
>
> **Read it as a design proposal, not as documentation of the system.** If it is
> picked up, it needs `/speckit.plan` and `/speckit.tasks` before any code.

---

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
  FR-018 — this is an expected occurrence, not an exceptional one.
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
  document each piece of extracted content came from.
- **FR-004**: The system MUST reject material it cannot process, stating why, rather than
  accepting it and silently extracting nothing.
- **FR-005**: The system MUST report what an ingestion actually produced, including when it
  produced nothing.
- **FR-006**: Uploaded source material MUST be retained and retrievable, so extracted content
  can be checked against the original.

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
  content it previously produced rather than creating a parallel duplicate.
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
  case, not an edge case.
- **FR-023**: Upload, correction, and deletion of architecture material MUST be audited.
- **FR-024**: Deleting a source document MUST remove it and the map content derived from it
  from current use, while leaving historical incident records intact.

### Key Entities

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
- **The existing memory retrieval seam is reused, not duplicated.** The platform already has
  one read path that the diagnosis agent, the in-room chat lookup, and the external tool
  surface all share. Architecture context reaches all three by going through it. A second,
  parallel retrieval mechanism for architecture is explicitly rejected.
- **The existing object storage is reused** for uploaded material; no new storage layer.
- **The existing confidence vocabulary is reused** for FR-009 rather than a competing one.
  A human-stated architecture document and a machine-inferred dependency are precisely the
  distinction that vocabulary already draws.
- **Diagram handling scope for v1**: text-encoded diagram formats are extracted structurally.
  Extraction of architecture from raster images of diagrams is in scope as a requirement
  (FR-001) but is expected to be lower fidelity; the plan phase must decide whether it ships
  in the first increment or is explicitly deferred with the UI saying so.
- **Permission model**: correcting the map is treated as an organization-configuration-level
  permission, not a per-incident one. Reading it is available to all organization members.
- **Out of scope for v1**: automatic derivation of the map from connected integrations (the
  sibling feature), and any use of the map to trigger incidents (the sibling status-watch
  feature). Also out of scope: exporting the map to third-party diagramming tools.

## Dependencies

- Existing per-organization tenant isolation and role-based permissions.
- Existing object storage.
- Existing institutional-memory retrieval path, as upgraded by
  `20260823-grandbo-memory-architecture`.
- Existing audit infrastructure.

## Definition of Done additions

Per the project constitution's docs requirement (v1.1.0/v1.2.0), this feature is not Done
without a public docs-site setup guide covering the upload flow and the map view, with
annotated screenshots, registered in the docs navigation and index.

This feature is not an externally-facing *integration*, so the remaining three integration
Definition-of-Done items (dynamic agent access via the signal catalog, incident-triggering,
and the Integrations Architecture page) do not apply here. They **do** apply to the sibling
`20260825-vendor-status-watch` feature, which is one.
