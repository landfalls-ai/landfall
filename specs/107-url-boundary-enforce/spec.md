# Feature Specification: Enforce `type: 'url'` Config Fields at the Boundary

**Feature Branch**: `107-url-boundary-enforce`
**Created**: 2026-08-11
**Status**: Draft
**Input**: User description: "Enforce `type: 'url'` config fields as a real address-policy boundary, not a form-rendering hint. Every provider integration field declared `type: 'url'` in an adapter's configSchema (currently `endpoint` on aws-adapter.ts, `apiBase` on datadog-adapter.ts, `baseUrl` on mock-adapter.ts) must be validated against the same address-classification policy feature 043 already built ... This validation must run on BOTH admin-facing write paths ... `POST :id/configure` and `POST :id/health-check` ... The set of guarded fields must be discovered from each registered adapter's own `configSchema` ... GitHub issue reference: https://github.com/landfalls-ai/landfall/issues/332, part of epic https://github.com/landfalls-ai/landfall/issues/331."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A malicious or mistaken admin-supplied URL is refused before anything happens (Priority: P1)

An organization administrator, configuring or testing a telemetry/cloud provider connection (AWS, Datadog, or the internal mock provider), submits a URL that names an address Landfall's own infrastructure must never be directed at — the cloud instance metadata service, a private network address, a loopback address, or any other address in reserved/internal space, either as a literal IP or as a hostname that resolves there. Today, nothing rejects this: the value is stored (on `configure`) or dialled immediately (on `health-check`), so an organization administrator — a customer, not a Landfall operator — can cause `core-api` to make outbound requests into Landfall's own private network from wherever the admin points a URL field, including a field that also carries the organization's own secret as a bearer token.

**Why this priority**: This is the whole point of the story. Without it, an organization administrator can use Landfall's own server as a proxy into infrastructure they were never meant to reach, and one such request has already been shown (in the design constraints this spec is written against) to potentially carry that organization's own credential along for the ride. Every other scenario in this feature exists to make this refusal complete and structurally durable rather than a single hardcoded check.

**Independent Test**: Submit a `configure` request for any provider that declares a `url`-typed config field, with that field set to `http://169.254.169.254/` or `http://127.0.0.1/` or a hostname that resolves to `10.0.0.5`. Confirm the request is refused, nothing is persisted, and no outbound network request was made. Repeat against `health-check` with the same result.

**Acceptance Scenarios**:

1. **Given** an administrator is configuring the AWS provider, **When** they submit a `configure` request with the endpoint field set to a literal address in loopback, private, link-local, carrier-grade-NAT, multicast, or other reserved space, **Then** the request is refused with a stable, reason-bearing error naming the offending field, and no connection is stored.
2. **Given** an administrator is configuring the Datadog provider, **When** they submit a `configure` request with the API-base field set to a hostname that *resolves* to a forbidden address (rather than a forbidden literal), **Then** the request is refused identically to the literal case.
3. **Given** an administrator is using "Test connection" (health-check) against unsaved, in-progress config, **When** the URL field they entered names a forbidden address, **Then** the health-check is refused before any outbound request is attempted — the same way `configure` is refused, since this path was never meant to require saving first.
4. **Given** an administrator submits a `configure` or `health-check` request with a URL field that is not `https://`, **When** the request is evaluated in a production deployment, **Then** it is refused for scheme reasons, distinctly from an address refusal.
5. **Given** an administrator submits a URL that passes address validation but the underlying provider then reports a real authentication or connectivity failure, **When** the response reaches the administrator, **Then** it is visibly distinguishable from a refused-URL response — one says their input was disallowed, the other says the provider itself rejected them.

---

### User Story 2 - A future provider integration inherits the guard automatically (Priority: P2)

A developer adds a new provider adapter to the integrations registry with a config field declared `type: 'url'`, following the same pattern the three existing providers already use. They do not need to know this feature exists, remember to wire in a check, or consult a checklist — the new field is guarded the moment it is registered, because the set of fields requiring address validation is derived from the adapters' own declared schemas rather than maintained as a separate, hand-updated list.

