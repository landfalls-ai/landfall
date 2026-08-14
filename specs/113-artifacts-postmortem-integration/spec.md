# Feature Specification: Artifacts Considered in the Postmortem Summary

**Feature Branch**: `113-artifacts-postmortem-integration`
**Created**: 2026-08-14
**Status**: Draft
**Input**: User description: "Fold artifact.shared timeline events into libs/scribe's postmortem generator, which currently silently drops them — an incident's uploaded artifacts must be taken into consideration in the summary when the investigation is resolved. Storage layout (one bucket per environment, org+incident key prefix) and event-sourced-only persistence are confirmed correct as-is and out of scope; this is purely about the postmortem generator becoming aware of an event type it currently drops."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An incident's shared files appear in its postmortem (Priority: P1)

A responder investigating an incident uploads a file — a log excerpt, a chart export, a report — as an artifact during the investigation, exactly as they always have. When the incident is resolved and a postmortem draft is generated, that upload should be visible in the draft: what was shared, by whom, and when — not silently absent, which is what happens today.

**Why this priority**: This is the entire feature. Today, an uploaded artifact simply vanishes from the postmortem's point of view — a reader of the postmortem has no way to know evidence was ever shared, even though it is durably stored and was visible live in the war room. That is a real, observed gap (confirmed by reading the postmortem generator's source: the `artifact.shared` event type falls into a silent default case).

**Independent Test**: Share an artifact in an incident, resolve the incident, generate its postmortem, and confirm the artifact appears in the draft with its filename, who shared it, and when — fully testable without any other change.

**Acceptance Scenarios**:

1. **Given** an incident where a human member uploaded one artifact during the investigation, **When** the postmortem draft is generated, **Then** the draft lists that artifact (filename, who shared it, when) somewhere a reader will see it.
2. **Given** an incident where an edge agent (a responder's own connected coding agent) uploaded an artifact, **When** the postmortem draft is generated, **Then** the artifact is attributed to that same edge agent identity the rest of the postmortem already uses for edge-agent contributions (not generically, not to the human alone, not dropped).
3. **Given** an incident where the same bytes were shared twice (once directly, once as a duplicate), **When** the postmortem draft is generated, **Then** the artifact appears once, not twice — consistent with how a duplicate upload already behaves everywhere else this data is shown.
4. **Given** an incident with no uploaded artifacts at all, **When** the postmortem draft is generated, **Then** the draft is unaffected — no empty section, no placeholder claiming "no artifacts were shared" where no such claim was ever made before.
5. **Given** an incident where an uploaded artifact contributed to the investigation, **When** the postmortem's participant-contribution accounting is generated, **Then** the person or agent who shared it is credited with that contribution, the same way a finding or a query already credits them.

### Edge Cases

- What happens when an artifact was uploaded by a guest (a named, non-member participant) rather than a full member? It must still be attributed by the same name/kind the rest of the postmortem already uses for a guest's other contributions — never anonymized, never dropped.
- What happens to an artifact whose uploader can no longer be identified (a malformed or very old event)? The postmortem must degrade to an honest placeholder for that one entry rather than fail to generate the whole draft.
- What happens when dozens of artifacts were shared in one incident? The postmortem must still generate correctly; a long list is acceptable, a broken or truncated-without-notice draft is not.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The postmortem draft MUST include every artifact shared during the incident's investigation — filename, who shared it, and when — sourced from the same durable record the war room itself already displays artifacts from.
- **FR-002**: An artifact's uploader MUST be attributed in the postmortem using the same identity (display name, kind: member/guest/agent, and — for an edge agent — the same agent label) already used for that same person's or agent's other contributions elsewhere in the postmortem, so one contributor is never split into two different-looking entries.
- **FR-003**: An artifact shared more than once as identical bytes MUST appear once in the postmortem, consistent with how the war room's own artifact list already deduplicates identical uploads.
- **FR-004**: An incident with no shared artifacts MUST produce a postmortem draft byte-for-byte unaffected by this feature — no new empty section, no new placeholder text.
- **FR-005**: A contribution accounting section that already counts a participant's findings, queries, and other actions MUST also count their shared artifacts as a contribution.
- **FR-006**: This feature MUST NOT change how artifacts are uploaded, downloaded, stored, or attributed at upload time — it only changes what the postmortem generator does with the durable record that already exists.
- **FR-007**: This feature MUST NOT introduce a new way of recording or projecting artifact data — it must reuse the incident's existing durable artifact record and existing artifact-projection logic rather than deriving a second, parallel version of the same information.

### Key Entities

- **Artifact (as it appears in a postmortem)**: filename, content type, size, who shared it (display name, kind, and agent label if applicable), and when — already fully captured by the existing durable per-artifact record; this feature only makes the postmortem generator read it.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of artifacts shared during an incident's investigation appear in that incident's postmortem draft, verified across incidents with zero, one, and many shared artifacts.
- **SC-002**: 100% of artifacts uploaded by an edge agent are attributed to that agent's identity in the postmortem, not to a generic or anonymous entry.
- **SC-003**: Zero duplicate entries for identical-bytes artifacts shared more than once, across all tested cases.
- **SC-004**: 100% of existing postmortems for incidents with no shared artifacts remain byte-for-byte identical to their pre-change output (zero regression).
- **SC-005**: Every participant who shared at least one artifact shows a non-zero contribution count that includes that share, in 100% of tested cases.

## Assumptions

- "The postmortem" refers to the existing postmortem draft this platform already generates from an incident's timeline when an investigation is being wrapped up (the existing `libs/scribe` draft) — this feature adds to that existing draft, it does not introduce a second kind of summary.
- Storage location, bucket/folder layout, and the decision to keep artifacts as timeline-event records rather than a separate database table are settled and out of scope for this feature — this feature only concerns what the postmortem generator does with data that already durably exists.
- Uploading, downloading, and attribution at share-time are unchanged — this feature is read-only with respect to how artifacts get created.
