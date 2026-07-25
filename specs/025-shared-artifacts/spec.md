# Feature Specification: Shared Artifacts in the War Room

**Feature Branch**: `025-shared-artifacts`
**Created**: 2026-07-25
**Status**: Draft
**Input**: User description: "When we are creating files locally (HTML or other artifacts) they can be uploaded to the MCP and then shown in the participants' window."

## Context & Background

During an incident, a participant's local coding agent (or the participant themselves) often produces a concrete file: an HTML report, a rendered chart, a screenshot, a CSV export, a short write-up. Today there is no way to bring that file into the war room — findings can be posted as text and agents can post data-only widgets (feature 022), but a finished *file* stays on the author's machine.

This feature lets a participant upload a locally-created artifact through the **`landfall` MCP bridge** so it appears in the **participants' window** (their sub-investigation view and the shared room), openable by everyone in the incident, attributed to the sharer by name. It reuses the participant/identity model and sub-investigation surfaces from features 006/022/024, and preserves every existing guardrail (data-only/propose-only, incident-scoped access, tenant isolation, injection-safety).

**Relationship to 024**: this was originally drafted as US6 of `024-authenticated-guest-identity` and split out into its own feature at the user's request. It depends on 024's participant identity (name + initials, never a hash) for attribution.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Share a locally-created artifact into the room (Priority: P1)

A participant (or their agent) who produced a file locally uploads it through the MCP, and it appears in the participants' window for everyone in the incident to open and view, attributed to the sharer by name.

**Why this priority**: This is the whole feature — turning a solo agent's output into a shared incident artifact.

**Independent Test**: An agent/participant uploads an HTML file and a non-HTML file (e.g. an image) through the MCP; both appear in the participant's window attributed by name; another room member opens and views them.

**Acceptance Scenarios**:

1. **Given** a participant with a local artifact (e.g. an HTML report), **When** they upload it through the MCP, **Then** it appears in their participant/sub-investigation window as an openable artifact, attributed to their name, and is visible to other room members in realtime.
2. **Given** a shared artifact, **When** another room member opens it, **Then** they can view it within the incident without needing the original file.
3. **Given** a shared artifact, **When** it is listed or opened, **Then** it is attributed to the sharer by name + initials — never by a raw identifier.

---

### User Story 2 - Safe viewing of active-content artifacts (Priority: P1)

HTML (and other active-content) artifacts render in a locked-down, sandboxed viewer that cannot execute harmful scripts, exfiltrate data or the session, or escape its container.

**Why this priority**: Rendering arbitrary uploaded HTML is the central security risk of this feature; it is inseparable from shipping US1 safely.

**Independent Test**: Upload an HTML artifact containing a script that attempts to read cookies/localStorage or call out to a network endpoint; confirm it renders inertly and none of those succeed.

**Acceptance Scenarios**:

1. **Given** an HTML artifact with active/exfiltrating scripts, **When** a member opens it, **Then** it renders inertly — no script executes with access to the session, no outbound data exfiltration, and it cannot escape its viewing container.
2. **Given** a non-HTML artifact (image, PDF, text/CSV), **When** it is shared, **Then** it is shown or offered for viewing/download appropriately for its type.
3. **Given** artifact content or a filename containing markup or control characters, **When** it is displayed, **Then** it is treated as untrusted and cannot break out of its display context or act as an instruction to any agent.

---

### User Story 3 - Upload limits & policy (Priority: P2)

The system enforces size limits and an allowed-type policy on uploads, rejecting oversized or disallowed artifacts with a clear reason and sharing nothing on rejection.

**Why this priority**: Protects the room and storage from abuse and keeps behavior predictable; important but secondary to sharing + safe viewing.

**Independent Test**: Attempt to upload an oversized file and a disallowed type; confirm both are refused with a clear reason and nothing appears in the room.

**Acceptance Scenarios**:

1. **Given** an artifact exceeding the size limit, **When** upload is attempted, **Then** it is rejected with a clear reason and nothing is shared.
2. **Given** a disallowed file type, **When** upload is attempted, **Then** it is rejected with a clear reason and nothing is shared.
3. **Given** a rejected upload, **When** it fails, **Then** no partial artifact is left visible in the room.

---

### Edge Cases

