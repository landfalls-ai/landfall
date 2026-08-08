# Feature Specification: Opsgenie ack/close parity (sunset-aware)

**Feature Branch**: `062-og-ack-close-parity`
**Created**: 2026-08-08
**Status**: Draft
**Input**: User description: "Opsgenie ack/close parity (sunset-aware)" (GitHub issue landfalls-ai/landfall#216, part of Epic #195 "P1-4 · Bi-directional paging-tool sync — system of engagement on top of PD/OG")

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Acknowledge or close the linked Opsgenie alert from the room (Priority: P1)

As a responder in the war room for an incident that arrived via Opsgenie
(story #207), I want to acknowledge or close the linked Opsgenie alert
directly from the room — with an explicit human approval before anything is
sent to Opsgenie — so that Opsgenie stays in sync with what the team
already knows, for the customers still using it during the migration
window, without anyone switching tools.

**Why this priority**: This is the entire point of the story. Every other
acceptance criterion depends on this propose→approve→send mechanism
existing first.

**Independent Test**: From an incident's room whose Opsgenie alert is
linked (via `opsgenie_alert_links`, story #207), propose an "acknowledge"
action. Confirm it appears as a pending, unsent proposal. Approve it as a
human. Confirm it is sent exactly once and the outcome lands on the
timeline with the approval's provenance.

**Acceptance Scenarios**:

1. **Given** an open incident with a linked Opsgenie alert, **When** a
   member proposes an "acknowledge" or "close" room action, **Then** the
   proposal is recorded as pending — nothing is sent to Opsgenie yet.
2. **Given** a pending OG action proposal, **When** a human approves it,
   **Then** it is sent to Opsgenie exactly once, and the outcome (success
   or an honest failure) is recorded on the incident timeline with the
   approval's provenance.
3. **Given** an incident with no linked Opsgenie alert, **When** a member
   attempts to propose an "acknowledge" or "close" action, **Then** the
   proposal is refused at propose time with an honest reason — there is no
   Opsgenie alert to target.
4. **Given** an approved OG action proposal that was already sent, **When**
   the same send is attempted again, **Then** it is not sent a second time
   — the timeline shows exactly one send outcome for that proposal.

---

### User Story 2 - Room link added as an Opsgenie alert note (Priority: P2)

As a responder in Opsgenie looking at an alert linked to a Landfall
incident, I want to see a note on that alert pointing to the Landfall room,
so that anyone still working primarily in Opsgenie can find the room where
the incident is actually being discussed.

**Why this priority**: Secondary to the ack/close actions themselves —
useful, but the story's core value (bidirectional control) doesn't depend
on it, and it is a narrower, simpler mechanism (a single note, not an
ongoing status mirror like story #215's PagerDuty equivalent).

**Independent Test**: Link an Opsgenie alert to a Landfall room (story
#207). Confirm a note referencing the room appears on the Opsgenie alert.

**Acceptance Scenarios**:

1. **Given** an Opsgenie alert just linked to a Landfall room, **When** the
   link is established, **Then** a room-link note is added to the Opsgenie
   alert (following the same simulated-by-default / real-egress-and-
   approval-gated posture as the ack/close actions in User Story 1).
2. **Given** an Opsgenie alert that already carries the room-link note,
   **When** the same link event is processed again, **Then** no second
   room-link note is added.

---

### User Story 3 - The code is isolated enough to delete cleanly at end-of-life (Priority: P1)

As a platform maintainer, I want all of this story's Opsgenie-write code
contained in files and modules that can be deleted as a unit, so that when
Opsgenie support sunsets (2027-04-05, per the epic and `PAGERDUTY_OPSGENIE_ANALYSIS.md`),
removing it does not require picking apart shared code paths.

**Why this priority**: Named explicitly in the story's own acceptance
criteria and equal in priority to User Story 1 — this is a structural
constraint on how the story is built, not a nice-to-have refactor for
later.

**Independent Test**: Enumerate every file this story adds or touches.
Confirm the Opsgenie-specific write logic lives in its own adapter
file(s), reachable only through the existing generic remediation/action
surface (never through Opsgenie-specific new endpoints, controllers, or UI
routes that would themselves need separate deletion).

**Acceptance Scenarios**:

1. **Given** the full set of files this story adds, **When** they are
   reviewed for deletability, **Then** every Opsgenie-write-specific file
   can be deleted with a single, contained change — no Opsgenie-specific
   logic leaks into a shared file that also serves PagerDuty or any other
   provider.
2. **Given** the existing generic remediation propose/approve/execute
   surface, **When** this story's adapter is removed, **Then** that
   generic surface, and every other adapter registered on it (including
   story #214's PagerDuty write adapter), continues to work unmodified.

---

### Edge Cases

- What happens when the OG API call to acknowledge/close an alert fails
  (network error, OG 5xx, alert already closed on Opsgenie's side)? The
  failure is recorded honestly on the timeline, matching story #214's
  PagerDuty write-action failure handling — never a silent drop, never a
  retry loop.
- What happens when an incident has more than one Opsgenie alert linked
  over its lifetime (e.g. a re-fire after resolution)? Actions target the
  alert id resolved from `opsgenie_alert_links` at propose time, per the
  existing linking model from story #207 — this story does not change that
  resolution.
- What happens when a tenant has never configured Opsgenie write access?
  See User Story 1, Scenario 3, and the credential-isolation requirement in
  Functional Requirements — an honest not-configured outcome, never a
  silent no-op that looks like success.
- What happens at end-of-life (2027-04-05)? Out of scope for this story —
  the acceptance criterion here is that the code CAN be deleted cleanly
  when that day comes, not that this story performs the deletion.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST allow a room member to propose an
  acknowledge or close action against the incident's linked Opsgenie
  alert (resolved via `opsgenie_alert_links`, story #207).
- **FR-002**: The system MUST refuse to send any Opsgenie action without
  an explicit human approval bound to that exact proposal (Constitution
  Principle V) — reusing the existing propose→approve→execute mechanism
  already proven for story #214's PagerDuty write actions.
- **FR-003**: The system MUST reject an ack/close proposal at propose time,
  with an honest reason, when the incident has no linked Opsgenie alert.
- **FR-004**: An approved and sent action MUST NOT be sent a second time on
  retry or duplicate request — at-most-once, matching the existing
  remediation guard's guarantee.
- **FR-005**: The system MUST require a separately-configured Opsgenie
  write credential and MUST NOT reuse any existing Opsgenie read-only
  credential for a write call.
- **FR-006**: When the write credential is not configured for a tenant,
  the system MUST record an honest, named "not configured" outcome instead
  of attempting the call or silently dropping it.
- **FR-007**: The system MUST add a room-link note to a newly linked
  Opsgenie alert, following the same simulated-by-default / approval-gated
  posture defined for the ack/close actions (FR-002) — reusing story
  #215's design pattern for PagerDuty, scaled down to a single one-time
  note rather than an ongoing status mirror.
- **FR-008**: The room-link note MUST be added at most once per linked
  Opsgenie alert, even if the underlying link event is processed more than
  once.
- **FR-009**: Every Opsgenie-write-specific code file MUST be reachable
  only through the existing generic remediation/action surface, with no
  Opsgenie-specific branch added to any shared (non-Opsgenie-specific)
  file, so that the feature can be deleted as a self-contained unit.
- **FR-010**: Every write attempt (success, honest failure, or the note
  case) MUST be auditable on the incident's own timeline with enough
  detail to explain, after the fact, what was sent to Opsgenie and when.

### Key Entities

- **OG action proposal**: A room-proposed acknowledge or close action
  against a linked Opsgenie alert, following the existing propose→approve→
  execute lifecycle (feature 007 / story #214's pattern) with an
  Opsgenie-specific adapter underneath.
- **OG room-link note**: A one-time, best-effort note added to a newly
  linked Opsgenie alert, referencing the Landfall room — the Opsgenie
  analog of story #215's PagerDuty room-link note, without the ongoing
  status-mirror half of that story.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of approved acknowledge/close proposals against a
  linked Opsgenie alert are sent exactly once, with their outcome recorded
  on the incident timeline.
- **SC-002**: 100% of ack/close proposals attempted against an incident
  with no linked Opsgenie alert are refused at propose time with an honest
  reason — 0% silently accepted.
- **SC-003**: 100% of newly linked Opsgenie alerts receive a room-link note
  attempt (simulated or approval-gated per the tenant's egress posture)
  within the same processing step that established the link; a retried
  link event never produces a second note.
- **SC-004**: When the Opsgenie write credential is absent, 100% of
  would-be write attempts (ack/close or room-link note) are recorded as an
  honest "not configured" outcome, with 0% silent failures.
- **SC-005**: 100% of this story's Opsgenie-write-specific code lives in
  files that can be deleted without editing any file shared with another
  provider's write path (verified by a structural/dependency review, not
  a runtime test).

## Assumptions

- This feature depends on story #207 (Opsgenie inbound webhook ingest —
  migration `0029_opsgenie_alert_link`'s `opsgenie_alert_links` table
  already exists on `dev`, though the full inbound service implementation
  was, at the time this spec was written, still partial) for the
  alert-linking fact it targets. Where #207's linking write path has not
  yet landed, this feature's propose-time lookup against
  `opsgenie_alert_links` still works against whatever rows exist; no
  duplicate linking logic is introduced here.
- This feature follows story #214's design precedent directly: build the
  write actions on `libs/remediation`'s existing propose→approve→execute
  state machine via a new `OpsgenieWriteAdapter`, rather than feature-009's
  message-shaped `CommsService`, for the same reason #214 gave (an alert
  action is not a message).
- The room-link note (User Story 2) follows story #215's PagerDuty
  writeback design (simulated-by-default, approval-gated when real egress
  is on) but is deliberately NOT an ongoing status mirror — Opsgenie's
  product lifecycle does not justify building the fuller mirror mechanism
  story #215 built for PagerDuty.
- "Sunset-aware" (the story's own subtitle) is interpreted as the
  structural isolation requirement in User Story 3 and FR-009 — this story
  does not implement a sunset date check, feature flag, or removal
  countdown; it only ensures removal, whenever it happens, is a contained
  change.
- A separately-configured Opsgenie write credential (FR-005) is a new
  field on the existing Opsgenie provider config, mirroring story #214's
  `writeApiToken` pattern for PagerDuty exactly (same shape, same
  least-privilege rationale, different provider).