**Why this priority**: This is what keeps the fix from decaying the first time someone adds provider #4. A hand-maintained list of "URL fields to check" is exactly the kind of control that silently stops applying to new code, which is the same failure class this whole story exists to close for the three fields that exist today.

**Independent Test**: Add a test-only adapter to the registry with a `type: 'url'` config field and confirm — without touching any validation code — that a forbidden address submitted through that field is refused the same way the three shipped providers' fields are.

**Acceptance Scenarios**:

1. **Given** a new adapter registers a config field declared `type: 'url'`, **When** a `configure` or `health-check` request is submitted against it with a forbidden address, **Then** it is refused with no additional code changes beyond registering the adapter.
2. **Given** the full set of currently-registered adapters, **When** a structural check runs, **Then** it confirms every `type: 'url'` field across every adapter's `configSchema` is reachable only through the guarded path — not that a hand-maintained list happens to currently match the schemas.

---

### User Story 3 - Local development and CI keep working against LocalStack and mock hosts (Priority: P1)

An engineer running the platform locally, or a CI job running the integration test suite, configures the AWS adapter's endpoint override to point at a LocalStack container, or the Datadog adapter at a mock server — both of which live on loopback or another address this feature's policy would otherwise refuse. This must keep working exactly as it does today, without becoming a loophole that also works in a live deployment.

**Why this priority**: If this story does not hold, this feature breaks every existing local and CI workflow the moment it ships, which would either block adoption entirely or (worse) get "fixed" by weakening the production control. It is P1 because a broken dev/CI flow makes the whole feature undeliverable, not because it's more important than the security property itself.

**Independent Test**: Run the existing integration test suites that configure AWS against LocalStack and Datadog against a mock host, unmodified, and confirm they still pass after this feature ships. Separately, confirm that a build running in a production configuration cannot enable the same exemption no matter what request it receives.

**Acceptance Scenarios**:

1. **Given** a local or CI environment with the development exemption enabled, **When** an adapter is configured to point at a loopback or private address such as a LocalStack container, **Then** the configuration succeeds exactly as it does before this feature ships.
2. **Given** a production deployment, **When** any request attempts to invoke the development exemption (regardless of what the request itself claims), **Then** the exemption has no effect — the request is evaluated under the full, unexempted policy.

---

### Edge Cases

- A URL field is submitted empty or omitted entirely (all three fields are optional today) — must continue to be accepted exactly as before; this feature only constrains a value that is actually present.
- A hostname resolves to a *mix* of permitted and forbidden addresses across multiple DNS answers — refused outright (never filtered down to "just the permitted ones"), consistent with feature 043's existing policy.
- The same URL value is resubmitted unchanged on a later `configure` call (e.g., an administrator re-saving other fields) — re-validated every time; a previously-accepted value is not grandfathered.
- An administrator submits a syntactically invalid URL (unparseable) in a `type: 'url'` field — refused with a distinct, field-naming reason, not confused with an address refusal or a provider error.
- The mock/internal provider's `baseUrl` field, which the design constraints note also carries the organization's own API key as a bearer token — refused under the exact same policy as the other two providers' fields, with no special-casing that would leave it less guarded.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST validate every config field an adapter declares as `type: 'url'` against the existing address-classification policy (loopback, RFC 1918 private space, link-local, carrier-grade NAT, multicast, and other reserved address space — whether given as a literal address or as a hostname that resolves there) before accepting a `configure` request.
- **FR-002**: The system MUST apply the identical validation to a `health-check` request, including when it is run against unsaved, wizard-supplied config that will never be persisted.
- **FR-003**: The system MUST derive the set of fields requiring this validation from each registered adapter's own declared config schema (every field where the declared type is `url`), never from a separately maintained list of field names.
- **FR-004**: The system MUST reuse the single existing address-classification implementation already used elsewhere in the product; this feature MUST NOT introduce a second, independent implementation of the same policy.
- **FR-005**: The system MUST refuse a `configure` or `health-check` request carrying a forbidden URL before persisting anything and before making any outbound network request tied to that value.
- **FR-006**: A refusal MUST be a stable, reason-bearing response that names the offending field, distinguishable in shape from a downstream provider/credential failure for the same request.
- **FR-007**: The system MUST refuse a non-`https` URL on a production deployment (scheme pinning), while preserving a development/CI exemption that permits `http://` for local and CI use.
- **FR-008**: The development/CI exemption in FR-007 MUST be explicit and configuration-driven, and MUST have no effect when the system is running in a production configuration, regardless of what any individual request claims.
- **FR-009**: The system MUST NOT change the behavior of URL fields that are left empty or omitted — validation applies only to a value that is actually present.
- **FR-010**: The system MUST NOT alter the detail or informativeness of existing provider/credential error messages returned to an administrator whose URL was itself accepted.
- **FR-011**: The system MUST continue to support existing local-development and CI workflows that configure the AWS adapter against a LocalStack endpoint and the Datadog adapter against a mock host, without any change to how those workflows are invoked.

