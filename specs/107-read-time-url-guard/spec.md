# Feature Specification: Read-Time URL Guard for Fetch-Based Provider Paths

**Feature Branch**: `107-read-time-url-guard`
**Created**: 2026-08-11
**Status**: Draft
**Input**: User description: "Story #333 (landfalls-ai/landfall, Epic #331): Validate at the moment of the request, not only at save time — the fetch-based provider paths (Datadog, mock-adapter) must route through the guarded fetch at request time, so a URL that passed validation when it was saved cannot resolve somewhere else by the time an incident actually reads from it."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A stored provider address is re-checked every time it is used, not only when it was saved (Priority: P1)

An organization administrator configured a telemetry provider (for example, Datadog) with a custom API base address, which passed address validation at the moment it was saved (sibling story #332's save-time boundary). Weeks later, the DNS name behind that address changes to point somewhere Landfall must never reach on the organization's behalf — a private address inside Landfall's own network, or another location the platform is required to refuse. The next time an incident investigation reads from that provider, Landfall must catch this at the moment of the read and refuse to connect, exactly as if the address had been invalid on day one.

**Why this priority**: This is the story that makes the save-time check (sibling story #332) a real control rather than a paper one. Without it, a validated-at-save-time address is only ever checked once, and the gap between "validated" and "connected" — which can be months — is exactly the window an adversary needs. This is the single highest-value story in the epic after the save-time check itself.

**Independent Test**: Configure a provider with an address that resolves to an allowed location at save time, then change what that address resolves to before the provider is read from again. Confirm the read is refused and no connection is attempted to the newly-resolved (disallowed) location. This is testable end-to-end without any other epic story having merged, using a stub resolver.

**Acceptance Scenarios**:

1. **Given** a provider connection was configured with an address that resolves to a disallowed location by the time of the read, **When** an investigation reads from that provider, **Then** the read is refused before any network connection is attempted, and no data or error from the disallowed location ever reaches the platform.
2. **Given** a provider connection's address resolved to an allowed location at configure time and resolves to a disallowed location at read time, **When** the read is attempted, **Then** the outcome differs from the configure-time outcome in exactly the way that reflects the new resolution — proving the check runs again at read time rather than reusing a cached configure-time verdict.
3. **Given** a provider connection's address remains allowed at read time, **When** an investigation reads from that provider, **Then** the read proceeds normally, connecting to the same address that was found allowed, with the request identifying itself (hostname-carrying details) exactly as it would have without this guard in place.
4. **Given** the provider's response instructs the client to follow a redirect to a different address, **When** that redirect is followed, **Then** the redirect target is checked against the same allowed/disallowed rule before it is followed, or the redirect is not followed at all.

---

### User Story 2 - A refused read looks like an ordinary unavailable source to the investigation, not a crash (Priority: P1)

During a live incident, the diagnosis agent is investigating using whatever telemetry sources the organization has connected. One of those sources' stored address is refused at read time (per User Story 1). The investigator experience must not be interrupted by a raw technical failure — the refused source must be reported the same way any other temporarily-unavailable source is reported, so the agent can reason about it and continue investigating with what remains available.

**Why this priority**: A security control that trades a clean investigator experience for a crash is a control operators will be tempted to work around. Equal priority to User Story 1 because the refusal is only a real, sustainable control if it never manifests as an incident-stopping error.

**Independent Test**: Force a read-time refusal (as in User Story 1) during a simulated investigation and confirm the investigation continues, treating the refused source as unavailable rather than terminating or surfacing a raw connection error to the agent.

**Acceptance Scenarios**:

1. **Given** a read is refused at request time, **When** the investigation asks for data from that source, **Then** the investigation receives the same kind of "source unavailable" outcome it would receive for any other genuinely unreachable source, with no unhandled exception and no raw network error text passed through.
2. **Given** a read is refused at request time, **When** the outcome is recorded or logged, **Then** the record is specific enough for an operator to understand a boundary refusal occurred, distinct from an ordinary network timeout or the provider's own error response.

---

### User Story 3 - Existing test seams for provider adapters keep working (Priority: P2)

Engineers extending or testing a provider adapter today inject a substitute network layer to test the adapter's behavior without making a real network call. After this change, that same substitution point must still work exactly as before, so this security control does not force a parallel testing mechanism or break existing adapter tests.

**Why this priority**: Lower priority than the two above because it's an engineering-quality and non-regression requirement rather than a customer-facing behavior, but it gates whether this change can be verified and maintained without friction.

**Independent Test**: Run the existing adapter test suite that substitutes the network layer, unmodified, and confirm it still passes after this feature lands.

**Acceptance Scenarios**:

1. **Given** an adapter test supplies its own substitute network layer, **When** the adapter runs under test, **Then** the substitute is used exactly as before, and the new address-checking behavior does not require the test to change.

---

### Edge Cases

- What happens when the stored address's hostname fails to resolve at read time at all (DNS failure, not merely "resolves to a disallowed location")? It must be treated as a refusal, not as a silent pass-through to whatever address the underlying network layer might otherwise use.
- What happens when a provider's response arrives via multiple chained redirects, some allowed and some not? Every hop must be checked; the first disallowed hop stops the whole request.
- What happens when the organization's provider address was never validated at save time at all (e.g., a connection created before sibling story #332 existed)? The read-time check must still apply — this story does not depend on every stored connection having passed a save-time check to be protected going forward.
- What happens to a provider adapter's own error-message detail (used today to make configuration failures actionable to the administrator) when the address is refused rather than genuinely unreachable? A refusal must be distinguishable from the provider's own error text, so an administrator is not told their credential is wrong when the real reason is a refused address.
- What happens when the same request needs to reuse a persistent connection (keep-alive) across multiple reads to the same provider? Re-validation must not be skippable by keeping a connection open past the point where the address would now be refused.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The platform MUST re-check the allowed/disallowed status of a provider's configured network address at the moment each read is made, not only at the moment the connection was configured.
- **FR-002**: The platform MUST apply this read-time check to every provider integration whose read path makes an outbound web request to an address the organization administrator supplied or influenced.
- **FR-003**: The platform MUST NOT connect to a resolved address that falls into a disallowed location class (as already defined by the platform's existing address-classification control) — the connection must not be attempted at all once an address is found disallowed.
- **FR-004**: The platform MUST use the same location-classification rules for the read-time check as for the save-time check (sibling story #332), so an address that is disallowed at save time is also disallowed at read time and vice versa.
- **FR-005**: The platform MUST re-validate, or refuse to follow, each hop of an HTTP redirect returned by a provider's endpoint — a redirect target must not bypass the address check.
- **FR-006**: The platform MUST connect to the specific address it validated for a given attempt (not re-resolve the hostname a second time after validating), so that the hostname used for validation and the address actually connected to cannot diverge within a single attempt.
- **FR-007**: The platform MUST preserve the outbound request's hostname-identifying details (the information a receiving server needs to serve the correct content and validate a secure connection) even though the connection is made to a specific validated address rather than by re-resolving the hostname.
- **FR-008**: When a read-time check refuses an address, the platform MUST report that read as an unavailable source through the same reporting path used for any other unavailable source, rather than surfacing a distinct or unhandled failure to the investigation.
- **FR-009**: The platform MUST record enough detail about a read-time refusal for an operator to distinguish it from an ordinary network failure or a provider's own error response, without exposing the internal refusal reason to an unprivileged caller.
- **FR-010**: The platform MUST continue to support existing test-time substitution of the network layer for provider adapters, so adapter behavior remains testable without a live network call.
- **FR-011**: This feature MUST NOT change how or whether a provider's genuine (non-refused) error is reported — only the newly-introduced refusal case is a new outcome.
- **FR-012**: The read-time check MUST apply to a stored connection regardless of whether that connection was created before or after sibling story #332's save-time check existed.
- **FR-013**: This feature's scope explicitly EXCLUDES the AWS/CloudWatch provider path, which does not make requests through the same mechanism as the providers in scope here and is covered by a separate, sibling story (#334).

### Key Entities

- **Provider connection address**: The organization-supplied network location (API base URL or equivalent) stored against a configured provider integration, previously checked only when saved.
- **Read-time refusal**: A new, distinct outcome recorded when a provider read is stopped because its resolved address falls into a disallowed location class at the moment of the read.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of reads made through the in-scope provider paths are checked against the current address-classification rules at the moment of the read, verified by a test that exercises every in-scope path, not a partial sample.
- **SC-002**: A provider address that was allowed at configuration time and becomes disallowed before the next read is refused on that next read, in a test that changes what the address resolves to between the two points in time, with zero connections reaching the disallowed location.
- **SC-003**: An investigation that encounters a read-time refusal continues without interruption, and reports the affected source as unavailable — reproduced in a test scenario with 100% of refusal cases resulting in the standard unavailable-source outcome (0% raw/unhandled errors reaching the investigation).
- **SC-004**: Every existing provider-adapter test that substitutes the network layer for testing passes unmodified after this feature ships.
- **SC-005**: A provider address that remains allowed at read time continues to connect successfully and produce the same result it would have before this feature existed, in a full regression pass with zero behavior change for the allowed case.

## Assumptions

- The platform already has an existing, shared definition of which network locations are disallowed (used by sibling story #332 at save time); this feature reuses that same definition rather than introducing a second one.
- "Fetch-based provider paths" refers to provider integrations whose outbound read requests are made through a web-request mechanism the platform can intercept or wrap, as distinct from the AWS/CloudWatch path, which is explicitly out of scope (covered by story #334).
- The mock/template provider adapter used for testing and demonstration purposes is in scope for this guard on the same basis as any other provider whose configuration accepts an organization-supplied address, since it is deployed in the same production registry as real providers.
- Redirects, where a provider's endpoint issues one, are rare in normal operation for the providers in scope; this feature does not need to optimize redirect-following performance, only its safety.
- This feature does not change the save-time check itself (sibling story #332) or introduce a new location-classification scheme — it is solely about re-application of the existing one at a second point in time.
