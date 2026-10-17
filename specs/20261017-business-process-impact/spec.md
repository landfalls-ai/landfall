# Feature Specification: Business-process impact mapping

**Feature Branch**: `20261017-business-process-impact`
**Created**: 2026-10-17
**Status**: Implemented (PR pending) <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. Update when the feature merges. -->
**Input**: Operator request 2026-10-17: "map and conclude (second brain) and real time about business processes that may be affected because of an incident, and after incidents try to map and conclude business processes. It is hard for non-technical people to understand the implication on the business, in terms of business processes, of a technical incident." Research: artifact `https://claude.ai/artifact/71XVLd7ENawR1s3yMjWLHt`. The operator then asked to continue autonomously, so the three open decisions in that research were taken at their recommended values (see Clarifications).

## The problem

Landfall knows the technical blast radius of an incident: which services, data stores and external dependencies are involved. A manager, executive or support lead cannot read that. They need to know which parts of the business are hurt: "customers cannot pay", "tonight's payroll run is at risk". Today the manager brief says either a copied claim or "customer impact has not been quantified". The second brain learns architecture after each incident but has no model of business processes, so the continuity lessons the operator asked for on 2026-10-02 have nothing to attach to.

## Clarifications

### Session 2026-10-17 (autonomous; answered from the research artifact's recommendations)

- Q1: Extend the existing architecture map with a business-process kind, or build a separate store? → **A: extend the map.** A process is a node in the same graph, linked to the technical resources it relies on with the map's existing dependency relationship. Provenance, human correction, conflicts, tenant isolation and the "why" view all apply unchanged.
- Q2: Do `at-risk` processes appear in the manager brief? → **A: yes, as clearly labeled working theories.** They never enter the forwardable stakeholder paragraph.
- Q3: Who confirms a process link? → **A: organization administrators.**

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A manager sees which business processes an incident affects (Priority: P1)

An incident opens on a data store. A manager who cannot read technical findings opens the manager brief or the room and sees a "Business impact" section: Checkout is affected (there is evidence customers cannot pay), Order tracking and Payroll run are at risk (they depend on affected systems but nothing has failed yet). Each entry says why it is listed, as a short path from the process down to the failing system.

**Why this priority**: this is the whole point of the request. Without it nothing else in the feature is visible.

**Independent Test**: with a small catalog of processes linked to services, mark one service affected in an incident and confirm the brief and the room list exactly the processes that depend on it, correctly labeled, each with its path. Delivers value even if the catalog was entered by hand.

**Acceptance Scenarios**:

1. **Given** Checkout depends on payments-api and payments-api depends on orders-db, **When** an incident affects orders-db, **Then** Checkout, and any other process reaching orders-db through any chain of dependencies, appears in Business impact with a path such as "Checkout → payments-api → orders-db".
2. **Given** a process is reachable only through a dependency and no signal shows it failing, **When** the brief is produced, **Then** it is labeled `at-risk` and described as a working theory.
3. **Given** there is evidence a process is failing (a signal or a participant statement tied to that process), **When** the brief is produced, **Then** it is labeled `observed` and shows that evidence.
4. **Given** identical incident state and catalog, **When** the section is produced twice, **Then** the output is identical (no model is involved in deciding what is listed or how it is worded).
5. **Given** the catalog is empty or no affected resource links to any process, **When** the brief is produced, **Then** it says business impact is not known, as it does today, and never invents a process.

---

### User Story 2 - An organization builds its process catalog without a blank page (Priority: P1)

An administrator tells Landfall what their business does. They can upload a business-impact analysis, runbook or process document, answer a short guided conversation ("what do your customers do on your product?"), and review processes Landfall proposes from what past incidents said about customer impact. Each process records an owner, a criticality tier, a recovery-time target, a manual workaround and who is affected. The administrator links each process to the services it depends on, or confirms links Landfall proposes.

**Why this priority**: nobody has this written down, so an empty catalog makes Story 1 useless. The cold start is the hardest part of the problem.

**Independent Test**: upload a document naming three processes and the systems behind them; confirm three processes appear in the catalog, linked, with their attributes, each showing the document as its source.

**Acceptance Scenarios**:

