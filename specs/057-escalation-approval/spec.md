# Feature Specification: Standing Pre-Approval for Automated Escalation Pages

**Feature Branch**: `057-escalation-approval`
**Created**: 2026-08-08
**Status**: Draft
**Input**: User description: "Standing pre-approval model for automated escalation pages (GitHub issue #211, part of Epic #191 \"P0-2 · Acknowledgement + escalation loop — notice silence\"). Automated follow-up pages (sibling story #210) must not break Constitution Principle V. Resolution: the escalation policy itself is the approval — granted once by an admin, audited, revocable, and version-bound like feature-009 message approvals (edit the policy → re-approve). Record as a deliberate deviation-with-guardrail."
**GitHub**: Story #211, Epic #191

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An admin grants standing approval for the org's escalation policy (Priority: P1)

An organization administrator has configured an escalation policy (sibling story #210's per-org timeout + PagerDuty policy reference or fallback responder list) and wants Landfall's escalation timer to actually be allowed to page people automatically when a responder goes silent. Today nothing can authorize that — story #210's sweep is built to refuse every send until this exists. This story gives the admin a one-time, explicit action that turns it on: reviewing the current policy and granting standing approval for it.

**Why this priority**: Without this, sibling story #210's entire escalation capability is permanently inert (it ships bound to a stub that always refuses) — this is the single action that makes the rest of the epic's promise ("an unacknowledged page escalates without a human babysitting the timer") real rather than theoretical.

**Independent Test**: As an org admin, grant standing approval for the org's current escalation policy; verify a queryable, audited approval record now exists referencing that exact policy version — independently testable without story #210's sweep running at all (this story never sends a page itself).

**Acceptance Scenarios**:

1. **Given** an org admin is viewing the org's current escalation policy, **When** they grant standing approval, **Then** an audited approval record is created, referencing the specific version of the policy that was approved, with the approving admin and timestamp recorded.
2. **Given** a non-admin user, **When** they attempt to grant or revoke standing approval, **Then** the request is rejected and no approval record is created or changed.
3. **Given** an org has no escalation policy configured at all (sibling story #210's documented default/empty state), **When** an admin attempts to grant standing approval, **Then** the system rejects the grant with a clear reason rather than approving an empty or undefined policy.

---

### User Story 2 - An admin revokes standing approval at any time (Priority: P1)

Circumstances change — an admin decides automated escalation paging should stop, at least for now. They need a way to immediately and reliably turn it off.

**Why this priority**: Equal priority to granting — a pre-approval mechanism a human cannot un-grant is not "human-in-the-loop," it's a one-way door, which the whole point of this story (a *revocable* guardrail) rules out. Revocation must be exactly as available and exactly as immediate as approval.

**Independent Test**: With standing approval already granted, revoke it as an admin; verify the very next check for a valid approval reports none, and the revocation itself is audited — independently testable by directly querying the approval state before and after.

**Acceptance Scenarios**:

1. **Given** a valid standing approval exists for an org, **When** an admin revokes it, **Then** the approval is no longer valid, the revocation is audited (admin, timestamp), and any consumer checking for a valid approval afterward sees none.
2. **Given** an org's standing approval was already revoked (or never granted), **When** an admin issues a revoke action again, **Then** the system handles it gracefully (no error, no duplicate audit noise implying a second real revocation happened) and the org's approval state is unchanged.

---

### User Story 3 - Editing the underlying policy invalidates the existing approval (Priority: P1)

An admin who previously approved the org's escalation policy later changes it — a different timeout, a different fallback responder list, or switching between PagerDuty-sourced and fallback-list-sourced chains (sibling story #210's config). The approval that was granted was a review of the *old* policy; it must not silently keep covering whatever the policy has since become.

**Why this priority**: This is the load-bearing safety property of the entire "policy-is-the-approval" model this story implements — without it, an admin's original careful review of policy version 1 would be silently stretched to authorize an unreviewed policy version 4, which is exactly the unattended-write risk Constitution Principle V exists to prevent. It must ship alongside grant/revoke, not as a later hardening pass.

**Independent Test**: Grant standing approval for a policy, then change the underlying policy configuration (via sibling story #210's config endpoint), and verify the previously valid approval is no longer valid — independently testable by checking approval validity immediately before and after the policy edit, with no escalation-sending code involved.

**Acceptance Scenarios**:

1. **Given** a valid standing approval exists for the org's current escalation policy version, **When** an admin edits that policy (timeout, fallback list, or policy source), **Then** the existing approval becomes invalid and a fresh approval is required before automated escalation can resume.
2. **Given** the policy is edited back to a configuration that is byte-identical to a previously-approved version, **When** validity is checked, **Then** the prior approval is still treated as invalidated (a fresh explicit approval is required) — the system never infers "this looks like something that was approved before" as equivalent to an admin actually re-reviewing it now.
3. **Given** the policy has never been edited since it was approved, **When** validity is checked at any later time, **Then** the approval remains valid indefinitely (there is no separate expiration clock — only a policy edit or an explicit revoke invalidates it).

---

### User Story 4 - Automated senders can reliably check for a valid approval (Priority: P1)

Sibling story #210's escalation sweep (or any future automated sender needing the same guardrail) needs a single, unambiguous way to ask "is there currently a valid standing approval for this organization's escalation policy?" and get a trustworthy answer it can act on without needing to understand this story's internal approval/versioning model.

**Why this priority**: This is the actual integration point the rest of the epic depends on — User Stories 1-3 are meaningless to any automated consumer without a reliable, simple way to read the answer. Equal priority to the others because story #210 is already built and waiting on exactly this.

**Independent Test**: Query the approval-check for an org with a valid approval (expect a positive answer naming the approved version), an org with a revoked/never-granted approval (expect a clear negative answer), and an org whose policy was edited after approval (expect a negative answer) — independently testable as a pure read, with no page ever sent.

**Acceptance Scenarios**:

1. **Given** an org has a valid, current-policy-matching standing approval, **When** an automated sender checks for it, **Then** it receives a positive answer that includes the approved policy version.
2. **Given** an org has no valid standing approval (never granted, revoked, or invalidated by a policy edit), **When** an automated sender checks for it, **Then** it receives an unambiguous negative answer — never an error that could be mistaken for "approved" by a caller that fails open.
3. **Given** the check is performed for an organization that does not exist or is not the caller's own tenant, **When** it is queried, **Then** it behaves exactly as "no valid approval" — no cross-tenant information is leaked through this check.

---

### Edge Cases

- Two admins attempt to grant/revoke standing approval for the same org at nearly the same time — the resulting state must be one coherent, auditable outcome (no torn state where the approval record disagrees with the audit log about what happened).
- An admin approves a policy, then a *different* admin edits the policy shortly after — the first admin's approval is still correctly invalidated; invalidation is not scoped to "unless the same admin who approved also made the edit."
- The org's escalation policy is deleted entirely (reverted to unconfigured) after being approved — the approval must not be left dangling as "valid" for a policy that no longer exists; it is invalidated exactly as a policy edit would invalidate it.
- An admin's own permissions are downgraded (no longer an org admin) after they granted an approval — the previously granted approval remains valid (approval is a property of the org's policy state, not a standing grant that depends on the granter's current permission level), but that same person can no longer grant or revoke future approvals.
- A revoke action and a policy edit happen in rapid succession — regardless of order, the end state must be "no valid approval" (revoke-then-edit and edit-then-revoke both land on invalid; there is no path where they compose into an accidentally-valid state).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST provide an admin-only endpoint to grant standing approval for an organization's current escalation policy, recording the specific policy version approved, the approving admin, and a timestamp.
- **FR-002**: The system MUST provide an admin-only endpoint to revoke an organization's standing approval, recording the revoking admin and a timestamp.
- **FR-003**: Every grant and every revoke action MUST be captured by the audit trail (actor, action, target organization, outcome), consistent with the existing audit pattern used for other admin-gated on-call settings.
- **FR-004**: A non-admin request to grant or revoke standing approval MUST be rejected, with no approval-state change and no audit entry implying a change occurred.
- **FR-005**: An attempt to grant standing approval when the organization has no escalation policy configured MUST be rejected with a clear reason, never silently approving an empty or undefined policy.
- **FR-006**: Each standing approval MUST be bound to a specific, identifiable version of the organization's escalation policy at the moment of approval.
- **FR-007**: Any change to the organization's escalation policy (timeout, fallback responder list, or PagerDuty-vs-fallback source) MUST invalidate any existing standing approval for that organization — automatically, without requiring a separate admin action to "notice" the change.
- **FR-008**: A policy edit that reverts the configuration to a value byte-identical to a previously-approved version MUST NOT be treated as still approved — invalidation is permanent per edit event, never inferred away by value comparison.
- **FR-009**: A standing approval, once granted, MUST remain valid indefinitely until explicitly revoked or invalidated by a policy edit — the system MUST NOT impose a separate, undocumented expiration.
- **FR-010**: The system MUST provide a read operation, usable by an automated caller (e.g., sibling story #210's escalation sweep), that answers "does organization X currently have a valid standing approval for its escalation policy, and if so, what version?" — returning a positive result with the version, or an unambiguous negative result, never an error state a caller could mistake for approval.
- **FR-011**: The validity-check operation MUST fail closed: any error, missing organization, or cross-tenant query MUST resolve to "no valid approval," never to an approved state and never to information leakage about another tenant's configuration.
- **FR-012**: A revoke action performed when no valid approval currently exists MUST be idempotent — it MUST NOT produce an error, and MUST NOT create an audit entry implying that a real revocation of an active approval occurred.
- **FR-013**: Concurrent grant/revoke/policy-edit operations against the same organization MUST resolve to one coherent final state — the approval record and the audit trail MUST NOT disagree about what happened.
- **FR-014**: Downgrading the permissions of the admin who originally granted an approval MUST NOT itself invalidate that approval — validity is a property of the org's policy-and-approval state, not of the granter's current permission level.

### Key Entities *(include if feature involves data)*

- **Standing Escalation Approval**: The durable, auditable record that an org admin has reviewed and approved automated escalation paging for the organization's *current* escalation policy. Attributes: organization, the approved policy's version identifier, approving admin, granted timestamp, and current validity (valid / revoked / invalidated-by-edit). Tenant-scoped; at most one currently-valid approval per organization at any time.
- **Escalation Policy Version (reference)**: Not owned by this feature — sourced from sibling story #210's per-organization escalation configuration (timeout, PagerDuty policy reference, or fallback responder list). This feature only needs a stable way to identify "which version of that configuration was this approval granted against" so an edit can be detected and invalidation applied.
- **Approval Audit Entries**: Immutable audit-log entries for every grant and revoke action (including no-op revokes, recorded distinctly from real ones per FR-012), consistent with the platform's existing global audit pattern.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An org admin can go from "escalation policy configured, no approval" to "standing approval granted and confirmable" in a single explicit action, with the approval correctly referencing the exact policy version reviewed.
- **SC-002**: 100% of policy edits made after an approval was granted result in that approval being invalid on the very next validity check — verified across timeout changes, fallback-list changes, and policy-source changes.
- **SC-003**: 100% of validity checks for an organization with no valid approval (never granted, revoked, or invalidated) return an unambiguous negative result — zero cases where an error or missing-data condition is interpreted as approved.
- **SC-004**: 100% of grant, revoke, and no-op-revoke actions produce a correctly distinguishable audit trail entry, verified by an automated test asserting the exact action type recorded for each case.
- **SC-005**: Revocation takes effect for the very next validity check with no observable propagation delay from the caller's perspective (a check performed immediately after a revoke reflects the revoke).

## Assumptions

- **Consumer of this feature**: The primary (and, at this feature's ship time, only) automated consumer of the validity-check operation is sibling story #210's escalation sweep, via the `StandingApprovalPort.getValidApproval(tenantId)` shape #210's own spec already documents (`specs/056-escalation-timer/contracts/escalation-timer.md`). This feature implements the real, durable-storage-backed side of that same port shape — #210's sweep already ships bound to a safe-default "always refuse" stub and only needs its DI binding swapped once this feature lands (already tracked as #210's own blocked task, GitHub issue #489).
- **Policy versioning mechanism**: A simple, monotonically-increasing version counter (or an equivalent content hash) per organization's escalation policy is a sufficient and reasonable default for "detect that the policy changed" — the exact mechanism (counter vs. hash) is an implementation decision for `/speckit.plan`, not a product-scope question; either satisfies FR-006/FR-007/FR-008 as written.
- **No separate expiration policy**: Per FR-009 and the story's own acceptance criteria, this feature does not introduce a time-based re-approval requirement (e.g., "re-approve every 90 days") — only an explicit revoke or a policy edit invalidates an approval. A future story could add one; it is out of scope here.
- **Single current approval per organization**: An organization has at most one currently-valid standing approval at a time (there is no concept of multiple simultaneously-valid approvals, e.g. one per escalation level) — this matches the story's framing of "the policy is the approval," where the policy itself is a single per-org configuration (sibling story #210).
- **Audit mechanism reused, not built**: This feature reuses the platform's existing audit-interceptor pattern (already applied to `apps/core-api/src/oncall/oncall-egress.controller.ts` and similar admin-gated on-call settings) rather than introducing a new audit mechanism.
- **No new timeline event type**: Standing-approval grant/revoke is administrative configuration state, not an incident-scoped fact — it does not need to appear on any specific incident's timeline (unlike, e.g., an escalation itself, which sibling story #210 does record on the incident timeline). It is recorded in the platform's audit trail, which is the correct home for admin configuration changes elsewhere in the codebase (e.g., `oncall-egress`).