### Key Entities

- **Provider config schema field**: A single field an integration adapter declares (e.g., `endpoint`, `apiBase`, `baseUrl`), carrying a declared type (`text` / `secret` / `url` / `select`), a key, and whether it is required. This feature's guard applies to every field whose declared type is `url`, discovered from the schema rather than named individually.
- **Address verdict**: The outcome of classifying a literal address or a hostname's resolved address against the existing forbidden-range policy — either permitted, or refused with a specific, auditable reason (loopback, private, link-local, etc.).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of `configure` and `health-check` requests carrying a `type: 'url'` field that names a forbidden address (by literal or by resolving hostname) are refused, with nothing persisted and no outbound request made — verified across every currently-registered provider adapter, not a sample.
- **SC-002**: A test that enumerates every registered adapter's own declared config schema (not a hardcoded list) confirms every `type: 'url'` field is covered by this validation — so a newly added provider field inherits the guard with zero additional wiring, verified by adding a test-only adapter and observing it is covered without code changes.
- **SC-003**: Every existing local-development and CI flow that configures AWS against LocalStack or Datadog against a mock host continues to pass, unmodified, after this feature ships.
- **SC-004**: A refused-URL response and a genuine downstream provider/credential failure response, for otherwise-identical requests, are distinguishable by an administrator reading them — measured by a test asserting the two response shapes differ.
- **SC-005**: Exactly one implementation of the address-classification policy exists in the codebase after this feature ships, verified structurally (not by manual inspection).
- **SC-006**: A non-`https` URL is refused when the system is running in a production configuration in 100% of cases, with the development exemption verified to have no effect under that same configuration regardless of request content.

## Assumptions

- "Production configuration" means the same environment signal the codebase already uses to distinguish a live deployment from local development/CI for an equivalent, already-shipped exemption (feature 043's `allowInsecureHttp` clamp) — this feature reuses that existing signal rather than inventing a new one.
- The three currently-registered `type: 'url'` fields (AWS `endpoint`, Datadog `apiBase`, the internal mock provider's `baseUrl`) are all optional fields today; this feature does not change their required-ness, only what happens when a value is present.
- "Refused" for a `health-check` call means the same observable failure shape a genuine provider connectivity failure already produces today (a structured, non-crashing error), distinguished only by its reason — not a new failure mode the caller has never seen.
- This story covers the `configure` and `health-check` write paths only. Re-validating a *stored* URL at the moment a later read actually happens (closing the gap between when a value was validated and when it is used) is explicitly a separate, already-identified follow-on story, as is the AWS-adapter's SDK-level (non-`fetch`) request path and the future of the mock/internal adapter in the production registry.
- No new externally-facing behavior is introduced for a legitimate administrator whose provider URLs already point at real, permitted infrastructure — this feature only changes what happens for a value that names disallowed address space.
