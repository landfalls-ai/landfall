# Feature Specification: Enforce the URL-field address policy at the integrations boundary

**Feature Branch**: `106-url-ssrf-boundary`
**Created**: 2026-08-11
**Status**: Draft
**Input**: GitHub issue #332 (Epic #331) — "`type: 'url'` becomes enforced at the boundary, not a form-rendering hint"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An administrator's provider URL is checked before it is saved (Priority: P1)

An organization administrator configures a telemetry or cloud provider (AWS, Datadog, or any future provider whose config schema declares a `url`-typed field) through the integrations wizard. When they submit a URL that names an address Landfall's own infrastructure should never be directed at — a loopback address, a private/internal network address, or an address the platform cannot classify — the save is refused before anything is written and before any outbound network call is made.

**Why this priority**: This is the majority of the risk reduction named in the parent epic. `POST :id/configure` is the surface an administrator uses in the ordinary course of connecting a provider, and it is also the surface that persists a value future incidents will read from — the value that reaches production, unmonitored, weeks or months later.

**Independent Test**: Submit a `configure` request for a provider whose schema has a `url` field, with the field set to a loopback/private/link-local address or a hostname that resolves there. Confirm the request is refused, the response distinguishes this refusal from a provider credential failure, and no row is written to the integration's configuration store.

**Acceptance Scenarios**:

1. **Given** an admin is configuring the AWS integration, **When** they submit `endpoint: "http://169.254.169.254/"`, **Then** the request is refused with a stable 400 response naming the `endpoint` field as the reason, and no configuration is persisted.
2. **Given** an admin is configuring the Datadog integration, **When** they submit `apiBase: "https://10.0.5.9"`, **Then** the request is refused the same way, and the org's existing Datadog configuration (if any) is left untouched.
3. **Given** an admin submits a `url`-typed field whose hostname is a public, non-internal address (e.g. a real regional provider domain, or in dev/CI the sandboxed LocalStack/mock-provider host explicitly permitted by the development exemption), **When** they submit `configure`, **Then** the request proceeds to the provider's own credential verification exactly as it does today.
4. **Given** a provider's credentials are valid but the provider itself rejects them (e.g. AWS returns "the security token is invalid"), **When** the admin submits `configure`, **Then** the response is visibly different in shape/content from an address-policy refusal, so the administrator can tell "my URL was rejected" from "my credential was rejected".

---

### User Story 2 - The same check applies to the pre-save "Test connection" probe (Priority: P1)

An administrator uses the wizard's "Test connection" action (`POST :id/health-check`) to try a URL before deciding whether to save it. Because this path runs against config that is never persisted, it is also the path most naturally used to repeatedly probe: submit a URL, read back what happened, adjust, repeat. It must be refused under exactly the same policy as `configure`, or the address-policy control on `configure` is decorative — an administrator (or anyone who can drive the admin-gated wizard) can still use `health-check` as an open-ended probe against Landfall's own network.

**Why this priority**: Named explicitly in the epic evidence as the "no-op for an unconfigured provider" path that runs live against unpersisted config. Leaving it unguarded while guarding `configure` closes only half the door.

**Independent Test**: Submit a `health-check` request (no prior saved connection) for a provider whose schema has a `url` field, with the field naming a forbidden address. Confirm the request is refused before any outbound call, with the same refusal shape `configure` produces.

**Acceptance Scenarios**:

1. **Given** no AWS connection is yet saved for an organization, **When** an admin submits `health-check` with `endpoint: "http://127.0.0.1:9200"`, **Then** the request is refused before any request is made to that address, with the same reason-bearing refusal shape as the `configure` case.
2. **Given** an AWS connection IS already saved, **When** an admin submits `health-check` with no `config` body (the "test what's stored" path), **Then** the stored URL is still subject to the same policy — a previously-saved value cannot bypass the check simply by being re-tested rather than re-submitted.

