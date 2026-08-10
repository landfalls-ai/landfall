# Feature Specification: Per-Capability Egress Consent

**Feature Branch**: `089-per-capability-egress-consent`
**Created**: 2026-08-10
**Status**: Draft
**Input**: User description: "Per-capability egress consent — arming stakeholder comms must not arm on-call paging" (GitHub issue landfalls-ai/landfall#302, Epic #300)

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Arming stakeholder comms does not silently start paging people (Priority: P1)

An organization administrator turns on real egress so the team can send real stakeholder status updates instead of simulated ones. Today that single decision also, as an unavoidable side effect, arms two other things the admin never asked about: automated on-call paging and the incident channel mirror. The admin who only wanted "let customers see our status updates go out for real" has, without being told, also turned on a mechanism that can wake an on-call responder at 3am.

**Why this priority**: This is the actual harm the story exists to prevent — an administrator's narrow, reasonable request silently produces a much bigger blast radius than they asked for or were warned about.

**Independent Test**: Arm only the stakeholder-comms capability for a tenant; drive a scenario that would page an on-call responder; confirm the page is still simulated (routed to the dry-run adapter), not sent for real.

**Acceptance Scenarios**:

1. **Given** a tenant has armed real egress for stakeholder comms only, **When** an on-call paging scenario is evaluated for that tenant, **Then** the page is still simulated.
2. **Given** a tenant has armed real egress for stakeholder comms only, **When** a stakeholder status update is sent for that tenant, **Then** it goes out for real (subject to the same provider-eligibility precondition as today).

---

### User Story 2 - Arming on-call paging does not silently start sending real stakeholder updates (Priority: P1)

The converse of Story 1: an administrator who wants automated on-call paging armed for real must not find that stakeholder-facing status updates also started going out for real as an unannounced side effect.

**Why this priority**: Proving the separation holds in only one direction would leave the other direction — arguably the more surprising one, since a customer-facing message going out unexpectedly is its own kind of harm — unverified and possibly still broken.

**Independent Test**: Arm only the on-call-paging capability for a tenant; drive a scenario that would send a stakeholder status update; confirm it is still simulated.

**Acceptance Scenarios**:

1. **Given** a tenant has armed real egress for on-call paging only, **When** a stakeholder status update is sent for that tenant, **Then** it is still simulated.
2. **Given** a tenant has armed real egress for on-call paging only, **When** an on-call paging scenario is evaluated for that tenant, **Then** it is sent for real (subject to the same provider-eligibility precondition as today).

---

### User Story 3 - The incident channel mirror is armable independently of the other two (Priority: P2)

An administrator can arm, or leave simulated, the incident channel mirror (the feature that keeps a dedicated chat channel's status message in sync with the investigation) without that decision being coupled to either stakeholder comms or on-call paging.

**Why this priority**: This completes the three-way separation the story's design explicitly calls for. It is P2 rather than P1 because the channel mirror is an internal-facing convenience rather than a decision with the same consequence class as waking someone up or messaging a customer, but the separation is still part of the story's core contract.

**Independent Test**: Arm only the channel-mirror capability for a tenant; confirm a channel-status refresh goes out for real while a stakeholder update and a paging scenario both stay simulated for that same tenant.

**Acceptance Scenarios**:

1. **Given** a tenant has armed real egress for the channel mirror only, **When** the incident channel's status is refreshed, **Then** the refresh goes out for real.
2. **Given** a tenant has armed real egress for the channel mirror only, **When** a stakeholder status update or an on-call page is evaluated for that tenant, **Then** both remain simulated.

---

### Edge Cases

- A capability that has never been explicitly armed reads as not armed, even when a sibling capability has been armed for that same tenant — an unset capability is never inherited from a sibling's state.
- A tenant that had the single, pre-existing enablement flag set to on before this change must, after this change, read as armed on exactly the three paths it was armed on before — no more, no fewer.
- The underlying provider-eligibility precondition (a real, configured, verified provider must exist) still applies per capability exactly as it does today — turning a capability's consent on does not, by itself, arm it if nothing eligible is configured.
- A read of the tenant's posture during a configuration-store outage must resolve every capability to "not armed," never to a partial or stale-cached armed state.
- An administrator disables a capability that was previously armed; the other two capabilities' armed/not-armed state is unaffected by that action.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST track real-egress consent as three independent decisions — stakeholder communications, on-call paging, and the incident channel mirror — rather than one shared decision.
- **FR-002**: The system MUST allow an administrator to arm or disarm any one of the three capabilities without changing the armed/not-armed state of the other two.
- **FR-003**: The system MUST report each capability's armed/not-armed state independently when a tenant's egress posture is read.
- **FR-004**: The system MUST continue to require the existing provider-eligibility precondition (a configured, eligible provider) for each capability, exactly as today, in addition to that capability's own consent.
- **FR-005**: The system MUST treat a capability that has never been explicitly armed as not armed, regardless of whether a sibling capability has been armed.
- **FR-006**: The system MUST, for a tenant whose pre-existing single enablement setting was on before this change, report all three capabilities as armed after this change (subject to their own eligibility preconditions) — preserving that tenant's actual prior behavior exactly, neither widening nor narrowing it.
- **FR-007**: The system MUST NOT persist this per-capability state in any new table or migration — it MUST live in the same existing storage location the single enablement setting already occupies today.
- **FR-008**: The system MUST continue resolving a tenant's egress posture using only the same non-secret configuration source it uses today — no new dependency on the secret-storage backend is introduced by this feature.
- **FR-009**: The system MUST resolve every capability to "not armed" when the underlying configuration read fails, rather than resolving some capabilities and not others, or throwing to a caller that does not already handle it.
- **FR-010**: Each administrator action that arms or disarms a specific capability MUST be independently attributable in the audit trail to the administrator who made it and to which capability was changed.
- **FR-011**: The system MUST preserve a working way to arm or disarm all three capabilities in a single action, for continuity with the tenant's existing single-setting workflow, without that convenience action becoming a second, competing way to set an individual capability's state.
- **FR-012**: The system MUST NOT change which capabilities exist for a tenant's real-egress posture without an explicit administrator action — no capability may become armed as a side effect of any other capability's state changing.

### Key Entities

- **Egress capability**: One of the three independently-consented axes of real (non-simulated) outbound delivery for a tenant — stakeholder communications, on-call paging, or the incident channel mirror.
- **Capability consent**: A tenant-level, admin-set boolean per egress capability recording whether that specific capability has been explicitly armed. Default is unset (not armed).
- **Egress posture**: The tenant's full real-egress state as reported on read — the existing provider-configuration signals plus the armed/not-armed state of each of the three capabilities.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Arming stakeholder comms for a tenant does not, by itself, cause an on-call paging scenario for that tenant to be sent for real — measured directly by driving a paging scenario after arming comms only.
- **SC-002**: Arming on-call paging for a tenant does not, by itself, cause a stakeholder status update for that tenant to be sent for real — measured directly by driving a comms scenario after arming paging only.
- **SC-003**: The incident channel mirror can be armed independently of both other capabilities — measured directly by arming it alone and confirming the other two remain simulated.
- **SC-004**: A tenant whose single pre-existing enablement setting was on before this change is armed on exactly the three paths it was armed on before, measured against a pre-change fixture rather than a freshly-written one.
- **SC-005**: Every administrator action that changes one capability's consent produces an audit record distinctly attributable to that capability and to the acting administrator.
- **SC-006**: Reading a tenant's egress posture never requires a successful secret-store read, and a configuration-store failure resolves every capability to not-armed — both measured directly, not only inferred from callers.

## Assumptions

- This story reuses whatever underlying provider-eligibility signal each of the three existing call sites already uses today (informally, "is a real, configured provider available for this to go out for real at all") without changing what that signal is or how it is computed for any capability — provider eligibility itself is out of scope here (comms' own eligibility rule is the separately-filed, independently-scoped story #301; on-call paging and the channel mirror keep their existing eligibility signal unchanged, since their current implementation is specific to one provider and this story does not extend it to others).
- "Stakeholder comms," "on-call paging," and "incident channel mirror" map onto the three real-egress-gated behaviors that already exist in the product today (feature 009's stakeholder updates; feature 028's automated paging and its incident channel mirror) — this story does not add a fourth capability or a general-purpose extensible capability list in this increment.
- A single, tenant-wide "arm/disarm everything at once" action remains available for continuity with the existing admin workflow and for the existing regression test's behavior; going forward, arming or disarming one capability at a time is the expected admin action, and the all-at-once action is not the primary path this story optimizes for.
- No web/UI surface currently reads or writes this endpoint (verified: no frontend code references it), so this story is a backend contract change only — a UI to expose the three separate toggles is out of scope and is not implied to be blocked by anything in this story.
