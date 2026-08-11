# Feature Specification: Enforce the SSRF address policy on admin-supplied provider URLs

**Feature Branch**: `107-url-boundary-validation`
**Created**: 2026-08-11
**Status**: Draft
**Input**: User description: "`type: 'url'` becomes enforced at the boundary, not a form-rendering hint — every admin-supplied provider URL validated against the same address policy feature 043 enforces, before it is stored or dialled. GitHub issue landfalls-ai/landfall#332, epic #331."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A malicious or mistaken internal URL is refused before anything is stored (Priority: P1)

An organization administrator opens the integrations wizard to configure a provider (AWS, Datadog, or the mock/template provider) and enters a URL for a `type: 'url'` config field. Whether that URL is a deliberate attempt to reach Landfall's own internal network (SSRF) or an honest typo that happens to resolve to a private address, the system must refuse it before the value is persisted and before any outbound request is attempted.

**Why this priority**: This is the entire point of the epic — a customer administrator is trusted with their own organization's data but not with Landfall's internal network. Every day this gap exists, three shipped providers accept an unvalidated URL that reaches a real network client, one of them carrying the organization's own secret as a bearer token.

**Independent Test**: Can be fully tested by submitting `POST /o/:slug/integrations/aws/configure` (or `datadog`, or `mock`) with a `type: 'url'` field set to a loopback, RFC 1918, link-local, CGNAT, multicast, or reserved-space address (by literal IP or by a hostname proven to resolve there), and confirming a stable 400 is returned, nothing is written to the config store, and no outbound connection was attempted — independent of every other story in this epic.

**Acceptance Scenarios**:

1. **Given** an org admin submitting `configure` for a provider with a `type: 'url'` field, **When** the field's value is a loopback address literal (e.g. `http://127.0.0.1:9999`), **Then** the request is refused with a stable 400 naming the offending field, nothing is persisted, and no outbound request is made.
2. **Given** the same scenario, **When** the field's value is a hostname that DNS resolves to an RFC 1918 or link-local address, **Then** the request is refused identically — the check is not fooled by indirection through a hostname.
3. **Given** an org admin using the pre-save "Test connection" flow (`POST /o/:slug/integrations/:id/health-check`) with unpersisted config, **When** the config contains a disallowed `type: 'url'` value, **Then** the same refusal applies — the health-check path is not a bypass.
4. **Given** a valid, publicly-routable HTTPS URL for a `type: 'url'` field, **When** `configure` or `health-check` is submitted, **Then** the request proceeds exactly as it does today (no behavior change for legitimate provider URLs).
5. **Given** an org admin submitting a `configure` with a correct, well-formed URL naming a real provider host, **When** the provider itself rejects the credential, **Then** the response is visibly distinguishable from a URL-policy refusal (different reason, different shape) — an administrator must be able to tell "your URL is not allowed" from "your credential is wrong."

---

### User Story 2 - Local development and CI keep working against LocalStack and mock hosts (Priority: P1)

An engineer running the app locally, or a CI job running integration tests, configures the AWS or Datadog adapter to point at LocalStack or a mock HTTP server on `localhost`/`127.0.0.1`. This is a loopback address and would be refused under User Story 1's policy — but only in a production build. The development exemption must be explicit and configuration-driven, not a code path that happens to also work in production.

**Why this priority**: Equal in priority to Story 1 because if this breaks, every existing dev/CI flow against LocalStack and mock Datadog stops working the moment Story 1 ships, which blocks all other in-flight work in the repository.

**Independent Test**: Run the existing dev/CI suites unmodified against LocalStack and the mock Datadog server after the boundary validation lands, and confirm they pass with no changes to fixtures or environment setup beyond what already exists.

**Acceptance Scenarios**:

1. **Given** the application running with the development exemption enabled (non-production build/config), **When** an admin configures AWS or Datadog with a loopback `endpoint`/`apiBase` pointed at LocalStack, **Then** the configuration succeeds exactly as it does today.
2. **Given** a production build/deployment configuration, **When** the same loopback URL is submitted, **Then** it is refused — the exemption is not reachable in a production build regardless of environment variables set at runtime.
3. **Given** the existing dev/CI integration test suites that exercise AWS and Datadog adapters against LocalStack/mock hosts, **When** they run after this feature lands, **Then** they pass unmodified.

