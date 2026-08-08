# Feature Specification: PD incident create/ack/resolve from the room (approval-gated)

**Feature Branch**: `060-pd-write-actions`
**Created**: 2026-08-08
**Status**: Draft
**Input**: User description: "PD incident create/ack/resolve from the room (approval-gated)" (GitHub issue landfalls-ai/landfall#214, part of Epic #195 "P1-4 · Bi-directional paging-tool sync — system of engagement on top of PD/OG")

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Propose and approve a PagerDuty incident action from the room (Priority: P1)

As a responder in the war room, I want to create, acknowledge, or resolve the
linked PagerDuty incident directly from the room — with an explicit human
approval before anything is actually sent to PagerDuty — so that PagerDuty
stays in sync with what the team already knows without anyone having to
switch tools, and without an agent ever writing to PagerDuty unattended.

**Why this priority**: This is the entire point of the epic — Landfall
becomes a system of engagement on top of PagerDuty's system of record. Every
other acceptance criterion in this story depends on the propose→approve→send
mechanism existing first.

**Independent Test**: From an incident's room, propose a PD "acknowledge"
action. Confirm it appears as a pending, unsent proposal. Approve it as a
human. Confirm it is sent exactly once and the outcome (success or honest
failure) lands on the timeline with the approval's provenance.

**Acceptance Scenarios**:

1. **Given** an open incident with no linked PagerDuty incident yet, **When**
   a member proposes a "create PD incident" room action, **Then** the
   proposal is recorded as pending — nothing is sent to PagerDuty yet.
2. **Given** a pending PD action proposal, **When** a human approves it,
   **Then** it is sent to PagerDuty exactly once, and the send's outcome
   (including the newly created PD incident's id, for a create action) is
   recorded on the incident timeline with the approval's provenance (who
   approved, which proposal version).
3. **Given** a pending PD action proposal that has NOT been approved,
   **When** any process attempts to send it, **Then** the send is refused —
   nothing reaches PagerDuty without an explicit human approval bound to
   that exact proposal.
4. **Given** a PD action proposal that was approved and already sent, **When**
   the same send is attempted again (e.g. a retry, a duplicate request),
   **Then** it is not sent a second time — the timeline shows exactly one
   send outcome for that proposal.
5. **Given** an open incident that already has a linked PagerDuty incident
   (created earlier, or opened originally by an inbound PD trigger), **When**
   a member proposes an "acknowledge" or "resolve" action, **Then** the
   proposal targets that already-linked PD incident — no second PD incident
   is created.

---

### User Story 2 - Write actions use a separately-scoped credential (Priority: P1)

As a platform operator, I want PagerDuty write actions to require their own,
explicitly-configured credential — never silently inherited from the
existing read-only token — so that connecting PagerDuty for on-call reads
(feature 028) never accidentally grants this room the power to create or
close PagerDuty incidents.

**Why this priority**: Equal priority to Story 1 — this is a named,
non-negotiable constraint in the story's own acceptance criteria (read creds
never silently gain write power) and a direct instance of the platform's
least-privilege posture (Constitution Principle II). Shipping Story 1
without this would grant write capability to every tenant that has ever
configured PagerDuty for on-call reads, without their knowledge or consent.

**Independent Test**: For a tenant that has configured the existing
read-only PagerDuty token but has NOT configured a write token, attempt to
approve and send a PD action proposal. Confirm it fails closed with an
honest "PagerDuty write access not configured" outcome — never a silent
success using the read token.

**Acceptance Scenarios**:

1. **Given** a tenant with only the existing read-only PagerDuty token
   configured, **When** a PD action proposal is approved and sent, **Then**
   the send fails closed with an honest, named reason (write credential not
   configured) — the read-only token is never used for a write call.