1. **Given** an uploaded process document, **When** extraction finishes, **Then** the processes and their links appear in the catalog attributed to that document, and links a document states explicitly are treated as established.
2. **Given** Landfall proposes a process or link from a past incident's customer-impact statement, **When** it is shown, **Then** it is labeled as inferred and stays a working theory until an administrator confirms it.
3. **Given** an administrator confirms, corrects or deletes a process or link, **When** the change is saved, **Then** it is recorded with who made it and survives later automatic updates.
4. **Given** a non-administrator, **When** they try to confirm a link or edit the catalog, **Then** the action is refused.
5. **Given** the guided conversation, **When** the administrator answers, **Then** the answers produce candidate processes that still need confirmation before they count as established.

---

### User Story 3 - Only trustworthy statements reach people who forward them (Priority: P1)

A manager copies the stakeholder paragraph from the brief into an email to executives. It names only business impact that is established: documented or human-confirmed processes with evidence of failure. Inferred and merely at-risk items never appear in that paragraph, and the brief says plainly when it is saying less because of this.

**Why this priority**: a wrong "Payroll is down" sent to an executive is worse than "not known". This protects the product's central trust promise.

**Independent Test**: build an incident with one established-and-observed process, one inferred-and-observed process and one established-and-at-risk process; confirm only the first can appear in the forwardable paragraph.

**Acceptance Scenarios**:

1. **Given** a process whose link is only inferred, **When** the stakeholder paragraph is produced, **Then** the process is absent from it, even if observed.
2. **Given** an at-risk process, **When** the paragraph is produced, **Then** it is absent from it.
3. **Given** content that incident participants or telemetry authored and that was quarantined by vetting, **When** impact is computed, **Then** that content contributes neither evidence nor links.

---

### User Story 4 - The business view respects tenants and sensitivity (Priority: P2)

Two organizations each keep their own catalog. One never sees the other's processes, and figures such as revenue or customer counts are redacted the same way other map content is.

**Why this priority**: required for any shipped feature, but it constrains the stories above more than it adds a new journey.

**Independent Test**: create the same process name in two organizations; confirm each sees only its own, and that a restricted viewer sees redacted figures.

**Acceptance Scenarios**:

1. **Given** two organizations, **When** either lists processes or reads a brief, **Then** it sees only its own data.
2. **Given** a process attribute that contains a sensitive figure, **When** a viewer without the right to see it reads the process, **Then** the figure is redacted as other map content is.

---

### Follow-up stories (bounded, NOT built in this spec)

- **Learning after an incident (Phase 2)**: after resolution, record which processes were really hurt, for how long, and the workaround used. A process predicted but not hurt lowers confidence in the link; a process hurt but never predicted becomes an "unmapped impact" insight; the postmortem gains a business-impact section.
- **Quantify (Phase 3)**: a recovery-time clock ("42 minutes down against a 30 minute target"), a mobile executive tool, external signals such as support-ticket volume, and import from existing service catalogs as a source.

### Edge Cases

