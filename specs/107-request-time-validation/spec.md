# Feature Specification: Re-validate provider URLs at the moment of the outbound request

**Feature Branch**: `107-request-time-validation`
**Created**: 2026-08-11
**Status**: Draft
**Input**: GitHub issue #333 (Epic #331) — "Validate at the moment of the request, not only at save time"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A stored provider URL is re-checked every time it is actually used (Priority: P1)

An organization has a Datadog (or other `fetch`-based provider) connection whose `apiBase` override passed the address policy when it was saved. Time passes. The hostname's DNS answer changes — through attacker action, a compromised upstream, or simple reassignment — so it now resolves to an address inside Landfall's own network. The next time an incident investigation reads from that source, the request is refused before any connection is made, exactly as if the value had never passed validation at all.

**Why this priority**: This is what makes the save-time check (already shipped as sibling story #332) an actual control rather than a one-time snapshot. A save-time-only check protects the moment of saving and nothing after it; the value that matters is the one dialled months later, unattended, while an incident is being investigated.

**Independent Test**: Configure a provider's URL override to a hostname that resolves to a permitted address at save time. Change what that hostname resolves to (a forbidden address) without touching the stored configuration. Trigger a read from that source and confirm the request is refused before any network connection is attempted, using the identical address-policy reasoning already enforced at save time.

**Acceptance Scenarios**:

1. **Given** a Datadog connection's stored API base resolves to a forbidden address at the moment of a read (regardless of what it resolved to when it was saved), **When** an investigation queries that source, **Then** the request is refused before any connection is made to that address.
2. **Given** the same URL passed validation when it was configured and its DNS answer changed only afterward, **When** the source is next read, **Then** the outcome is identical to scenario 1 — the earlier pass at save time does not exempt the value from being checked again.
3. **Given** a provider URL that resolves to a permitted address at read time, **When** an investigation queries that source, **Then** the request proceeds and reaches the address that was just validated — not a second, independently-resolved address that could differ from the one just checked.

---

### User Story 2 - A refusal reads as "this source is unavailable," not as a crash (Priority: P1)

When a read-time refusal happens, the investigator agent and the rest of the system see the same kind of outcome they already see for any other source that cannot be reached right now (misconfigured credentials, a network timeout, a provider outage) — not a raw, unhandled transport error, and not a stack trace surfaced into the investigation.

**Why this priority**: Without this, closing the validation gap would trade a security hole for a reliability one — every legitimate address change or DNS hiccup would look like an application crash instead of a normal, already-understood "source unavailable" outcome the rest of the product already knows how to handle.

**Independent Test**: Trigger a read against a source whose stored URL currently resolves to a forbidden address, and confirm the caller (the diagnosis agent's read path) receives the same class of outcome it already receives for a genuinely unreachable source — never an unhandled exception.

**Acceptance Scenarios**:

1. **Given** a source's stored URL resolves to a forbidden address at read time, **When** the investigator agent attempts to read from it, **Then** it receives a normal "source unavailable" outcome through the same path used for any other read failure, and does not receive a raw transport exception.
2. **Given** the same refusal, **When** it is recorded for audit/debugging purposes, **Then** the underlying reason (which address class was refused) is available to operators without being exposed as free-form transport error text to the investigation itself.

---

### User Story 3 - Existing adapter tests keep working unmodified (Priority: P2)

The two `fetch`-based provider paths already have a way for a test to substitute their own responses instead of making a real network call. That mechanism continues to work exactly as it does today after this feature ships, so existing test suites for these adapters do not need to change to accommodate the new validation layer.

**Why this priority**: This is a regression guarantee rather than new user-facing value — it is lower priority than US1/US2 because it protects existing coverage rather than closing a live gap, but a design that broke it would make the feature itself untestable and would silently weaken the very suites meant to catch a regression here.

**Independent Test**: Run the existing test suites for the Datadog plugin and the mock-provider adapter, which supply their own substitute response instead of a real network call, and confirm they pass unmodified.

**Acceptance Scenarios**:

1. **Given** a test supplies its own substitute response for a `fetch`-based provider instead of performing a real network call, **When** that test runs after this feature ships, **Then** it passes exactly as it did before, requiring no change to the test itself.

---

### Edge Cases

- A URL that resolves to a mix of permitted and forbidden addresses at read time is refused outright, matching the existing "a partial pass is a refusal" rule already applied at save time — never filtered down to the allowed subset.
- A read-time refusal must not silently succeed by falling back to some other, unvalidated address for the same hostname.
- A provider's server issues an HTTP redirect during a read; each redirect hop is re-validated the same way the original request was, or the redirect is not followed — a permitted first hop must not become a route to a forbidden destination partway through a single read.
- The value that ultimately connects is the exact address that was just validated for this read — not a second, independent resolution of the same hostname performed moments later, which would reopen the identical race this feature exists to close.
- A read triggered against a provider URL that was never configured (the field left blank, using the provider's normal public default) is not subject to this check at all — there is nothing administrator-supplied to re-validate.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST re-apply the address policy to a stored provider URL at the moment each outbound read actually happens, not only when the value was originally configured.
- **FR-002**: The system MUST refuse a read whose target URL fails the address policy at read time, even when the identical value passed the policy when it was saved.
- **FR-003**: The system MUST connect to the exact address it just validated for a given read — a value must not be re-resolved and connected to separately after having been checked, since a second, independent resolution reopens the race this feature exists to close. Where the underlying client library used by an in-scope provider read path offers no way to pin its own connection to an already-resolved address, the design MUST minimize this gap (re-validating as close to the actual connection as the library allows) and MUST name the accepted, narrower residual explicitly in the planning artifacts, rather than silently claiming full closure it cannot deliver for that one path.
- **FR-004**: The system MUST apply this re-validation to every `fetch`-based provider read path whose destination is administrator-supplied — the Datadog telemetry read path and the mock/template provider's connectivity check are the two in scope today.
- **FR-005**: The system MUST leave the AWS/CloudWatch read path's own outbound-request validation to its own, separately scoped effort (GitHub issue #334) — the two do not share a connection mechanism and are not both closed by this feature.
- **FR-006**: The system MUST re-validate every redirect hop encountered during a read using the same policy applied to the original request, or must not follow the redirect.
- **FR-007**: The system MUST refuse a URL that resolves to a mix of permitted and forbidden addresses at read time outright, never filtering the result down to only the permitted addresses — matching the rule already applied at save time.
- **FR-008**: A read-time refusal MUST present to the rest of the system as a normal "this source is unavailable" outcome — through the same path already used for any other unreachable or misconfigured source — and MUST NOT surface as an unhandled exception or a raw transport error to the investigation.
- **FR-009**: The system MUST make the specific reason for a read-time refusal available for operator-facing audit/debugging purposes, without exposing raw transport detail to the investigation itself.
- **FR-010**: The system MUST reuse the identical, already-implemented address-classification policy applied at save time (sibling story #332) — no second, independently maintained implementation of this policy may be introduced for the read-time check.
- **FR-011**: The system MUST preserve the existing test substitution mechanism each in-scope provider path already offers, so existing adapter tests that supply their own response instead of a real network call continue to work without modification.
- **FR-012**: The system MUST NOT change behavior for a read whose target URL currently resolves to a permitted address — an already-correctly-configured organization's reads continue to succeed exactly as before.

### Key Entities

- **Provider read path**: an outbound, `fetch`-shaped request a source plugin or adapter makes to an administrator-supplied URL in order to serve a telemetry read or a connectivity check. This feature adds a re-validation obligation to each one in scope.
- **Read-time refusal**: the outcome of a provider read path's target URL failing the address policy at the moment of the read — distinct from every other refusal in that it carries an address-policy reason, but presented to the wider system exactly like any other "source unavailable" outcome.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A stored provider URL that currently resolves to a forbidden address is refused at every read, 100% of the time, with zero outbound connections made to that address — regardless of what it resolved to when it was originally saved.
- **SC-002**: A stored provider URL whose DNS answer changes between being saved and being read produces the same refusal outcome as a URL that was forbidden from the start — proven by a test that varies resolution between the two calls.
- **SC-003**: Every redirect a provider read encounters is either re-validated per hop or not followed — proven by a test in which a permitted first hop redirects toward a forbidden address.
- **SC-004**: A read-time refusal is indistinguishable, from the investigator agent's perspective, from any other "source unavailable" outcome already in use — never an unhandled exception.
- **SC-005**: The existing adapter test suites for the two in-scope provider paths pass unmodified after this feature ships.
- **SC-006**: A provider URL correctly resolving to a permitted address continues to succeed at read time with no change in behavior.

## Assumptions

- Sibling story #332 (`specs/106-url-ssrf-boundary/`) has already established the one, shared address-classification policy and its extraction into a policy library independent of the tenant-identity module; this feature reuses that same policy and does not re-derive or extend its classification rules.
- "In scope" for this feature is exactly the two provider read paths whose outbound calls are `fetch`-shaped and whose destination is administrator-supplied: the Datadog telemetry plugin's API base and the mock/template provider's connectivity-check URL. Any future `fetch`-based provider inherits the same obligation through the shared mechanism this feature establishes, but is not separately enumerated here.
- The AWS/CloudWatch read path is explicitly out of scope — its outbound calls go through the AWS SDK's own request-handling layer rather than `fetch`, and closing that path is GitHub issue #334's separate, sibling scope.
- The existing per-adapter test-substitution seam (used today to supply a fake response instead of a real network call in tests) is a contract this feature must preserve, not redesign — its exact mechanism is an implementation detail left to the planning phase.
- "Present as a normal 'source unavailable' outcome" means routing through whatever mechanism the diagnosis agent's read path already uses for any other unreachable-source outcome today; this feature does not introduce a new outcome category for the agent to reason about, only a new reason a familiar outcome can occur.
- A development/CI exemption for non-public, non-TLS sandboxed endpoints (mirroring the exemption sibling story #332 already established at save time) continues to apply consistently at read time — this feature does not narrow or widen that exemption, only extends the same check to a new moment in the URL's lifecycle.
- Whether the connection-pinning half of FR-003 (never a second, independent resolution after validation) can be achieved fully for every in-scope provider read path depends on how much control that path's own client library exposes over its network layer; this is a planning-phase implementation detail, not a product decision, and any narrower-than-ideal outcome for a specific path is recorded plainly in the planning artifacts rather than assumed away.
