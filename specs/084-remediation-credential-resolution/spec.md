# Feature Specification: Per-Organization Remediation Write Credentials

**Feature Branch**: `084-remediation-credential-resolution`
**Created**: 2026-08-10
**Status**: Draft
**Input**: GitHub issue [landfalls-ai/landfall#290](https://github.com/landfalls-ai/landfall/issues/290) (Epic #289, story 1 of 4) — "Resolve remediation write credentials per organization, at execute time"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An approved rollback runs against the approving organization's own AWS account (Priority: P1)

A responder in Organization A's war room approves a proposed remediation action (e.g. an ECS service update or a CloudFront invalidation). When the action executes, it must run using Organization A's own connected AWS credentials — never a credential shared across all organizations, and never Landfall's own AWS identity.

**Why this priority**: This is the defect itself. Today the write adapter that actually changes customer infrastructure is built once at process start from one global credential set and never looks at which organization approved the action. The read-side equivalent of this problem (organizations seeing each other's telemetry) was already fixed; the write-side twin has a strictly worse failure mode — a write that silently succeeds against the wrong account, rather than a read that silently returns nothing.

**Independent Test**: Configure two organizations, each with its own AWS connection pointed at a distinct (simulated) account. Approve and execute the same action type in each organization's war room. Confirm each execution reaches only its own organization's account, verified at the point the outbound AWS request is sent — not by inspecting which credentials were merely looked up.

**Acceptance Scenarios**:

1. **Given** an organization with a configured AWS connection, **When** a responder approves and executes a supported remediation action, **Then** the action runs using that organization's own AWS credentials.
2. **Given** two organizations each with a distinct AWS connection, **When** each approves and executes the same action type, **Then** the two executions reach two different AWS accounts.
3. **Given** an organization's AWS connection was only just added (after the service was already running), **When** a responder approves and executes an action, **Then** the newly added connection's credentials are used — no restart is required.

---

### User Story 2 - An organization's execution is refused rather than misdirected when its AWS connection is unusable (Priority: P2)

If an organization has no AWS connection configured, has more than one unnamed AWS connection, or names a connection that does not exist, an approved execution must fail closed with a reason distinguishing which of these happened — it must never fall back to a different organization's credentials, a default account, or Landfall's own AWS identity.

**Why this priority**: A refusal is a correct, unsurprising outcome the responder can act on ("connect AWS first," "your connection is ambiguous — name one"). A silent fallback to the wrong account is the exact defect Story 1 fixes; this story is the same posture applied to every non-happy-path branch, so the fix cannot be undermined by an edge case nobody thought to test.

**Independent Test**: Attempt to execute an approved action for an organization with (a) no AWS connection, (b) two unnamed AWS connections, and (c) a named-but-nonexistent connection. Confirm each fails with a distinguishable reason and no AWS call is made.

**Acceptance Scenarios**:

1. **Given** an organization with no AWS connection configured, **When** an approved action targeting AWS is executed, **Then** execution fails with a reason indicating no connection is configured, and no AWS request is made.
2. **Given** an organization with two AWS connections and no connection named, **When** an approved action is executed, **Then** execution fails with a reason indicating the choice is ambiguous, and no AWS request is made.

---

### User Story 3 - A future reader of the remediation code is told the truth about what it does (Priority: P3)

Several comments in the remediation write path currently describe it as "dry-run only, no real production writes" — which was true when written and is no longer true. A developer or reviewer reading these comments today would draw the wrong conclusion about what already runs in this codebase.

**Why this priority**: Lowest priority because it changes no behavior, but it is what let this defect stay invisible — a confidently wrong comment is more dangerous than no comment, because it stops the next reader from checking. Fixing it alongside the real fix keeps the documentation trustworthy going forward.

**Independent Test**: Read the affected comments after the change and confirm they describe the current, correct behavior (a real AWS-writing adapter is registered, gated by human approval and the existing production-endpoint brake).

**Acceptance Scenarios**:

1. **Given** the remediation write path after this change, **When** a developer reads its module- and class-level comments, **Then** those comments accurately describe that a real AWS adapter is registered and resolves credentials per organization.

---

### Edge Cases

- What happens when an organization's AWS connection is removed or its credentials rotated between when a remediation action is proposed/approved and when it is executed? → Credentials are resolved fresh at execution time, so the action picks up the current state of the connection at the moment it runs, not a stale credential captured earlier in the approval flow.
- What happens when credential resolution itself fails partway (e.g. the temporary-credential exchange errors)? → The execution fails closed with a reported reason; no partial or best-effort credential is ever used.
- What happens for an action type with no matching real adapter (e.g. no AWS adapter supports it)? → Existing dry-run simulation handling is unaffected by this change.
- What happens if an organization has not enabled real production writes (the existing safety brake)? → That brake's behavior is unchanged; this feature only changes which organization's credentials are used when a real write is otherwise permitted.
- Does a human approval requirement change in any way? → No. Every execution still requires prior human approval; this feature only changes which credential the already-approved action runs with.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST resolve AWS credentials for a remediation action at the moment it executes, using the organization that approved it — never before, and never from a value fixed when the service started.
- **FR-002**: The write capability that actually performs an AWS action (the adapter instance and any SDK client/connection it builds) MUST NOT be constructed until an execution is underway, and MUST NOT be retained or reused beyond that single execution. This does not prohibit the organization's credential *resolution* itself from being short-lived-cached (see FR-003) — the constraint is on the write adapter/client, not on the existing, already-bounded resolution cache.
- **FR-003**: The system MUST reuse the organization's already-connected AWS credential configuration and its existing resolution behavior (including how it handles a connection being absent, ambiguous, or explicitly but incorrectly named) rather than introducing a second, separate way to obtain an organization's AWS credentials.
- **FR-004**: The system MUST NOT construct any credential-bearing write capability before an action is actually being executed (i.e., not at service startup).
- **FR-005**: Two organizations with distinct AWS connections executing the same approved action type MUST each reach only their own AWS account, verified at the point the outbound request leaves the system.
- **FR-006**: The system MUST continue to require explicit human approval before any remediation action executes; this change MUST NOT alter when or whether that approval is required.
- **FR-007**: The system MUST leave the existing non-production-endpoint safety default unchanged — real writes to a non-local AWS endpoint remain disabled unless an operator has explicitly enabled them.
- **FR-008**: When an organization's AWS connection cannot be resolved (not configured, ambiguous, or a named connection that does not exist), execution MUST fail with a reason that distinguishes which of these occurred, and MUST make no AWS request.
- **FR-009**: Existing documentation/comments describing the remediation write path MUST be corrected to describe its actual, current behavior rather than the earlier dry-run-only design.
- **FR-010**: Existing automated coverage of the human-approval gate and the remediation execution flow MUST continue to pass without being weakened or removed to accommodate this change.

### Key Entities

- **Remediation action execution**: A single approved action being carried out for one organization; the unit at which credential resolution now happens.
- **Organization AWS connection**: The organization-scoped, already-existing configuration (region, authentication, optional named connection) that a per-organization credential resolution draws from.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In a test with two organizations each connected to a distinct AWS account, approving and executing the same action type in each organization's war room results in each organization's action reaching only its own account, 100% of trials.
- **SC-002**: No credential, connection, or client tied to one organization's AWS account is observable or reachable during another organization's execution, verified structurally rather than only by behavioral sampling.
- **SC-003**: An organization with no AWS connection, or an unresolvable one, receives a distinguishing failure reason for every approved-execution attempt, with zero AWS requests made, 100% of trials.
- **SC-004**: The human-approval requirement for remediation execution is unchanged: 100% of existing approval-gate test coverage continues to pass without modification.
- **SC-005**: A newly added or changed AWS connection for an organization is used by the next execution for that organization with no service restart, bounded by the same short (currently 60-second) credential-resolution cache window the organization's read-side connections already use today (per FR-003) — not immediate mid-window, but never requiring a restart to take effect.

## Assumptions

- This story's scope is the AWS write adapter only (the one real write adapter registered today). Any future non-AWS write adapter (e.g. Kubernetes) will need the same per-organization treatment separately, when it is built — not assumed to be covered here.
- The organization's AWS connection configuration and credential-resolution behavior (including its cache and its handling of missing/ambiguous/named connections) already exist from prior work and are being reused, not redesigned, by this feature.
- The exact internal mechanism for obtaining raw, per-call AWS credentials for the write path (as opposed to the read-side wrapper that already exists) is a technical design decision left to the implementation plan; this specification defines the required behavior and guarantees, not the internal API shape.
- No new persistent storage is introduced; an organization's AWS connection is configured through the existing integrations surface.
- Distinguishing a "no connection" outcome from a successful dry-run "executed" outcome for an organization with no cloud connection at all is explicitly a separate, lower-priority follow-up story in the same epic (epic #289, story 3) and is not required by this specification — this specification only requires that execution fail closed with a reason in that case, not that the reason be presented to the responder in any particular way.
