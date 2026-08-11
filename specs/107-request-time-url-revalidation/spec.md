# Feature Specification: Re-validate provider URLs at the moment of the outbound request

**Feature Branch**: `107-request-time-url-revalidation`
**Created**: 2026-08-11
**Status**: Draft
**Input**: GitHub issue #333 (Epic #331) — "Validate at the moment of the request, not only at save time"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A stored provider URL is re-checked every time it is actually used to fetch data (Priority: P1)

An organization has a Datadog connection whose `apiBase` override passed the address-policy check when it was saved (epic #331's boundary-validation story, #332). Time passes. When the investigator agent (or any other caller) later queries that connection for metrics or logs, the value is checked against the same address policy again, at the moment the outbound HTTP request is actually made — not only trusted because it passed a check months or minutes earlier.

**Why this priority**: This is the property that makes the save-time boundary check (#332) actually mean something. A hostname's DNS answer is not fixed at save time — it can change afterward, entirely outside Landfall's control. Without a request-time re-check, an administrator's correctly-validated value today is not a guarantee about where the request goes tomorrow; the save-time check alone is decorative against that particular risk.

**Independent Test**: Save a Datadog connection whose `apiBase` hostname resolves to a public address at save time. Change what that hostname resolves to (a forbidden, internal address) without changing the stored value. Trigger a read against that connection. Confirm the read is refused before any request reaches the forbidden address, and confirm the org's dashboard/investigation flow reports the source as unavailable rather than surfacing a raw connection error.

**Acceptance Scenarios**:

1. **Given** a Datadog connection whose stored `apiBase` currently resolves to a public address, **When** a read (metrics query or log search) is executed against it, **Then** the request proceeds normally, exactly as it does today.
2. **Given** a Datadog connection whose stored `apiBase` hostname now resolves to a forbidden address (loopback, private, link-local, or similar) — regardless of what it resolved to when it was saved — **When** a read is executed against it, **Then** no connection is made to that address, and the read fails as "this source is unavailable" through the same path any other integration failure uses.
3. **Given** the same forbidden-resolution scenario, **When** the refusal is examined, **Then** it is a handled, recognizable failure outcome — never an unhandled exception or a raw low-level network error surfaced to whatever consumed the read (an investigating agent, a widget, a person).

---

### User Story 2 - The mock/test integration adapter's health-check probe is covered by the same guarantee (Priority: P1)

The mock integration adapter (used by test/template integrations and story #332's own schema-driven-guard proof) makes its own direct outbound request during `verify()`. Because it is a live, callable `fetch`, it carries exactly the same "validated once, dialled later" risk as the Datadog path if it is not re-checked at request time too.

**Why this priority**: The epic's own framing is that guarding the save path while leaving *any* live `fetch`-shaped path unguarded reopens the risk the boundary story (#332) closed for `configure`/`health-check`. This story is explicitly named as the second, complementary half of that closure (per #332's own spec, which defers this exact re-validation to this story).

**Independent Test**: Point the mock adapter's health-check URL at a hostname that currently resolves to a forbidden address and confirm `verify()` refuses without an outbound request being made, using the same refusal path as User Story 1.

**Acceptance Scenarios**:

1. **Given** the mock adapter's configured health-check URL resolves to a forbidden address, **When** `verify()` runs, **Then** it returns a failed health result without making the request, and does not throw an unhandled exception.

---

### User Story 3 - A validated connection keeps working exactly as it does today (Priority: P2)

Every existing, legitimately-configured provider connection — real Datadog, LocalStack/mock hosts in dev and CI — continues to read data successfully after this change, with no re-entry of configuration and no behavior change for the ordinary, already-working case.

**Why this priority**: This is the regression guarantee that makes the other two stories safe to ship. It is lower priority only because it has no new behavior of its own to demonstrate — its job is to prove nothing broke.

**Independent Test**: Run the existing Datadog and mock-adapter integration/read flows in dev/CI (pointed at LocalStack and mock hosts, which resolve to non-public addresses under the existing development exemption) and confirm they pass unmodified.

**Acceptance Scenarios**:

1. **Given** dev/CI's existing LocalStack/mock-provider setup, **When** the existing Datadog and mock-adapter test suites run, **Then** they pass without modification to their expected outcomes.
2. **Given** a request to a validated, permitted address that returns an HTTP redirect, **When** the redirect is followed (if followed at all), **Then** the redirect target is itself checked against the same address policy before being connected to — a redirect cannot be used to reach a forbidden address a direct request could not.

---

### Edge Cases

- A URL whose hostname resolves differently between the moment it was saved and the moment of a later read is refused based on what it resolves to *now*, at read time — never based on what it resolved to when saved.
- A redirect response from an otherwise-permitted address that points at a forbidden address is not followed to that forbidden address (matches feature 043's existing "a partial pass is a refusal" posture applied per-hop).
- A DNS lookup failure at read time (the name no longer resolves at all) is treated as an unavailable source, not a hang or an unhandled error.
- A source that is refused at read time is reported to whatever consumed the read using the SAME "unavailable" vocabulary as a connection timeout or an authentication failure — this feature does not introduce a new class of user-facing error message distinguishable from an ordinary outage from the caller's perspective (the specifics needed to fix it belong in logs/audit trail, not the caller-facing outcome).
- A read against a provider whose config was already refused at save time by #332 cannot occur in practice (nothing forbidden is ever persisted) — this story's guarantee is specifically about a value that WAS acceptable at save time and is no longer acceptable now.
- The AWS/CloudWatch read path is explicitly out of scope for this story (a separate, non-`fetch` request mechanism handled by its own story, #334) — this story's scope is every `fetch`-based provider read path, today Datadog and the mock adapter.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST re-validate a provider URL against the address policy at the moment an outbound request is made to it, independent of and in addition to whatever check ran when the value was saved.
- **FR-002**: The system MUST apply this request-time check to every `fetch`-based provider read path — at minimum the Datadog read path and the mock/test integration adapter's health-check probe — not only to the two boundary endpoints already covered by story #332.
- **FR-003**: The system MUST refuse a request whose target currently resolves to a forbidden address (per the existing address policy: loopback, private/internal-network ranges, link-local, carrier-grade NAT, multicast, other reserved ranges, or an address that cannot be classified), even when that same value passed validation at an earlier save time.
- **FR-004**: The system MUST make no outbound connection to a forbidden address under any circumstance covered by this feature — refusal happens before the connection is attempted, not after.
- **FR-005**: The system MUST connect to the exact address it validated for a given request — the address used for the connection MUST be the one the policy check approved, with the original hostname preserved for `Host`/TLS server-name purposes, so validating one address and connecting to a different one (a re-resolution gap) cannot occur.
- **FR-006**: The system MUST re-validate a redirect's target against the same address policy before following it, or MUST NOT follow the redirect at all.
- **FR-007**: The system MUST present a request-time refusal to whatever consumed the read as an ordinary "this source is unavailable" outcome — using the existing failure vocabulary integration/read failures already use — and MUST NOT allow a raw transport-level exception or a policy-refusal-specific error type to propagate to an agent or end user.
- **FR-008**: The system MUST preserve the existing test-injection seam (`VerifyContext.fetchImpl` and any equivalent injection point used by the Datadog read path) so existing adapter tests that supply a fake/mock request implementation continue to work unmodified.
- **FR-009**: The system MUST NOT change behavior for a URL that currently resolves to a permitted address — an existing, correctly-configured connection continues to read data exactly as before this feature ships.
- **FR-010**: The system MUST NOT extend this request-time re-validation to the AWS/CloudWatch read path, which uses a different (non-`fetch`) request mechanism and is covered by its own separate story (#334).

### Key Entities

- **Provider read request**: an outbound HTTP call made while querying a connected provider for telemetry data (as opposed to the one-time `configure`/`health-check` calls story #332 already covers).
- **Request-time refusal**: the outcome of a provider read request whose target fails the address policy at the moment of the request — surfaced through the same "source unavailable" outcome as any other read failure, never as a distinct error shape visible outside the system's own logs/audit trail.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of `fetch`-based provider read requests (Datadog reads, the mock adapter's health-check probe) are checked against the current address policy immediately before the request is made, with zero exceptions.
- **SC-002**: A provider URL whose resolution changes to a forbidden address after being saved is refused on the very next read attempt that follows the change — verified by a test that varies what a hostname resolves to between a save-time check and a later read.
- **SC-003**: Zero outbound connections are made to a forbidden address in any test scenario exercising this feature, across loopback, private-network, and link-local cases.
- **SC-004**: Every existing Datadog and mock-adapter test (unit and integration) that passed before this feature continues to pass afterward, unmodified.
- **SC-005**: An investigator (human or agent) experiencing a request-time refusal sees the same "source unavailable" signal they would see for any other transient integration failure — never a stack trace, never a policy-internal error name.

## Assumptions

- Story #332 (`specs/106-url-ssrf-boundary/`, not yet merged to `dev` as of this writing) is a hard prerequisite: it is what extracts the address-classification/safe-fetch mechanism this story reuses into a shared, non-tenant-identity-specific location. This story does not re-derive or duplicate that mechanism — it consumes whatever #332 ships (the existing `resolveAndValidate`/`safeFetch` behavior, wherever it ends up living), consistent with #332's own "exactly one implementation" requirement.
- The existing pattern already proven at `apps/core-api/src/tenant-idp/oidc-client.factory.ts` — wrapping the guarded network primitive to match the shape a third-party client library expects for its own custom-fetch injection point — is the model this story follows for the Datadog SDK client, rather than inventing a new integration mechanism.
- "Redirects are re-validated per hop, or not followed" (an explicit either/or in the originating issue) is resolved during planning based on what the underlying guarded-fetch mechanism from #332 already supports; either choice satisfies this spec's requirements as written.
- The mock adapter's health-check probe (User Story 2) is in scope because it is a live, unguarded `fetch` call today, even though it is only exercised in test/template integrations, not real customer telemetry reads — leaving it out would mean this feature's own success criterion (SC-001, "every `fetch`-based provider read path") is untrue by construction.
- No new user-facing configuration or setting is introduced by this story; the request-time check is not something an administrator opts into or out of — it is unconditional, matching the unconditional nature of the save-time check story #332 already ships.
- Development/CI environments continue to rely on the same explicit, configuration-driven, production-clamped exemption story #332 already introduces for non-`https`/private-range LocalStack and mock-provider hosts; this story does not introduce a second exemption mechanism.
