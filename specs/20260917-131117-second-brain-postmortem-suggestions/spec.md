# Feature Specification: Second Brain — Postmortem-Derived Monitor & Playbook Suggestions

**Feature Branch**: `20260917-131117-second-brain-postmortem-suggestions`
**Created**: 2026-09-17
**Status**: Draft
**Input**: User description: "Second Brain: auto-generate postmortem-derived monitor & playbook suggestions (Epic: https://github.com/landfalls-ai/landfall/issues/2242). Phase 1 only — no constitution change. When an incident closes, correlate its postmortem/timeline + admitted claims + the org's architecture map + the org's connected monitoring source to derive monitor/alert suggestions and playbook suggestions, stored as org-memory `alert_pattern`/`runbook` entries, surfaced through existing org-memory query tools, never writing to the connected third-party system."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Get a monitor suggestion after closing an incident (Priority: P1)

An incident responder closes out an incident that was diagnosed and resolved in the war room. Without doing anything extra, they later find a suggestion for a specific alert/monitor that — had it existed — would have caught this failure earlier, expressed in terms of their organization's actual connected monitoring tool (e.g., a Datadog monitor definition), along with a clear explanation of why it's being suggested (which parts of the investigation it's based on).

**Why this priority**: This is the core "close the loop" value of the feature — today a resolved incident's hard-won insight dies in a postmortem document. A monitor suggestion is the single highest-leverage output because it directly reduces the chance of the same class of incident recurring undetected.

**Independent Test**: Close a real incident that has an admitted root-cause claim and a connected monitoring source; verify a monitor/alert suggestion referencing that incident appears and cites its evidence — independent of whether any playbook suggestion is also produced.

**Acceptance Scenarios**:

1. **Given** an incident with an admitted claim about which service/dependency failed and a connected monitoring source that covers that service, **When** the incident is closed, **Then** a monitor/alert suggestion is created that names a concrete, source-specific alert configuration and explains what timeline evidence it is based on.
2. **Given** an incident closes with no admitted claims (nothing was corroborated during the investigation), **When** the close-out runs, **Then** no monitor suggestion is fabricated from unadmitted material — either no suggestion is produced or it is clearly marked as low-confidence/insufficient-evidence.
3. **Given** an incident's affected service has no connected monitoring source capable of alerting on it, **When** the close-out runs, **Then** no monitor suggestion referencing an unavailable source is produced.

---

### User Story 2 - Get a playbook suggestion for next time (Priority: P2)

A team lead wants the next responder who hits the same class of incident to have a head start instead of re-investigating from scratch. After an incident closes, a step-by-step playbook is derived from what the investigation and remediation record show actually diagnosed and resolved the issue, scoped to the service(s) involved.

**Why this priority**: Valuable on its own even without the monitor suggestion, but secondary to it — a playbook helps responders move faster on a recurrence that has already happened, whereas a monitor suggestion can prevent the recurrence from reaching a responder at all.

**Independent Test**: Close a real incident that has a recorded remediation/resolution path; verify a playbook suggestion appears with ordered steps grounded in what the investigation and remediation record actually captured, and that it can be produced (or correctly withheld) independently of whether a monitor suggestion was also generated.

**Acceptance Scenarios**:

1. **Given** an incident's timeline shows a clear sequence of diagnosis and resolution steps, **When** the incident is closed, **Then** a playbook suggestion is created with ordered steps scoped to the architecture node(s) involved, citing the timeline evidence each step is based on.
2. **Given** an incident closed with no clear resolution path recorded (e.g., it self-resolved with no diagnosed cause), **When** the close-out runs, **Then** no fabricated playbook is produced.

---

### User Story 3 - Review, act on, or dismiss a suggestion later (Priority: P3)

Weeks later, an org member reviewing the organization's accumulated incident knowledge (through the tools they already use to query what Landfall has learned) finds the monitor and playbook suggestions alongside everything else, records that they created the suggested monitor in their monitoring tool themselves, or dismisses a suggestion that doesn't apply.

**Why this priority**: Makes the first two stories durable and actionable rather than a one-time notification that gets lost — but the org already has a place to look (existing org-memory query surfaces), so this is additive polish on top of P1/P2, not new query infrastructure.

**Independent Test**: With one or more suggestions already produced by User Story 1/2, verify an org member can find them through the existing org-memory query experience, mark one as applied externally, and dismiss another — independent of new suggestions being generated at the same time.

**Acceptance Scenarios**:

1. **Given** a monitor or playbook suggestion exists from a past incident, **When** an org member queries the organization's accumulated incident memory, **Then** the suggestion appears using the same surfaces already used for other organizational memory.
2. **Given** an org member has manually created the suggested monitor in their monitoring tool, **When** they record that it was applied, **Then** the suggestion's status reflects that it was applied externally rather than remaining an open suggestion.
3. **Given** a suggestion does not apply (e.g., it's redundant with an existing monitor, or the correlation was wrong), **When** an org member dismisses it, **Then** it stops appearing as an open/actionable suggestion.

### Edge Cases

- What happens when the same underlying failure pattern recurs across multiple incidents? The system must not pile up near-duplicate suggestions for the same pattern each time it closes an incident.
- What happens when the organization's architecture map is stale or missing the service the incident actually touched? The suggestion must not silently claim architecture context it doesn't have.
- What happens when an incident is reopened after a suggestion was already generated for its earlier close? The existing suggestion should not silently become orphaned or duplicated without explanation.
- What happens when the organization has multiple connected monitoring sources? A suggestion must target the source(s) actually capable of monitoring the affected service, not an arbitrary or disconnected one.
- What happens when a suggestion's underlying incident data included content later found to be sensitive/redacted? The suggestion must respect the same redaction guarantees already applied to postmortems and org memory.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST detect when an incident transitions to closed/resolved and use that as the trigger point for suggestion generation, without requiring a human to manually request it.
- **FR-002**: System MUST derive monitor/alert suggestions using only the closed incident's postmortem/timeline record and its **admitted** claims — never claims that were not corroborated/admitted during the investigation.
- **FR-003**: System MUST derive playbook suggestions using the closed incident's diagnosis and resolution record, scoped to the architecture node(s) the incident is recorded as having involved.
- **FR-004**: System MUST express a monitor/alert suggestion as a configuration for the specific monitoring source(s) the organization has actually connected and that cover the affected service, never a suggestion referencing a source the org has not connected. [NEEDS CLARIFICATION: fidelity bar — must this be a literal, source-native configuration a human can paste directly into the monitoring tool with no editing (e.g. valid Datadog monitor JSON), or a structured, source-specific description (exact metric/query, threshold, comparison) that a human still transcribes into the tool themselves?]
- **FR-005**: Every suggestion (monitor/alert or playbook) MUST include a provenance trail identifying the specific timeline events, admitted claims, and architecture nodes it was derived from.
- **FR-006**: System MUST store suggestions as organizational memory entries using the existing subject types designated for this purpose (monitor/alert suggestions, playbook suggestions), not a new, separate data store.
- **FR-007**: Suggestions MUST be discoverable through the organization's existing accumulated-memory query experience, without introducing a separate/parallel place to look for them.
- **FR-008**: System MUST NOT create, modify, or otherwise write to any connected third-party monitoring or alerting system as part of generating or storing a suggestion — suggestion generation is read/derive-only against connected systems.
- **FR-009**: An org member MUST be able to record that a suggestion was acted on outside Landfall (e.g., the monitor was created, the playbook was adopted), distinct from the suggestion remaining open.
- **FR-010**: An org member MUST be able to dismiss a suggestion that does not apply, and a dismissed suggestion MUST NOT continue to present as open/actionable. [NEEDS CLARIFICATION: who may see and act on (mark-applied/dismiss) these suggestions — every org member who can already query organizational memory, or only members with an elevated/admin role, matching how manually-created organizational-memory entries are restricted today?]
- **FR-011**: System MUST withhold (rather than fabricate) a suggestion type when its required inputs are insufficient — e.g., no admitted claims for a monitor suggestion, no connected monitoring source covering the affected service, or no recorded resolution path for a playbook suggestion.
- **FR-012**: System MUST NOT generate a new suggestion that duplicates an existing, still-open suggestion already covering the same underlying failure pattern; a recurrence of a known pattern MUST instead be reflected against the existing suggestion rather than creating a near-identical copy.
- **FR-013**: Suggestion content MUST pass through the same redaction safeguards already applied to postmortem and organizational-memory content before being stored or surfaced.

### Key Entities *(include if feature involves data)*

- **Monitor/Alert Suggestion**: A suggested alert configuration for a specific connected monitoring source, tied to the incident(s) it was derived from, carrying its provenance (which evidence it rests on), and a status (open / applied externally / dismissed).
- **Playbook Suggestion**: An ordered set of resolution steps scoped to specific architecture node(s), tied to the incident(s) it was derived from, carrying its provenance, and a status (open / applied externally / dismissed).
- **Suggestion Provenance**: The link from a suggestion back to the specific timeline events, admitted claims, and architecture-map nodes that produced it — what makes a suggestion explainable rather than an opaque recommendation.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: When a closed incident has at least one admitted root-cause claim and a connected monitoring source covering the affected service, a monitor/alert suggestion is available for review within 15 minutes of the incident closing.
- **SC-002**: 100% of produced suggestions cite the specific evidence (timeline events/claims/architecture nodes) they are based on — none are presented without a traceable "why."
- **SC-003**: A recurring failure pattern across multiple incidents results in at most one open suggestion of each kind for that pattern, not one per incident.
- **SC-004**: An org member can find, mark-applied, or dismiss a suggestion using only the query and review surfaces they already use for organizational memory today — zero new surfaces to learn.
- **SC-005**: Zero suggestions reference a monitoring source the organization has not connected, and zero writes occur against any connected third-party system as a result of this feature (verified by audit review).
- **SC-006**: Suggestions withhold rather than fabricate when evidence is insufficient — teams report suggestions as trustworthy rather than noisy in post-launch feedback (target: fewer than 1 in 10 reviewed suggestions dismissed as "not based on real evidence").

## Assumptions

- The existing incident-close reactive point (the same trigger that already extracts admitted claims into organizational memory) is the correct, single place to also trigger this feature's suggestion generation — this feature adds to that reaction rather than introducing a second, competing trigger.
- The organization's architecture map, as already auto-derived from connected cloud/source-control integrations, is authoritative for "which service/dependency was involved" — this feature does not attempt to re-derive or correct that map.
- "Connected monitoring source" means whatever telemetry/monitoring integration the organization has already connected through the platform's existing data-source mechanism; this feature does not add a new kind of integration.
- Suggestions are additive, non-blocking records — nothing about incident closing, the postmortem draft, or existing organizational-memory extraction is delayed or gated on this feature succeeding.
- Redaction, tenant isolation, and audit requirements that already apply to postmortem and organizational-memory content apply unchanged to this feature's output; this spec does not introduce new categories of sensitive data.
- Out of scope for this spec: ingesting user-uploaded architecture documents; any capability for Landfall itself to create, modify, or apply a monitor/alert/playbook in a connected system (tracked separately as a future phase pending a constitutional decision); any new per-provider agent tool; changes to how incidents are triggered.
