# Feature Specification: Record which organization connection executed an approved action

**Feature Branch**: `087-record-executing-connection`
**Created**: 2026-08-10
**Status**: Draft
**Input**: GitHub issue [landfalls-ai/landfall#293](https://github.com/landfalls-ai/landfall/issues/293) (Epic #289, story 4 of 4) — "Record which organization connection executed an approved action"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Reconstructing an incident answers "whose account did this run in?" without external access (Priority: P1)

Someone writing the postmortem, answering an auditor, or checking a suspected cross-tenant write needs to know, for a remediation action that actually executed, which of the organization's AWS connections it ran against — reading only the incident's own timeline, not the environment the process happened to be running with at the time.

**Why this priority**: This is the story's entire purpose. Today `remediation.executed`/`remediation.executing` record `adapterId: 'aws'` only — the adapter *class*, not the *account*. While there was exactly one global credential (pre epic #289 story 1) those were the same fact; once credentials are per-organization (issue #290) they are not, and the timeline stops being able to answer this question on its own.

**Independent Test**: Execute an approved AWS-shaped action for an organization with a named AWS connection. Read the resulting `remediation.executing`/`remediation.executed` events directly (no other lookup) and confirm they identify which connection executed, by id and by a human-readable label.

**Acceptance Scenarios**:

1. **Given** an approved AWS-shaped action executes successfully for an organization with one configured AWS connection, **When** the resulting timeline events are read, **Then** they carry that connection's id and human-readable label.
2. **Given** the same scenario, **When** the postmortem (feature 008) or manager brief (feature 042) is generated, **Then** it states which connection/account the action ran in.

---

### User Story 2 - The account identifier appears when it is genuinely known, never fabricated when it is not (Priority: P2)

An AWS connection configured via IAM role assumption has an AWS account id derivable from its role ARN without any extra network call; a connection configured via static access keys does not. The recorded provenance must show the account id when it can be honestly derived and say "unknown" — never guess or omit silently — when it cannot.

**Why this priority**: Lower priority than Story 1 because connection id + label already answers "whose account" for a human reading the postmortem (an administrator can always look up what a labeled connection points to); the account id is a bonus precision layer, not the load-bearing fact. Getting this wrong (fabricating or guessing) would be worse than not having it, which is why it is scoped as its own, careful story rather than folded into Story 1 as an assumed detail.

**Independent Test**: Execute an approved action for one role-mode connection and one keys-mode connection. Confirm the role-mode execution's recorded account id matches the account embedded in its role ARN, and the keys-mode execution's account id is explicitly absent (not a fabricated or default value).

**Acceptance Scenarios**:

1. **Given** an AWS connection configured via role assumption, **When** an approved action executes against it, **Then** the recorded provenance includes the AWS account id, derived from the connection's own already-stored role ARN — no new network call.
2. **Given** an AWS connection configured via static access keys, **When** an approved action executes against it, **Then** the recorded provenance explicitly states the account id is unknown rather than omitting the field ambiguously or fabricating a value.

---

### User Story 3 - Provenance is captured at execution time, not reconstructed later from configuration (Priority: P1)

The connection identity recorded on the timeline must reflect what the executing code actually resolved and used at the moment of execution — not a lookup performed later against configuration that may since have been renamed, re-pointed, or deleted.

**Why this priority**: Equal priority to Story 1 because this is what makes the recorded fact trustworthy at all — the parent epic's whole premise is that configuration is mutable and a later reconstruction would produce a plausible-looking but potentially false answer, exactly the failure class the epic exists to close.

**Independent Test**: Execute an approved action, then rename or delete the connection that executed it. Confirm the already-recorded timeline event's connection identity is unchanged and still reflects what actually ran, and that replaying the timeline reproduces the identical recorded fact.

**Acceptance Scenarios**:

1. **Given** a connection that executed an action is later renamed, **When** the original timeline event is read again, **Then** it still shows the connection identity as it was at execution time, not the new name.
2. **Given** a connection that executed an action is later deleted, **When** the original timeline event is read again, **Then** it is unaffected — the recorded connection id and label remain exactly as captured, and no lookup against current configuration is attempted or required to read it.

---

### Edge Cases

- What happens when a timeline recorded before this feature shipped (no connection-identity fields present) is replayed or read? → It reduces without error; readers report the account/connection as unknown rather than fabricating a value, exactly as an honest "absent" case would be reported for a keys-mode connection today.
- What happens for a deliberate dry-run (the simulation adapter)? → Unaffected: the simulation adapter is not a real organization connection, and this feature does not attach connection identity to a simulated execution — there is none to attach.
- What happens for the no-connection outcome (a sibling story in this epic)? → Unaffected: that outcome by definition never reaches adapter execution, so there is no connection identity to record for it; this feature only concerns an execution that actually ran.
- What happens if credential resolution itself changes state between the read used for the no-connection check and the read used to capture provenance for a successful execution? → Not a concern this feature introduces: both draw from the same per-call resolution already performed once for that execution; no second, independently-timed resolution is added.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST record, on the timeline events produced by a real (non-simulated) remediation execution, the identity of the organization's connection that executed it — at minimum its connection id and a human-readable label.
- **FR-002**: The recorded connection identity MUST be captured from what the executing code itself resolved for that execution, not derived by a separate lookup against configuration at read time.
- **FR-003**: The system MUST include an AWS account identifier in the recorded provenance when it can be derived from the connection's own already-stored configuration without an additional network call, and MUST explicitly represent it as unknown (never fabricated, never silently omitted in an ambiguous way) when it cannot.
- **FR-004**: No credential material (access key, secret, session token, or any value that could be used to reconstruct one) MUST appear in any timeline event payload, audit log entry, or application log line produced by this feature.
- **FR-005**: A timeline recorded before this feature shipped MUST continue to be replayable without error; the absence of the new fields MUST be treated as "unknown," never as a fabricated or default connection identity.
- **FR-006**: The postmortem (feature 008) and the manager brief (feature 042) MUST be able to state which connection/account an executed action ran in, or state that it is unknown — never a value not actually recorded.
- **FR-007**: This feature MUST NOT introduce a database migration or a new persisted entity.
- **FR-008**: This feature MUST NOT introduce a new timeline event type — the connection identity rides the existing `remediation.executing`/`remediation.executed` event types as additive payload fields.
- **FR-009**: The recorded connection label shown to a human MUST be a human-readable name, never a raw internal identifier presented as if it were one (the existing identity-guardrail convention this codebase already applies elsewhere).
- **FR-010**: This feature MUST NOT change when, whether, or how a remediation action is approved or executed — it only changes what is additionally recorded about an execution that already happened under the existing approval gate.

### Key Entities

- **Execution connection provenance**: The connection id, human-readable label, and (when derivable without a network call) AWS account id of the organization connection that actually executed a given remediation action — captured once, at execution time, and never re-derived.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Reading only a completed incident's own timeline (no external configuration lookup, no access to the environment the process ran with), a reader can identify which connection executed each real remediation action, 100% of trials where the connection was a named, resolvable one.
- **SC-002**: For a role-mode connection, the recorded account id matches the account embedded in that connection's role ARN, 100% of trials; for a keys-mode connection, the account id is explicitly recorded as unknown, 100% of trials.
- **SC-003**: Renaming or deleting a connection after it executed an action does not change what the already-recorded timeline event reports, verified by reading the event before and after the configuration change.
- **SC-004**: No credential value appears in any event payload, audit entry, or log line produced by this feature, verified by a dedicated test, not by inspection alone.
- **SC-005**: A timeline recorded before this feature shipped replays with zero errors and reports connection identity as unknown for every pre-feature event, 100% of trials.
- **SC-006**: No new database migration and no new persisted entity are introduced.

## Assumptions

- This story builds on the same per-organization AWS connection resolution introduced by epic #289 story 1 (issue #290, `specs/084-remediation-credential-resolution/`) and reuses the same resolution result the execution path already computes for that call — it does not perform a second, independent resolution just to capture provenance. Where #290 has not yet landed on the branch this feature is implemented against, this feature's design targets the same resolution contract (connection id, and, where available, an account identifier) that story #290's and sibling story #292's (`specs/086-no-connection-outcome/`, issue #292) specs already define, so all three land coherently regardless of merge order.
- "Account/role identifier where the resolver already has it" is read literally: this feature does not add a new AWS API call (e.g. an extra `GetCallerIdentity`) purely to obtain an account id for audit purposes; it uses only what the connection's own stored configuration already makes derivable without a network round trip (i.e., a role-mode connection's account, parseable from its own stored role ARN).
- The no-connection outcome (issue #292) and this story are complementary, not overlapping: #292 covers what is recorded when execution could NOT happen; this story covers what is recorded when it DID.
- No new external integration or credential type is introduced; this is purely an additive provenance-recording change layered on the existing event-sourced remediation timeline (feature 007) and the existing per-organization connection resolution (feature 046).
