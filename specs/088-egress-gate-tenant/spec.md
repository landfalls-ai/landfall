# Feature Specification: Derive the Egress Gate From What the Tenant Configured

**Feature Branch**: `088-egress-gate-tenant`
**Created**: 2026-08-10
**Status**: Draft
**Input**: User description: "Derive the egress gate from what the tenant configured, not from Slack" (GitHub issue landfalls-ai/landfall#301, Epic #300)

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A non-Slack chat provider actually arms outbound messages (Priority: P1)

An organization administrator connects and verifies a chat provider other than Slack (for example, Microsoft Teams) as their outbound stakeholder-communications channel, then turns on real egress. Today, turning on real egress has no effect for this organization: the underlying gate checks specifically for a configured Slack connection, so even though the admin did everything asked of them, every outbound message keeps going to the simulated channel instead of the real one — silently, with no error to act on.

**Why this priority**: This is the entire defect the story exists to fix. Without it, any organization that doesn't use Slack cannot use real egress at all, no matter what they configure or how many times they toggle the setting — the feature is completely unusable for them today.

**Independent Test**: Configure a tenant with only a non-Slack chat-capable provider connection (verified/configured) and the real-egress flag enabled; confirm the tenant's egress posture now reports armed, with no code change required beyond this story.

**Acceptance Scenarios**:

1. **Given** a tenant has configured and verified a non-Slack chat provider and has turned on the real-egress setting, **When** the tenant's egress posture is read, **Then** it reports real egress as armed.
2. **Given** a tenant has configured and verified a non-Slack chat provider but has never turned on the real-egress setting, **When** the tenant's egress posture is read, **Then** it reports real egress as not armed.

---

### User Story 2 - An org with no eligible provider connected stays honestly unarmed (Priority: P1)

An organization turns on the real-egress setting before connecting any chat provider at all — or connects a provider that isn't eligible for outbound messaging. The setting alone must never be read as "armed"; a provider connection remains a precondition, exactly as it is today for Slack.

**Why this priority**: Broadening eligibility beyond Slack must not accidentally broaden it to "the flag alone is enough" — that would be a real regression, sending messages nobody actually has a working destination for.

**Independent Test**: Configure a tenant with the real-egress flag turned on but zero configured chat-capable provider connections; confirm the posture reports not armed.

**Acceptance Scenarios**:

1. **Given** a tenant has turned on the real-egress setting but has no configured provider eligible for the capability being armed, **When** the tenant's egress posture is read, **Then** it reports real egress as not armed.
2. **Given** a tenant has never turned on the real-egress setting, **When** the tenant's egress posture is read, **Then** it reports real egress as not armed regardless of how many eligible providers are configured.

---

### User Story 3 - Adding a new provider to the catalog requires no gate change (Priority: P2)

A future engineer adds a new chat-capable provider to the integration catalog (as already happened for Teams and Telegram). That provider must become eligible to arm real egress automatically, without anyone having to remember to also edit the egress gate's own logic — because the previous, Slack-only version of this exact gate is the reason this story exists at all, and a hardcoded list of eligible providers just reproduces the same defect one provider wider.

**Why this priority**: This is what keeps the fix from silently rotting the same way the original Slack-only version did. It is lower priority than the two user-facing behaviors above because it is a maintainability property, not something an end user directly observes today.

**Independent Test**: Add a new provider declaring the relevant capability to the registry and confirm — without touching the gate's own logic — that a tenant with only that provider configured is now correctly reported as eligible to be armed.

**Acceptance Scenarios**:

1. **Given** a new provider is added to the integration catalog declaring the capability the gate checks, **When** a tenant configures only that provider and turns on real egress, **Then** the posture reports armed with no edit to the gate's decision logic.

---

### Edge Cases

- A tenant has a provider connection stored but its configured state is false (for example, a partially-saved or since-removed configuration) — it must not count as eligible.
- The tenant's non-secret configuration data cannot be read at all (a config-store failure) — the posture must resolve to not armed, exactly as it does today, never to armed and never to an error that crashes the caller.
- A tenant that was armed under the old, Slack-only logic (Slack connected, flag on) must still read as armed after this change — no existing tenant's posture may regress.
- A tenant has a provider connected that has no relevant capability for the thing being armed (for example, only a telemetry-only or cloud-only provider) — that provider must not count toward eligibility.
- Two connections exist for the same eligible provider (multiple named connections) — at least one being configured is enough; none of them being configured must not count.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST determine whether a tenant is eligible to have real egress armed by checking whether the tenant has at least one configured connection for a provider that declares the relevant capability for the channel being armed — not by checking for one specific hardcoded provider.
- **FR-002**: The system MUST derive the set of eligible providers from the same integration catalog/registry that already declares each provider's capabilities, so that a provider's eligibility follows automatically from its declared capability with no separate, hand-maintained list to keep in sync.
- **FR-003**: The system MUST continue to require the tenant's admin-configured enablement setting to be explicitly turned on; an eligible provider being configured is never, by itself, sufficient to arm real egress.
- **FR-004**: The system MUST report real egress as not armed for a tenant that has never turned on the enablement setting, regardless of how many eligible providers are configured.
- **FR-005**: The system MUST report real egress as not armed for a tenant that has the enablement setting on but has no configured eligible provider connection.
- **FR-006**: The system MUST continue to read the tenant's posture using only the non-secret configuration listing it already reads today, so the posture remains readable even when the secret-storage backend is unavailable.
- **FR-007**: The system MUST NOT introduce any new dependency on the secret-storage backend when computing the tenant's egress posture.
- **FR-008**: The system MUST resolve to "not armed" whenever it cannot read the tenant's non-secret configuration listing (fail closed), asserted directly at the point the posture is computed rather than only at the callers that consume it.
- **FR-009**: The system MUST preserve the existing fail-closed behavior at every call site that already treats a lookup failure as "not armed."
- **FR-010**: The system MUST NOT change the posture reported for a tenant whose eligibility today rests on a configured Slack connection — that tenant's posture before and after this change must be identical for the same underlying configuration.
- **FR-011**: The system MUST NOT cause any tenant who was not previously armed to become armed purely as a side effect of this change — broadening eligibility beyond one hardcoded provider must never widen who counts as armed beyond "configured an eligible provider and turned the setting on."
- **FR-012**: The system's own documentation/comments describing this behavior MUST accurately describe the eligibility rule (any eligible configured provider) rather than continuing to assert that one specific provider's credentials are required.
- **FR-013**: The system MUST remain verifiable against this new eligibility rule using a non-Slack provider, independent of whether that provider's real outbound-send integration has been built yet.

### Key Entities

- **Egress posture**: The tenant-level, non-secret record of whether real (non-simulated) outbound delivery is currently armed for a given capability, derived from (a) an explicit admin enablement setting and (b) whether at least one eligible provider connection is configured.
- **Provider capability**: A declared property of each integration provider in the catalog (for example, that it can carry outbound chat messages) that determines which providers count toward a given capability's eligibility check.
- **Provider connection**: A tenant's stored, non-secret record that a given provider has been configured (and, separately, whether its credentials have been verified) — the thing whose presence or absence the eligibility check reads.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An organization that connects and verifies any chat-capable provider other than Slack, and turns on real egress, has that setting take effect — measured by the posture reporting armed with zero code changes needed for that specific provider.
- **SC-002**: Every organization's real-egress posture computed before this change, for configurations that existed before this change, is unchanged after it — measured by a full pre-existing regression suite passing unmodified.
- **SC-003**: Adding a new eligible provider to the catalog changes who can be armed with zero edits to the eligibility-decision code — measured by a dedicated test that adds a registry entry and observes the eligible set change accordingly.
- **SC-004**: Reading a tenant's egress posture never requires successfully reading tenant secrets — measured by a test that forces the secret backend to fail and confirms the posture is still returned.
- **SC-005**: No organization becomes armed as an unintended side effect of this change — measured by a test asserting an organization with the setting on but nothing eligible configured remains unarmed.

## Assumptions

- "The capability being armed" for this story is the outbound chat/stakeholder-communications channel (the same one the current Slack-only check protects) — this story does not introduce a separate posture per capability; that is the explicitly separate, already-filed follow-up story (#302, per-capability egress consent) building on this one.
- The provider capability already declared for chat-capable providers in the existing integration catalog (used elsewhere to list/describe providers) is the correct signal to reuse for this eligibility check; no new capability taxonomy is introduced.
- "Configured" for eligibility purposes means the tenant's stored connection for that provider is marked configured in the existing non-secret configuration listing — the same signal already used for the Slack-only check today, not a stronger "verified" state.
- The existing informational fields describing specific well-known providers' configured state may remain for backward compatibility/observability, but the arming decision itself must not be limited to reading only those specific fields.
- This story does not add, remove, or change any provider adapter, and does not build a real outbound-send path for any provider that lacks one today — it only changes which providers are recognized as eligible to arm the existing gate.