2. **Given** a tenant that has explicitly configured a separate PagerDuty
   write credential, **When** a PD action proposal is approved and sent,
   **Then** the write credential is used and the call succeeds (or fails
   with PagerDuty's own honest error) — the read-only token plays no part.
3. **Given** a tenant with a configured write credential that is later
   removed by an admin, **When** a new PD action proposal is approved and
   sent, **Then** it fails closed the same way as Scenario 1 — removing the
   credential immediately revokes write capability for new sends.

---

### User Story 3 - Every write lands on the timeline with approval provenance (Priority: P2)

As a manager or auditor reviewing an incident after the fact, I want every
PagerDuty write this room performed to be visible on the incident timeline
together with who proposed it, who approved it, and what PagerDuty actually
returned, so the room's own record explains every external side effect it
caused.

**Why this priority**: Builds directly on Stories 1–2's mechanism — an
audit trail is the payoff of routing every write through a single gated
path, but it is not required for the propose/approve/send mechanism itself
to function, so it can be validated as an additive, lower-risk layer on top.

**Independent Test**: Perform a create, an acknowledge, and a resolve action
(each approved and sent) against a fixture PagerDuty client. Confirm the
timeline shows, for each, the proposer, the approver, the approved version,
and PagerDuty's own outcome (success detail or honest failure) — never a
send with no corresponding timeline record.

**Acceptance Scenarios**:

1. **Given** a successfully sent PD action, **When** the incident timeline is
   read, **Then** it shows the proposal (who proposed it, what action, what
   parameters), the approval (who approved it, when), and the send outcome
   (PagerDuty's response or an honest failure detail) as distinct,
   attributable facts.
2. **Given** a PD action that failed at PagerDuty's end (e.g. the PD
   incident no longer exists, a transport error), **When** the incident
   timeline is read, **Then** the failure and its honest detail are visible
   — never a silent drop and never a fabricated success.

### Edge Cases

- What happens when two members both approve the same pending PD action
  proposal (e.g. two browser tabs, a race)? Only one approval is honored per
  proposal version (mirrors the existing feature-007/009 approval-gate
  guarantee); the second approval attempt is a no-op, not a duplicate send.
- What happens when a member proposes "acknowledge" or "resolve" for an
  incident with no linked PagerDuty incident at all (never created, never
  opened via a PD trigger)? The proposal is rejected at propose time with an
  honest "no linked PagerDuty incident" reason — never silently accepted and
  later failing at send time with a confusing PagerDuty error.
- What happens when a "create" action is approved and sent, but the network
  call to PagerDuty fails after PagerDuty has actually created the incident
  (an ambiguous outcome)? The send records an honest failure; a human can
  see PagerDuty's own state and decide whether to retry — the system never
  guesses that a second incident should be created.
- What happens when an org's write credential is valid but the underlying
  PagerDuty account lacks permission for the specific write (e.g. no
  permission to create incidents on that service)? PagerDuty's own
  rejection is surfaced as the honest failure detail — not conflated with
  the "credential not configured" outcome from Story 2.
- What happens when a member proposes a PD action on an incident that has
  since closed? Proposing (and approving) is still possible — a closed
  incident may still need its PagerDuty counterpart resolved — but this is
  a room action, not automation, so no special handling beyond the normal
  gate is required.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The room MUST let a member propose a PagerDuty "create
  incident", "acknowledge incident", or "resolve incident" action for the
  current Landfall incident.
- **FR-002**: A proposed PD action MUST NOT be sent to PagerDuty until an
  explicit human approval is recorded for that exact proposal version
  (mirrors the existing propose→approve→send safety property this platform
  already uses for remediation actions and stakeholder comms —
  Constitution Principle V).
- **FR-003**: An approved PD action MUST be sent at most once — a retried or
  duplicated send attempt for an already-sent proposal MUST NOT reach
  PagerDuty a second time.
- **FR-004**: PagerDuty write calls (create/acknowledge/resolve) MUST use a
  credential that is explicitly and separately configured for write access
  — the existing read-only on-call credential (feature 028) MUST NOT be
  usable for any write call.
- **FR-005**: When no write credential is configured for a tenant, an
  approved PD action's send MUST fail closed with an honest, named reason
  distinguishing "not configured" from a PagerDuty-side failure — never a
  silent success and never a use of the read-only credential.
- **FR-006**: An "acknowledge" or "resolve" proposal MUST target the
  PagerDuty incident already linked to the current Landfall incident
  (established either by an earlier "create" action or by the incident
  having originally opened via an inbound PagerDuty trigger); proposing one
  for an incident with no linked PagerDuty incident MUST be rejected at
  propose time with an honest reason.
- **FR-007**: A successful "create" action's resulting PagerDuty incident id
  MUST become the linked PagerDuty incident for the current Landfall
  incident, available to later "acknowledge"/"resolve" proposals on the
  same incident.
- **FR-008**: Every PD action's full lifecycle — proposal (who, what, what
  parameters), approval (who, when), and send outcome (success detail or
  honest failure) — MUST be recorded on the incident timeline as
  attributable, immutable facts (Constitution Principle IV).