---

### User Story 3 - A future provider cannot ship with an unguarded URL field (Priority: P2)

A new integration adapter is added to the registry with a config field marked `type: 'url'`. Without any change to the validation code, that field is automatically subject to the same address policy — because the set of guarded fields is derived from what the registered adapters declare, not from a list maintained by hand.

**Why this priority**: This is what keeps the fix durable rather than a one-time patch on today's three providers. It is lower priority than US1/US2 because it protects against a *future* regression rather than closing a *live* gap, but it is what the epic's own success criteria require ("asserted by a test that derives the set of `type: 'url'` fields from the adapters' own schemas rather than restating a list").

**Independent Test**: Register a test adapter whose schema declares a new `url`-typed field pointed at a forbidden address, and confirm a `configure`/`health-check` call against it is refused without touching the validation code — proving the guard is schema-driven, not enumerated.

**Acceptance Scenarios**:

1. **Given** a test-only adapter registered with a `url` field the production adapters don't have, **When** a request supplies a forbidden address for that field, **Then** it is refused by the same mechanism, with no code change beyond registering the adapter.

---

### Edge Cases

- A `url` field left blank (all three current providers treat their URL field as optional, meaning "use the real, public provider endpoint") is not evaluated against the address policy at all — an absent field cannot name a forbidden address, and refusing an empty optional field would break every organization that has never set an override.
- A hostname that partially resolves to permitted addresses and partially to forbidden ones (e.g. a DNS name serving different answers across resolvers, or a round-robin record mixing a public and an internal address) is refused outright, matching feature 043's existing "a partial pass is a refusal" rule — never filtered down to the allowed subset.
- A non-`url`-typed field (e.g. a `text` region code or a `select` value) is not subject to this policy — the address check exists precisely because the value is dialled as a network destination, and this scope boundary is asserted rather than assumed.
- In local development and CI, AWS and Datadog are deliberately pointed at LocalStack/mock hosts that themselves resolve to loopback or private addresses — this must keep working, gated by the same explicit, configuration-driven exemption pattern feature 043 already uses (a request-time opt-in that is compiled out / clamped closed in a production build, never a value a customer's request can set).
- A URL whose scheme is not `https` (and not the explicitly-exempted `http` used only under the development exemption) is refused for the same reason a forbidden address is — an unencrypted production connection is not a value judgement left to an administrator's URL, it is a floor.
- A malformed/unparseable URL string in a `url` field is refused, not passed through — "cannot classify" and "is safe" must never produce the same outcome, mirroring `ip-policy.ts`'s existing documented stance.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST validate every `url`-typed config field an administrator submits to a provider's `configure` endpoint against the address policy already used for tenant-IdP provider URLs (loopback, RFC 1918 private space, link-local, carrier-grade NAT, multicast, and other reserved ranges — whether supplied as a literal or reachable only through DNS resolution of a supplied hostname), before anything is persisted.
- **FR-002**: The system MUST apply the identical validation to the `health-check` endpoint, including when it is run against a wizard-supplied config that is never saved.
- **FR-003**: The system MUST derive the set of fields subject to this validation from each registered provider adapter's own declared config schema (every field of type `'url'`), not from a separately maintained list — so a newly registered adapter's `url` field is guarded without a corresponding validation-code change.
- **FR-004**: The system MUST leave a `url` field's validation inert when the field is absent/blank and not marked required, so organizations that have never set an override are unaffected.
- **FR-005**: The system MUST refuse a submission where a `url` field's value fails the address policy with a stable, machine-distinguishable outcome that names which field failed, and MUST NOT persist any part of that submission and MUST NOT make an outbound network call using the refused value.
- **FR-006**: The system MUST produce a refusal for a rejected URL that is visibly different — in the response an API caller receives — from the refusal produced when a provider rejects otherwise-valid-shaped credentials, so a human or an automated caller can distinguish "your URL was refused" from "your credential was refused".
- **FR-007**: The system MUST reuse the existing, single, already-implemented address-classification and hostname-classification logic used for tenant-IdP provider URLs. No second, independently-maintained implementation of this policy may exist in the codebase.
- **FR-008**: The system MUST refuse a non-`https` URL on a `url`-typed field in a production deployment; where local development/CI needs to reach non-TLS sandboxed endpoints (LocalStack, mock providers), that allowance MUST be explicit and configuration-driven, and MUST NOT be reachable in a production build regardless of any value supplied in a request.
- **FR-009**: The system MUST treat a `url` field's value as unparseable-therefore-refused (not permitted) when it cannot be classified — an inability to determine an address's classification is not a passing result.
- **FR-010**: The system MUST NOT change the validated shape of a provider whose `url` field was already correctly set to a public, non-internal address — existing organizations with working configurations continue to work without re-entering anything.
- **FR-011**: The system MUST refuse a hostname that resolves to a mix of permitted and forbidden addresses outright, not filter the result down to only the permitted addresses.

### Key Entities

- **Provider config schema field** (`ConfigField`, existing): a declared field on an integration adapter, including its `type`. This feature adds meaning to `type: 'url'` beyond form rendering — it becomes a validation obligation.
- **Address-policy refusal**: the outcome of a `url` field failing classification — carries which field failed and why, distinct in shape from a provider's own credential-verification failure.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Every `url`-typed field on every registered provider adapter is covered by the address policy, verified by a test that enumerates the fields from the adapters' own schemas rather than a hardcoded list — so a newly added `url` field is provably covered without a new test being written for it.
- **SC-002**: A `configure` or `health-check` request naming a forbidden address on a `url` field is refused 100% of the time, with zero outbound network requests made using that value, across loopback, RFC 1918 private, link-local, carrier-grade NAT, multicast, and unparseable-hostname cases.
- **SC-003**: An administrator (or a test acting as one) can distinguish an address-policy refusal from a provider credential failure from the response alone, without needing to know which internal check produced it.
- **SC-004**: Existing, already-working AWS and Datadog configurations pointed at real provider endpoints, and existing dev/CI flows pointed at LocalStack/mock hosts, continue to pass validation unmodified after this change ships.
- **SC-005**: Exactly one implementation of the address-classification policy exists in the codebase after this change ships, confirmed by inspection.

## Assumptions

- The existing tenant-IdP address-classification logic (loopback/private/link-local/CGNAT/multicast/reserved-range detection, plus hostname pre-checks and DNS-resolution-time re-validation) is correct and sufficient as the policy to apply here; this feature reuses rather than re-derives or extends that policy's classification rules.
- "Where the reused logic should live" (as a shared library other than the tenant-identity library, versus imported directly from the tenant-identity library) is an implementation/placement decision with no user-facing effect, and is left to the planning phase rather than fixed in this spec.
- The three currently-registered adapters with `url`-typed fields (AWS `endpoint`, Datadog `apiBase`, and the test-only mock adapter's `baseUrl`) are the fields in scope today; the schema-driven design is what extends coverage to any adapter added later.
- "Refuse and re-validate at the moment of the outbound request itself" (closing the gap between a value passing validation at save time and being dialled later, when DNS may answer differently) is explicitly out of scope for this story — it is the deliberately separate second story in the same epic (#333), named there specifically so it is not silently dropped by being merged into this one.
- The AWS SDK's own request path (not `fetch`-based) is out of scope for this story's read-time enforcement — it is the epic's separate third story; this story's scope is the `configure`/`health-check` boundary check common to any provider whose config carries a `url` field, independent of how that provider later makes its outbound calls.
- A production build is identifiable at runtime by the same mechanism the tenant-IdP `allowInsecureHttp` clamp already uses (an environment-mode check), and reusing that mechanism is an acceptable default rather than a new one needing its own decision.