- A process depends on a resource that is itself a dependency of another process: both are listed, each with its own path.
- A cycle exists in dependencies: traversal terminates and each process is listed once, with its shortest path.
- A very long dependency chain or a very large catalog: the section stays bounded and says it was truncated rather than silently dropping entries.
- Two documents disagree about a process or link: the existing map conflict handling applies and the contested item is not treated as established.
- A process document is too large, malformed or contains instruction-shaped text: it is rejected or treated as data, never followed as instructions.
- A linked resource is later deleted: the link is removed from impact computation and the process shows as having an unlinked dependency for an administrator to fix.
- An incident affects a resource with no process links: the section reports that no mapped process depends on it, which is different from "unknown".
- Evidence for a process comes from a participant claim that was later contested or quarantined: it no longer counts.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST let an organization hold business processes as items in its architecture map, alongside the existing technical items, with the same provenance, correction, conflict and "why" behavior.
- **FR-002**: A process MUST be linkable to the technical items it depends on using the map's existing dependency relationship, and a process MUST be able to depend on another process.
- **FR-003**: Each process MUST be able to record an owner, a criticality tier, a recovery-time target, a manual workaround and who is affected, all optional.
- **FR-004**: Administrators MUST be able to create, edit, confirm and delete processes and links; no other role may.
- **FR-005**: The system MUST propose processes and links from uploaded documents through the existing document-extraction path, and treat what a document states explicitly as established with that document as the source.
- **FR-006**: The system MUST offer a short guided conversation that yields candidate processes, and MUST propose candidates from customer-impact statements in past incidents. *(Built: the guided questions. Not built: proposals from past incidents; see research.md R14 and `specs/NEXT-SPEC.md`.)*
- **FR-007**: Any process or link that came from inference rather than a document or a human MUST remain a working theory until an administrator confirms it.
- **FR-008**: During an open incident the system MUST compute affected processes by following dependencies in reverse from the technical items the incident involves, through any depth, terminating on cycles.
- **FR-009**: Each affected process MUST be labeled `observed` when there is evidence it is failing, or `at-risk` when it is only reachable through a dependency.
- **FR-010**: Each affected process MUST carry a why-path from the process to the technical item involved, and `observed` entries MUST carry their evidence.
- **FR-011**: Computing and wording the Business impact section MUST NOT use a language model; identical state MUST give identical output.
- **FR-012**: The manager brief MUST include a Business impact section, and the incident room MUST show the same information in a widget; `at-risk` and inferred items MUST be visibly labeled as working theories.
- **FR-013**: The forwardable stakeholder paragraph MUST include only business impact that is both established (documented or human-confirmed) and observed.
- **FR-014**: When no process is linked to the affected items, or the catalog is empty, the brief MUST say business impact is not known or that no mapped process depends on the affected items, and MUST NOT invent one.
- **FR-015**: Content quarantined by vetting MUST NOT contribute evidence or links to impact computation.
- **FR-016**: All process data MUST be isolated per organization, and sensitive attribute values MUST be redacted as other map content is.
- **FR-017**: The section MUST stay bounded in size and state when entries were omitted.
- **FR-018**: Adding the new kind MUST NOT change the behavior of existing technical map content, the existing brief fields, or any existing integration for organizations that have no processes.
- **FR-019**: The feature MUST ship without any automatic notification of business owners, without live revenue calculation, and without importing from external catalogs.
- **FR-020**: A member of the incident MUST be able to report that a specific process is affected. The report is recorded on the incident timeline with who made it and when, counts as `observed` evidence for that process, and is withdrawable by its author.

### Key Entities

- **Business process**: something the organization does that a person outside engineering recognizes (Checkout, Payroll run). Has a name, summary, confidence (established or unconfirmed), source and history like any map item.
- **Process profile**: the business attributes of one process: owner, criticality tier, recovery-time target, manual workaround, who is affected.
- **Process link**: a dependency from a process to a technical item or another process, with confidence, source, and who confirmed it.
- **Impact report**: a member's recorded statement that one process is affected during one incident; the strongest `observed` evidence.
- **Affected-process entry**: a computed, not stored, result for one incident: process, label (`observed` or `at-risk`), why-path, evidence, and whether it is established.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In a seeded scenario, a non-technical reviewer can name every affected business process from the brief alone, with no technical translation, in under 1 minute.
- **SC-002**: For a catalog of 200 processes and an incident touching 20 technical items, the Business impact section appears with the rest of the brief with no visible added delay.
- **SC-003**: 100% of entries in the Business impact section show a why-path, and 100% of `observed` entries show their evidence.
- **SC-004**: Across an adversarial test set (inferred links, at-risk items, quarantined content, contested claims), 0 non-established items appear in the forwardable paragraph.
- **SC-005**: Producing the section twice from identical state gives byte-identical output in every test case.
- **SC-006**: An administrator can go from a process document to a reviewed catalog of its processes in under 10 minutes for a document naming 10 processes.
- **SC-007**: An organization with no processes sees brief output and map behavior identical to before this feature.
- **SC-008**: Two organizations with overlapping process names never see each other's data in any test.

## Assumptions

- The architecture map is the single place structural knowledge lives; its vocabulary is closed only in application code (no database constraint restricts the item kind), so adding a kind needs no constraint change. To be confirmed during planning.
- The existing dependency relationship is sufficient for process-to-resource links; no new relationship type is needed.
- The existing document-upload and extraction path can be extended with a business-process prompt and validation without new infrastructure.
- Evidence that a process is failing can be derived from existing incident material: signals and participant statements that name a process or one of its linked resources, subject to vetting. The exact evidence rule is a planning decision.
- Recovery-time targets are stored but not acted on in this spec; the clock is Phase 3.
- The guided conversation reuses the existing second-brain conversational surface rather than a new UI shell.
- Mobile and MCP executive access reads the same brief section for free, since the brief is already served there; a dedicated executive tool is Phase 3.

## Out of Scope

- A full configuration-management database or synchronization with one.
- Live revenue or cost calculation.
- Automatically notifying process owners or customers.
- Post-incident learning and calibration (Phase 2), recovery-time clock, external signals and catalog import (Phase 3).
