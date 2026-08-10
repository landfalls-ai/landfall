# Feature Specification: Explicit no-connection outcome for remediation execution

**Feature Branch**: `086-no-connection-outcome`
**Created**: 2026-08-10
**Status**: Draft
**Input**: GitHub issue [landfalls-ai/landfall#292](https://github.com/landfalls-ai/landfall/issues/292) (Epic #289, story 3 of 4) — "An organization with no cloud connection gets an explicit no-connection outcome, not a dry-run 'executed'"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A responder can tell "we couldn't do this" apart from "we previewed this on purpose" (Priority: P1)

A responder approves a production remediation action (e.g. an ECS rollback) during a live incident. Their organization has not connected an AWS account. The system must tell them, in the outcome itself — not in a field they'd have to know to inspect — that the action could not run because there is no cloud connection, so they keep escalating instead of believing the incident is mitigated.

**Why this priority**: This is the defect itself. Today `SimulationWriteAdapter` accepts every action type as a fallback, so a no-connection organization's approved action reports `status: 'executed', simulated: true` — the same shape a deliberate, on-purpose dry-run produces. A responder mid-incident reads a status field, not a boolean buried in the payload; the two situations must not look the same at that level.

**Independent Test**: Approve and execute a supported AWS-shaped remediation action for an organization with no AWS connection configured. Confirm the outcome's status/shape is distinguishable from a deliberate dry-run's outcome without inspecting the `simulated` field, and that the specific reason ("no connection configured") is present.

**Acceptance Scenarios**:

1. **Given** an organization with no AWS connection configured, **When** a responder approves and executes a supported AWS-shaped remediation action, **Then** the response reports an outcome distinguishable from `executed` by its top-level status alone, carrying a reason that says no cloud connection is configured.
2. **Given** the same organization and action, **When** the outcome is inspected without reading the `simulated` boolean, **Then** it is still unambiguous that nothing ran against real infrastructure and nothing was deliberately previewed.

---

### User Story 2 - The specific reason a connection couldn't be used survives to the responder (Priority: P1)

An organization's AWS connection might be missing entirely, ambiguous (two connections, none named), or reference a named connection that no longer exists. Each of these is a different, actionable problem ("connect AWS," "pick which connection," "that connection was renamed or removed") and today's `not-configured` / `ambiguous` / `unknown-connection` distinction (feature 046) must not collapse into one generic "it failed" message by the time it reaches the responder.

**Why this priority**: Equal priority to Story 1 — without this, the fix only replaces one uninformative outcome (a false "executed") with another (an undifferentiated "failed"), which is a smaller improvement than the story asks for and reopens the same "what do I do next" problem 046 already solved on the read side.

**Independent Test**: Trigger the no-connection outcome for an organization with (a) zero connections, (b) two unnamed connections, and (c) a named-but-nonexistent connection. Confirm each produces a distinguishable, reason-carrying outcome, still under the same no-connection status class from Story 1.

**Acceptance Scenarios**:

1. **Given** an organization with zero AWS connections, **When** an approved AWS-shaped action executes, **Then** the outcome's reason indicates no connection is configured.
2. **Given** an organization with two unnamed AWS connections, **When** an approved AWS-shaped action executes, **Then** the outcome's reason indicates the choice is ambiguous.
3. **Given** an organization whose proposal named a connection that no longer exists, **When** the approved action executes, **Then** the outcome's reason indicates that named connection was not found.

---

### User Story 3 - A deliberate dry-run keeps working exactly as before (Priority: P2)

On `dev`, and for any action type no real write adapter supports, previewing an action via the simulation adapter is a real, wanted capability (feature 007) and must remain exactly as easy to reach and exactly as clearly labeled as it is today.

**Why this priority**: A regression here would be worse than the original defect — it would make the deliberately-supported preview path harder to use or ambiguous, in the course of fixing an unrelated failure mode. Lower priority than Stories 1-2 only because it is a non-regression guarantee, not new behavior.

**Independent Test**: Run the existing simulation-path test(s) unmodified. Separately, execute an approved action of a type no real adapter supports, for an organization that DOES have a working AWS connection, and confirm it still reports as a deliberate simulated dry-run, not as a no-connection outcome.

**Acceptance Scenarios**:

1. **Given** an action type no real adapter supports, **When** it is approved and executed for any organization (connected or not), **Then** the outcome reports a deliberate simulated dry-run, identical in shape to today.
2. **Given** the pre-existing simulation-path automated test(s), **When** this feature ships, **Then** they pass unmodified.

---

### User Story 4 - The postmortem and manager brief show what actually happened (Priority: P3)

Someone writing the postmortem or reading the manager brief (feature 042) after the incident needs to see, for each remediation action, whether it executed for real, was deliberately previewed, or could not run at all for lack of a cloud connection — never a projection that reads "executed" for something that never touched real infrastructure and never touched a preview.

**Why this priority**: Lower priority because it is a read-side consequence of Stories 1-2 landing correctly (event-sourced — get the event payload right and every downstream projection follows), not new logic of its own.

**Independent Test**: Produce one incident containing a real execution, one deliberate dry-run, and one no-connection outcome. Confirm the timeline, postmortem, and manager brief each render the three distinctly.

**Acceptance Scenarios**:

1. **Given** a timeline containing all three outcome kinds, **When** the postmortem or manager brief is generated, **Then** each remediation action is labeled with which of the three actually happened.

---

### Edge Cases

- What happens when the action type is not AWS-shaped at all (no real adapter has ever claimed it) for a no-connection organization? → Unaffected: it still reaches the simulation adapter and reports a deliberate dry-run, because the original reason `SimulationWriteAdapter` exists as an always-supports fallback (no real adapter for that action type) is a different cause from "no AWS connection," and only the latter gets the new outcome.
- What happens when an organization DOES have a working AWS connection but the actual AWS call fails (permission denied, service error)? → Unaffected by this feature: that is an existing, different `failed` outcome (an adapter-reported failure) and must remain distinguishable from the new no-connection outcome — the two must never share a status/reason.
- What happens when a proposal names a connection that existed at proposal time but was deleted before execution? → Reported as the same "named connection not found" reason as Story 2 Scenario 3 — resolved fresh at execution time, not from a value captured earlier.
- What happens on replay of an incident timeline recorded before this feature shipped? → Existing `remediation.executed`/`remediation.failed` events reduce exactly as they always have; this feature does not reinterpret historical events into the new outcome.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST produce an outcome for an approved, AWS-shaped remediation action executed by an organization with no usable AWS connection that is distinguishable from a deliberate dry-run's outcome by a top-level status/type, not only by a boolean field.
- **FR-002**: The system MUST produce this distinguishable no-connection outcome for exactly the set of cases feature 046 already classifies as a credential-resolution refusal for that organization (no connection configured, two or more unnamed connections, a named connection that does not exist) — reusing that classification, not inventing a new one.
- **FR-003**: The specific refusal reason (not-configured / ambiguous / named-connection-not-found) MUST be preserved and visible in the outcome, not collapsed into one generic failure message.
- **FR-004**: The system MUST leave the deliberate dry-run path (an action type with no real adapter) unchanged in behavior, in how it is reached, and in the shape of its reported outcome.
- **FR-005**: The system MUST distinguish "no connection available" from "a real adapter attempted the action and it failed" (e.g. an AWS-side error) — these MUST NOT share the same outcome status or be confusable from the responder-visible outcome alone.
- **FR-006**: The no-connection outcome MUST be recorded on the incident timeline as an event, following the same event-sourcing pattern every other remediation transition already uses.
- **FR-007**: The postmortem (feature 008) and manager brief (feature 042) MUST render the no-connection outcome distinctly from both an execution and a deliberate dry-run wherever they currently render remediation outcomes.
- **FR-008**: This feature MUST introduce no database migration and no new persisted entity.
- **FR-009**: The existing human-approval gate (feature 007, `canExecute`) MUST be unchanged — this feature only changes how a post-approval execution attempt is reported when no connection is usable, never whether or when approval is required.
- **FR-010**: Existing automated coverage of the deliberate simulation/dry-run path MUST continue to pass unmodified.

### Key Entities

- **No-connection remediation outcome**: The distinguishable result of an approved, AWS-shaped remediation action that could not execute because the organization's AWS connection could not be resolved (not-configured, ambiguous, or named-but-missing) — carries which of those three reasons applies.
- **Organization AWS connection resolution**: The existing, reused (feature 046) per-organization classification of whether an AWS connection is usable, ambiguous, or absent.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In a test with an organization that has no usable AWS connection, approving and executing a supported AWS-shaped action reports an outcome that is distinguishable from `executed` (deliberate or otherwise) by its status/type alone, 100% of trials.
- **SC-002**: For the same organization, the reason reported distinguishes not-configured, ambiguous, and named-connection-not-found from one another, 100% of trials across all three cases.
- **SC-003**: An action type with no real adapter continues to report a deliberate simulated dry-run, unchanged, for both connected and unconnected organizations, 100% of trials — and the pre-existing simulation-path test(s) pass with zero modification.
- **SC-004**: Every no-connection outcome appears on the incident timeline and is rendered distinctly (not as "executed" and not merged into a generic failure line) in both the postmortem and the manager brief, 100% of trials.
- **SC-005**: An AWS-connected organization whose real adapter attempts and fails an action continues to receive a `failed` outcome distinct from the no-connection outcome, 100% of trials — the two are never the same status.

## Assumptions

- This story builds on the credential-resolution behavior epic #289 story 1 (issue #290, `specs/084-remediation-credential-resolution/`) introduces — an organization's AWS connection resolution (ok / not-configured / ambiguous / unknown-connection) happening per execution rather than being structurally impossible today. That story's own spec explicitly scopes "present the no-connection reason to the responder in a particular way" out of itself and into this one (its Assumptions section). Where #290 has not yet landed on the branch this feature is implemented against, this feature's design targets the resolution contract #290's spec/plan/contracts already define (`TenantCredentialResolver`'s existing `not-configured`/`ambiguous`/`unknown-connection`/`unknown-source`/`invalid-config` vocabulary), so the two land coherently regardless of merge order.
- "AWS-shaped action" means an action type a real AWS write adapter is capable of handling in principle (i.e., `supportsAwsAction` would claim it) — this is the existing distinction already used to decide whether "no real adapter" fallback applies, per issue #292's own design constraints.
- The exact new status value/vocabulary used for the no-connection outcome (e.g., a new `RemediationStatus`/event-payload field, versus a distinguishing `reason` code on the existing `failed` status) is a technical design decision left to the implementation plan; this specification defines the required distinguishability and information content, not the internal representation.
- Recording which specific organization connection *did* execute an action (when one did) is a separate, explicitly out-of-scope story in the same epic (epic #289, story 4 / issue #293) and is not required here.
- No new external integration or credential type is introduced; this is purely an outcome-reporting change layered on existing, already-adopted mechanisms (046's resolution vocabulary, 007's event-sourced remediation timeline).