- **Malicious HTML**: active/exfiltrating scripts render inertly (sandboxed); they cannot read the session or phone home.
- **Oversized / disallowed / zero-byte / corrupt file**: refused with a clear reason; nothing partially shared.
- **Guest-shared artifact**: subject to the same safe-render, size, type, and incident-scope rules; attributed to the guest (with the guest marker from feature 024).
- **Artifact from an agent**: attributed to the named agent (never a hash); still data/collaboration content only.
- **Cross-incident/cross-tenant access attempt**: an artifact is only listable/openable by participants of the incident it was shared into.
- **Author leaves the room**: previously-shared artifacts remain viewable within the incident (they are room content, not tied to a live session).
- **Duplicate / same-named artifacts**: disambiguated so members can tell them apart.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: A participant (or their agent) MUST be able to upload a locally-created artifact (e.g. HTML, image, PDF, text/CSV, chart) through the MCP/bridge and have it appear in their participant/sub-investigation window in the room.
- **FR-002**: A shared artifact MUST be visible to the incident's other participants in realtime and MUST be openable/viewable from the participants' window.
- **FR-003**: A shared artifact MUST be attributed to the sharer by name + initials (never a raw identifier), consistent with feature 024's identity rules.
- **FR-004**: HTML and other active-content artifacts MUST be rendered in a safe, sandboxed manner that cannot execute harmful scripts, exfiltrate data or the session, or escape the viewing container. Artifact content and filenames are untrusted input.
- **FR-005**: The system MUST enforce artifact size limits and an allowed-type policy on the server, rejecting oversized or disallowed uploads with a clear reason and sharing nothing on rejection.
- **FR-006**: Artifact access MUST be scoped to the incident (only that room's participants can list/open it) and MUST respect tenant isolation.
- **FR-007**: Artifacts MUST be presentation/collaboration content only — sharing an artifact MUST NOT be a channel to execute code or actions in the platform (consistent with the data-only widget and propose-only remediation guardrails).
- **FR-008**: The system MUST record artifact sharing on the incident timeline (event-sourced) so it appears in the trail and is attributable/auditable.
- **FR-009**: Previously-shared artifacts MUST remain viewable within the incident regardless of whether the sharer is still connected.

### Key Entities *(include if feature involves data)*

- **Shared artifact**: a file a participant/agent uploads into a war room. Attributes: display name/title, file type, size, safe-render mode, sharer identity (name/initials, from feature 024), incident scope, and timeline reference. Openable/viewable by the incident's participants; active content is rendered inertly.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A participant/agent can share a locally-created artifact and another participant can open it within the incident, with the artifact attributed to the sharer by name (0 surfaces show a raw identifier).
- **SC-002**: HTML artifacts render inertly — 0 successful script executions with session access, 0 data-exfiltration escapes, 0 container escapes across an adversarial test set.
- **SC-003**: 100% of oversized or disallowed-type uploads are refused with a clear reason, and none leave a partial artifact visible.
- **SC-004**: Artifacts are only accessible to the incident's participants — 0 cross-incident or cross-tenant reads.
- **SC-005**: Artifact sharing is preserved in the incident trail/audit and remains viewable after the sharer disconnects.

## Assumptions

- **Depends on feature 024 identity**: artifact attribution uses 024's participant name/initials model (never a hash); 025 assumes 024's identity work is available or delivered alongside it.
- **Artifacts are viewed, not trusted**: shared artifacts (especially HTML) render in a locked-down/sandboxed viewer by default; a sensible default size cap and allowed-type list apply, tunable later. Artifacts are collaboration content, never an execution channel.
- **Reuse existing surfaces**: artifacts surface through the existing participants'/sub-investigation window and the event-sourced timeline, not a new top-level product area.
- **Scope boundary**: rich in-app editing of artifacts, versioning/diffing of artifacts, virus scanning integrations, and long-term artifact retention/lifecycle policies are out of scope for the first version (a sensible default retention applies).

## Dependencies

- Builds on **024** (participant identity: name + initials, guest/agent naming), **006/022** (edge consolidation + sub-investigation window + edge widgets), **012/021** (edge bridge/MCP + realtime), and **001** (incident event store, audit, tenant isolation).
- Traces to **PRODUCT_PLAN §4.5–4.6** (edge agents) and **§6** (two-way MCP, realtime), and constitution **Principle III** (security: sandboxing untrusted content, audit, tenant isolation).
