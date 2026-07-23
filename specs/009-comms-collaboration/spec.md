# Feature Specification: Comms Collaboration

**Feature Branch**: `009-comms-collaboration`
**Created**: 2026-07-23
**Status**: Draft
**Input**: "Keep humans in sync: draft stakeholder/status-page updates and mirror key war-room activity
to Slack/Teams — approval-gated, propose-only for anything that leaves the system."

## Clarifications

### Session 2026-07-23
- Q: Does anything auto-post externally? → A: **No.** Every outbound message is **draft → explicit human
  approval → send**, reusing the 007 gate pattern. Outbound is the ONLY place data leaves the system, so
  it is approval-gated + audited (Constitution V).
- Q: Real Slack/Teams now? → A: **No.** Ship the drafting + gated-send + a **CommsAdapter port** with a
  **dry-run/simulation adapter** as the only registered one. Real channel credentials are a human-gated
  step, never wired autonomously (same guardrail as 007's write adapters).
- Q: Source of the update content? → A: A **pure projection over the incident state/timeline** (severity,
  impact, current status, next-update time, latest milestone) — no new data source.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Draft a stakeholder status update (Priority: P1)
A responder opens Comms and sees a concise external-facing status update already drafted from the
incident state — severity, impact, what's happening, and when the next update will come — which they can
edit and then approve. Nothing is sent without approval.

**Why this priority**: Getting a correct, ready-to-approve stakeholder update out fast is the core value;
it is the MVP.

**Independent Test**: Given an incident with severity + a status, request the status-update draft and
assert it contains severity, impact, current status, and a next-update line — and that it is a draft
(not sent).

**Acceptance Scenarios**:
1. **Given** an incident, **When** a status-update draft is requested, **Then** it includes severity,
   impact, current status, and a next-update time, as an editable draft.
2. **Given** a draft, **When** viewed, **Then** it is clearly marked draft/unsent and no external message
   has been sent.

### User Story 2 - Approval-gated outbound mirror (Priority: P2)
Key milestones (incident opened, root-cause hypothesis, remediation executed, resolved) can be mirrored
to a configured channel — but each outbound message requires explicit human approval, and in this
feature the send is simulated (dry-run) so nothing really leaves until a real adapter is configured.

**Why this priority**: The "keep stakeholders in the loop" payoff, with the hard guarantee that nothing
auto-publishes. Builds on US1's drafting + the 007 approval pattern.

**Independent Test**: Draft a milestone message, attempt to send WITHOUT approval → rejected. Approve
(human) → send → the simulation adapter records a simulated send; assert the message is attributed and
labeled simulated.

**Acceptance Scenarios**:
1. **Given** a drafted outbound message, **When** send is attempted without approval, **Then** it is
   rejected and nothing is sent.
2. **Given** an approved message, **When** sent, **Then** the (simulation) adapter runs and a sent
   record is created, labeled simulated, attributed to the approver/sender.
3. **Given** an approved message, **When** send is attempted twice, **Then** it sends at most once.

### User Story 3 - Inbound context (Priority: P3)
Replies from the mirrored channel can be surfaced back onto the incident timeline as read-only,
attributed context, so the room sees stakeholder questions without leaving the war room.

**Why this priority**: Closes the loop for collaboration; enhancement on US1/US2.

**Independent Test**: Post an inbound reply; assert it appears on the timeline as read-only context,
attributed to its source, and cannot trigger any action.

**Acceptance Scenarios**:
1. **Given** a mirrored channel reply, **When** ingested, **Then** it appears on the timeline as
   read-only context attributed to its external author; it triggers no action.

### Edge Cases
- **Send without a configured adapter** → rejected with a clear reason; nothing sent.
- **Approve then edit the message** → the approval binds to the message version; an edit invalidates it
  (reuse 007's version binding).
- **Adapter failure/timeout** → recorded as a failed send with reason; no false "sent".
- **Untrusted incident content in a draft** → rendered as text; it cannot change the recipient/channel or
  auto-send.

## Requirements *(mandatory)*

- **FR-001**: The system MUST draft a **stakeholder status update** projected from incident state
  (severity, impact, current status, next-update time) as an editable draft; drafting sends nothing.
- **FR-002**: The system MUST draft **milestone mirror messages** (opened, root-cause hypothesis,
  remediation executed, resolved) from timeline events.
- **FR-003**: Sending any outbound message MUST require a prior **explicit human approval** bound to the
  message version; no auto-publish (Constitution V). An agent MUST NOT approve/send.
- **FR-004**: Outbound MUST go through a **CommsAdapter port** (segregated, credential-proxied,
  tenant/incident-scoped); the only registered adapter MUST be **dry-run/simulation** (no real send).
- **FR-005**: An approved message MUST send **at most once**; a repeat send MUST be rejected.
- **FR-006**: A failed/timed-out send MUST be recorded as failed with a reason; no false "sent".
- **FR-007**: Inbound channel replies MAY be surfaced on the timeline as **read-only** attributed
  context; they MUST NOT be able to trigger any action.
- **FR-008**: Every draft/approval/send/failure MUST be event-sourced with actor + provenance and
  reconstructable (Constitution IV).
- **FR-009**: Untrusted content MUST NOT be able to change the recipient/channel, remove the approval
  requirement, or auto-send.

### Key Entities
- **Status Update Draft (projection)**: severity, impact, current status, next-update, text.
- **Outbound Message**: channel target, body, version, origin milestone; lifecycle drafted → approved →
  sent | failed; approver/sender; simulated flag.
- **Comms Adapter (port)**: performs the send; the only registered one is dry-run/simulation.
- **Inbound Context (event)**: a read-only, attributed external reply on the timeline.

## Success Criteria *(mandatory)*
- **SC-001**: A status-update draft includes severity, impact, current status, and next-update 100% of
  the time; drafting sends nothing.
- **SC-002**: 0 sends without a prior human approval of the current message version.
- **SC-003**: An approved message sends at most once; 100% of repeat sends rejected.
- **SC-004**: 100% of sends produce a recorded result (sent-simulated or failed-with-reason); 0 false
  "sent".
- **SC-005**: 0 real external messages in this feature (simulation adapter only); no untrusted content
  can change channel/recipient or auto-send.

## Assumptions
- Features 001 (timeline, authz, audit, tenant isolation) and 004–008 are available; comms READS the
  incident state/timeline. No new store.
- **No real Slack/Teams credentials are wired.** The only registered adapter is dry-run/simulation; real
  adapters plug into the same port behind explicit human-configured credentials (out of scope here).
- The approval + version-binding + at-most-once machinery mirrors feature 007's proven gate.
- EKS deploy is 010; trigger breadth is 011.
