# Feature Specification: Fingerprint Dedup — Re-Firing Alert Attaches, Never Duplicates

**Feature Branch**: `068-fingerprint-dedup`
**Created**: 2026-08-09
**Status**: Draft
**Input**: GitHub Story landfalls-ai/landfall#229, "Fingerprint dedup: re-firing alert attaches, never duplicates" (part of Epic #201, P1-7 · Noise control — deterministic dedup + maintenance windows).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A flapping alert produces one incident, not a flood (Priority: P1)

**As a** platform operator, **I want** the same underlying alert re-firing while its incident is still open to attach to that incident instead of opening a new one, **so that** a noisy or flapping monitor cannot flood the team with duplicate war rooms for one ongoing problem.

**Why this priority**: This is the entire point of the story and the epic's stated "done when" criterion — without it, always-on webhook ingest (a prerequisite epic) cannot be trusted to run unattended.

**Independent Test**: Send the same alert (same provider, same service/alert identity) twice while the first incident it opened is still open, and verify only one incident exists, with a visible count showing it fired twice — fully testable without any human intervention.

**Acceptance Scenarios**:

1. **Given** no incident yet exists for a given alert identity, **When** that alert fires, **Then** a new incident is opened and its re-fire count starts at 1.
2. **Given** an open incident already exists for a given alert identity, **When** the same alert fires again, **Then** no second incident is opened — the existing incident's re-fire count increases and the new occurrence is visible on its timeline.
3. **Given** an alert re-fires many times in rapid succession (e.g., a flapping monitor), **When** each re-fire is processed, **Then** the incident count keeps accurately, and the system remains responsive — a flood of re-fires does not degrade ingest for other alerts or tenants.
4. **Given** two different alerts (different provider, or different service/alert identity within the same provider) fire around the same time, **When** both are processed, **Then** each opens its own incident — dedup never merges genuinely different alerts.

---

### User Story 2 - A closed incident does not suppress detection of a new episode (Priority: P1)

**As a** platform operator, **I want** an alert that fires again after its previous incident was already closed to open a genuinely new incident, **so that** closing an incident always means the team will hear about the problem again if it comes back.

**Why this priority**: Equal priority to User Story 1 — a dedup mechanism that also suppressed detection of a real recurrence would be worse than having no dedup at all, since it would erode trust in the very webhook-ingest capability the noise-control epic exists to protect.

**Independent Test**: Open an incident from an alert, close it, then fire the same alert again, and verify a second, distinct incident is opened — fully testable without any human action beyond the one incident closure.

**Acceptance Scenarios**:

1. **Given** an incident opened from a given alert identity has been closed, **When** the same alert fires again, **Then** a new incident is opened rather than reopening or appending to the closed one.
2. **Given** the new incident opened in Scenario 1, **When** an operator views it, **Then** it is visibly linked back to the prior incident for that alert identity, so the history of that alert's recurring episodes is discoverable.

---

### User Story 3 - Dedup applies uniformly across every ingest source (Priority: P1)

**As a** platform operator, **I want** re-fire dedup to work the same way regardless of which monitoring provider sent the alert, **so that** I don't have to remember which sources are protected against duplicate incidents and which are not.

**Why this priority**: Equal priority — a dedup mechanism that only covers some sources leaves exactly the blind spot an operator is least likely to notice until it produces a flood of duplicates from whichever source was missed.

**Independent Test**: Repeat User Story 1's test once for each currently-supported ingest source (Datadog, CloudWatch, PagerDuty, Opsgenie) and verify the same one-incident-plus-visible-count outcome in every case.

**Acceptance Scenarios**:

1. **Given** any currently-supported ingest source, **When** that source's alert re-fires while its incident is open, **Then** the outcome matches User Story 1 exactly — no source is a special case that silently misses dedup.
2. **Given** PagerDuty or Opsgenie, whose deliveries already carry a native external identity, **When** a re-fire is processed, **Then** the visible re-fire count still increases exactly as it does for sources with no native external identity — the dedup mechanism's user-visible behavior does not depend on which provider is the source.

---

### Edge Cases