---

### User Story 3 - The guard covers every current and future `type: 'url'` field, not a maintained list (Priority: P2)

A future engineer adds a fourth provider adapter with its own `type: 'url'` config field. Without this story's design, that field would silently ship unguarded, exactly as the three existing providers did. The guard must derive its coverage from the adapters' own declared `configSchema`, so a new field is covered automatically.

**Why this priority**: Lower priority than shipping the guard itself (Stories 1-2), but it's what keeps the fix from silently rotting the moment someone adds a fifth provider — the epic's own success criteria require this to be provable, not assumed.

**Independent Test**: A structural test enumerates every registered adapter's `configSchema`, collects every field declared `type: 'url'`, and asserts each one is actually routed through the address-policy check — independent of the runtime refusal behavior tested in Stories 1-2. Adding a new adapter with an unguarded `type: 'url'` field must fail this test.

**Acceptance Scenarios**:

1. **Given** the set of currently registered adapters (AWS, Datadog, mock), **When** the structural test runs, **Then** it discovers all three `type: 'url'` fields (`endpoint`, `apiBase`, `baseUrl`) from their schemas without a hardcoded list and confirms each is guarded.
2. **Given** a hypothetical adapter registered with a `type: 'url'` field that is not routed through the guard, **When** the structural test runs, **Then** it fails, naming the unguarded field.

---

### Edge Cases