- **FR-009**: The system MUST NOT fabricate or guess a PagerDuty outcome —
  an ambiguous or failed send is always recorded as an honest failure, never
  inferred as a success.

### Key Entities

- **PD action proposal**: A pending, versioned request to create, acknowledge,
  or resolve the linked PagerDuty incident, carrying its proposer and
  parameters — sent only after an explicit human approval bound to its exact
  version.
- **Linked PagerDuty incident**: The PagerDuty incident id associated with
  the current Landfall incident, established either by a prior inbound
  PagerDuty trigger or by a successful "create" action from this feature.
- **Write credential**: A PagerDuty credential explicitly configured for
  write access, distinct from and never inherited from the existing
  read-only on-call credential.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A member can propose, get approved, and see a PagerDuty
  incident action sent, entirely from the war room, with zero direct
  PagerDuty tool use.
- **SC-002**: 100% of PD actions require an explicit human approval bound to
  the exact proposal version before any PagerDuty call is made — zero
  unattended sends, verified structurally.
- **SC-003**: 100% of PD action sends for a tenant with no write credential
  configured fail closed with an honest, named reason — zero use of the
  read-only credential for a write call, verified structurally.
- **SC-004**: Every sent PD action has exactly one corresponding send
  outcome on the incident timeline, even under retried/duplicated send
  attempts (verified under a simulated race).
- **SC-005**: 100% of PD action proposals, approvals, and outcomes are
  visible on the incident timeline with full attribution (proposer,
  approver, PagerDuty's own response or honest failure).

## Assumptions

- **Reuses the platform's existing propose→approve→send safety machinery**
  rather than inventing a new one: the same version-bound,
  human-approval-only, at-most-once-send guarantee this platform already
  enforces for remediation actions (feature 007) and stakeholder
  communications (feature 009). This spec does not require literally
  reusing either existing implementation's data shape — see plan.md for
  which one this feature builds on and why — only that the same safety
  *properties* hold.
- **Write-credential configuration UI is out of scope for this story**: FR-004/
  FR-005 require the credential to be separately configurable, but the
  admin-facing form for entering it reuses the existing per-provider
  integration config surface (feature 018/041) — no new UI concept, just a
  new field on the existing PagerDuty provider's configuration.
- **"Linked PagerDuty incident" resolution reuses existing data**: an
  incident opened via the inbound PagerDuty trigger (story #206) already
  records the originating PagerDuty incident id on its timeline; this
  feature reads that existing fact rather than introducing a new
  incident↔PD-incident mapping mechanism for that case.
- **No PD escalation-policy or on-call selection is required to create an
  incident** — the "create" action's minimum required input is whatever
  PagerDuty's own incident-creation API requires (a service reference and a
  title); richer targeting (e.g. custom escalation policy override) is not
  a named acceptance criterion and is out of scope.