- What happens when two re-fires for the same alert identity arrive at nearly the same instant, possibly on two different replicas? Exactly one incident results — the system must not let a race produce two incidents for one alert identity (see Success Criteria).
- What happens when an alert's identity looks similar to, but is not identical to, another alert's identity (e.g., two different services with similar names)? They are treated as genuinely different — dedup never merges by approximate similarity, only by the exact, deterministic identity.
- What happens when an incident is manually reopened by a human after being closed, and the same alert re-fires while it is reopened? It is treated as an open incident — the re-fire attaches to it rather than opening a new one, consistent with "open" meaning whatever the incident's actual current status is, not a fixed point in time.
- What happens when a re-fire arrives for an alert identity whose only prior incident was opened moments ago and is still mid-creation? The re-fire must not race ahead of the incident it should attach to and open a duplicate.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST derive a deterministic identity ("fingerprint") for every incoming alert, computed from the combination of its trigger source (provider) and its service/alert identity within that provider, at normalization time.
- **FR-002**: Two alerts with the same fingerprint MUST be treated as the same recurring alert; two alerts with different fingerprints MUST be treated as unrelated, regardless of any surface-level similarity between them.
- **FR-003**: When an alert fires and no open incident exists for its fingerprint, the system MUST open a new incident and record that incident as the current one for that fingerprint.
- **FR-004**: When an alert fires and an open incident already exists for its fingerprint, the system MUST NOT open a second incident — it MUST attach the occurrence to the existing incident and increase a visible re-fire count on it.
- **FR-005**: The re-fire count MUST be visible to a human viewing the incident, not only inferable from raw timeline data.
- **FR-006**: When an alert fires and the most recent incident for its fingerprint is closed (not open), the system MUST open a new incident rather than reopening or appending to the closed one.
- **FR-007**: A newly opened incident that follows a prior closed incident for the same fingerprint MUST be visibly linked back to that prior incident.
- **FR-008**: Dedup MUST apply to every currently-supported ingest source (Datadog, CloudWatch, PagerDuty, Opsgenie) with the same user-visible outcome, regardless of whether that source already has its own native external-identity concept.
- **FR-009**: The dedup mechanism MUST remain correct under a burst of many re-fires for the same fingerprint arriving in rapid succession — no duplicate incidents, and processing an individual re-fire MUST NOT become a performance bottleneck that degrades ingest for unrelated alerts.
- **FR-010**: The dedup mechanism MUST remain correct when multiple service replicas process re-fires for the same fingerprint concurrently — it MUST NOT rely on any single replica holding in-memory state.
- **FR-011**: Fingerprint dedup MUST be tenant-scoped — the same fingerprint value occurring in two different tenants' data MUST NOT cause any cross-tenant attachment or visibility.

### Key Entities

- **Alert Fingerprint**: A deterministic value derived from (provider, service/alert identity) that identifies "this is the same recurring alert" across any number of firings. Not a new persisted entity in its own right — carried as an additive field on the existing trigger-open timeline event, mirroring how the existing external-system reference is carried today.
- **Re-fire Count**: A visible, per-incident count of how many times its alert has fired, including the occurrence that opened it. Derived/displayed state, not a new independent store of truth.
- **Incident** *(existing)*: Unchanged in shape; gains the fingerprint identity and, where applicable, a link back to the prior incident for the same fingerprint.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An alert firing any number of times while its incident is open always results in exactly one incident.
- **SC-002**: 100% of currently-supported ingest sources produce identical dedup behavior — verified by running the same re-fire scenario against each source and comparing outcomes.
- **SC-003**: A closed incident's alert firing again always results in a new, distinct incident, and that new incident is always traceable back to the prior one for the same fingerprint.
- **SC-004**: Under concurrent re-fires for the same fingerprint (including across replicas), the system never produces more than one open incident for that fingerprint.
- **SC-005**: A sustained burst of re-fires for one fingerprint does not measurably degrade ingest latency for alerts with different fingerprints.

## Assumptions

- "Service/alert identity within that provider" means the most stable, provider-native identifier available at normalization time — e.g., an alarm name for CloudWatch, a monitor id for Datadog — rather than any resolved or heuristic entity name, since the fingerprint's whole job is exactness (FR-002 explicitly forbids approximate matching).
- PagerDuty (#206) and Opsgenie (#207) already carry a native external-system identity used for their own attach behavior; this story does not replace that mechanism, since it is already more precise than a derived fingerprint for those two sources. This story's obligation to those sources is limited to FR-005/FR-008's visible-count requirement — making sure a re-fire is visibly counted the same way it is for sources with no native identity — not re-deriving how they find their existing incident.
- The visible link required by FR-007 is a reference from the new incident back to the prior one for the same fingerprint; it does not require building a general-purpose incident relationship or grouping feature beyond what this one link needs.
- This feature does not introduce per-org suppression/maintenance windows — that is explicitly the epic's other, separate scope item, not part of this story.
- "Deterministic" (FR-001/FR-002) means the same inputs always produce the same fingerprint value, computed with no randomness and no dependency on wall-clock time — not that the value itself must be cryptographically unguessable.