- What happens when a `type: 'url'` field is submitted as an empty string or omitted, on a provider where it is optional? → Existing required-ness validation (`validateConfig`) is unchanged; the address-policy check only evaluates a field that has a non-empty value.
- What happens when a hostname resolves to *multiple* addresses, some public and some private? → Every resolved address must pass the policy; a partial pass is a refusal (this mirrors `resolveAndValidate`'s existing all-must-pass behavior).
- What happens when the URL uses a non-`https` scheme (e.g. `http://`) outside the development exemption? → Refused on the production path, per Story 1's acceptance criteria.
- What happens when validation itself fails transiently (e.g. DNS resolution times out)? → Treated as a refusal (fail closed), surfaced as a distinguishable error from both a URL-policy violation and a provider credential failure.
- What happens on `health-check` when the connection is refused — is the response shape different from `configure`'s refusal? → Both paths use the same underlying refusal, so the response shape for a URL-policy violation is consistent across both endpoints.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST validate every `type: 'url'` config field's value against the same address-classification policy already enforced for tenant-IdP OIDC endpoints (loopback, RFC 1918 private space, link-local, CGNAT, multicast, and other reserved ranges are disallowed), both by literal address and by DNS resolution of a hostname.
- **FR-002**: The system MUST perform this validation on both `POST /o/:slug/integrations/:id/configure` and `POST /o/:slug/integrations/:id/health-check`, including when `health-check` is exercising config that has not yet been persisted.
- **FR-003**: A `configure` or `health-check` request carrying a disallowed `type: 'url'` value MUST be refused with a stable 400 response that names the offending field, MUST NOT persist any part of the submitted config, and MUST NOT make any outbound network request with the disallowed value.
- **FR-004**: The system MUST refuse a non-`https` URL on a `type: 'url'` field in a production build. A development-only exemption permitting `http://` and loopback/private addresses MUST exist, MUST be explicit and configuration-driven (not inferred from the URL itself), and MUST be structurally unreachable in a production build.
- **FR-005**: The set of guarded `type: 'url'` fields MUST be discovered from each registered adapter's own `configSchema` rather than maintained as a separate hardcoded list, so a newly added adapter field is covered without a corresponding change to the guard.
- **FR-006**: Exactly one implementation of the address-classification policy MUST exist in the codebase; the existing `classifyAddress`/`classifyHostname`/`resolveAndValidate` implementation MUST be reused rather than reimplemented.
- **FR-007**: A refusal caused by the URL-policy check MUST be distinguishable in its response shape/content from a refusal caused by the provider itself rejecting the credential or connection — an administrator must be able to tell which one occurred.
- **FR-008**: This feature MUST NOT change behavior for a config field whose value passes the address policy (a legitimate, publicly-routable HTTPS provider URL continues to work exactly as before).
- **FR-009**: Existing development and CI flows that configure AWS/Datadog against LocalStack or a mock HTTP server on a loopback address MUST continue to pass without modification to test fixtures or environment setup.
- **FR-010**: The purely structural/required-ness validation performed by the existing `validateConfig` function MUST remain a pure, synchronous, I/O-free function; the new address-resolution check (which is inherently asynchronous, since it performs DNS resolution) MUST be performed at the service/controller boundary, not inside that pure function.

### Key Entities

- **Integration config field**: A single named value within a provider's stored or unpersisted configuration (e.g. `endpoint`, `apiBase`, `baseUrl`), declared by the adapter's `configSchema` with a `type` of `'url'` among other possible types.
- **Address policy refusal**: The outcome of a `type: 'url'` field failing address classification — carries the offending field name and is distinguishable from both a required-field validation failure and a provider-side credential/connection failure.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of currently registered `type: 'url'` config fields (verified: `endpoint` on AWS, `apiBase` on Datadog, `baseUrl` on mock) are rejected when set to a loopback, RFC 1918, link-local, CGNAT, multicast, or reserved-space address, on both the `configure` and `health-check` paths.
- **SC-002**: A structural test proves guard coverage is derived from the adapters' own schemas (not a maintained list) — adding a new `type: 'url'` field to any adapter without wiring it through the guard causes that test to fail.
- **SC-003**: 100% of existing dev/CI integration and unit tests that exercise AWS or Datadog against LocalStack/mock hosts pass unmodified after this feature ships.
- **SC-004**: A person reading a refused `configure`/`health-check` response can distinguish a URL-policy refusal from a provider credential/connection failure without needing to inspect server logs.
- **SC-005**: `grep`-style inspection of the codebase after this feature ships finds exactly one implementation of the address-classification policy.
- **SC-006**: Zero new outbound network requests are observed (in a test double / mock recorder) when a `configure` or `health-check` submission is refused for an unauthorized address.

## Assumptions

- "Feature 043's address policy" refers to the existing `classifyAddress`/`classifyHostname` (`libs/tenant-idp/src/ip-policy.ts`) and `resolveAndValidate` (`libs/tenant-idp/src/safe-fetch.ts`) implementation; this feature reuses it rather than defining new classification rules.
- The three currently registered `type: 'url'` fields in scope are `endpoint` (AWS), `apiBase` (Datadog), and `baseUrl` (mock/template adapter). Any other provider adapter with a `type: 'url'` field existing at implementation time is in scope by the same schema-driven mechanism (FR-005), with no enumeration required.
- Where the shared address-policy code should live (extracting `safe-fetch`/`ip-policy` into a new shared lib vs. importing `@landfall/tenant-idp` directly from `libs/integrations`) is an implementation decision for the planning phase, not a product decision — either satisfies FR-006 (exactly one implementation) equally.
- "Production build" means the same build/runtime distinction the codebase already uses elsewhere (e.g. `NODE_ENV=production` or an equivalent existing flag) — this feature does not introduce a new environment-detection mechanism.
- This story is scoped to the fetch-based provider paths that accept a `type: 'url'` config value (AWS's `endpoint` override, Datadog's `apiBase`, mock's `baseUrl`) reached via `configure`/`health-check`. Re-validating a stored value at the moment of a later live read (closing the DNS-rebinding race) and pinning the AWS SDK's own request-handler seam are explicitly out of scope — they are covered by sibling stories #333 and (AWS-specific) a separate story under epic #331.
- Rate limiting of the `configure`/`health-check` endpoints as a defense against using them as a network probe/readback oracle is not a requirement of this story (the epic notes there is no route-level throttle today); this feature's refusal-before-request behavior removes the probe's usefulness for disallowed addresses regardless.
