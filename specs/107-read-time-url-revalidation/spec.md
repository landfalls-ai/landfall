# Feature Specification: Re-validate admin-supplied provider URLs at read time, not only at save time

**Feature Branch**: `107-read-time-url-revalidation`
**Created**: 2026-08-11
**Status**: Draft
**Input**: GitHub issue #333 (Epic #331) — "Validate at the moment of the request, not only at save time"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A stored provider URL is re-checked every time it is actually dialled (Priority: P1)

An organization has a Datadog or mock-provider connection saved, with its `apiBase`/`baseUrl` override having passed the address-policy check at save time (story #332). Later — hours, days, or months afterward — that hostname's DNS record now resolves to an address Landfall's own infrastructure should never be directed at. When the platform actually reads telemetry from that provider (a live investigation query, a scheduled health check, or any other read), the read-time resolution is checked again, and the request is refused before any connection is made — exactly the way the original `configure` call would have been refused had the hostname resolved that way from the start.

**Why this priority**: This is the story that makes the save-time check (#332) an actual control rather than a snapshot. Feature 043's own `safe-fetch.ts` documents why: validating a hostname and then connecting by that same hostname consults the DNS resolver twice, and whoever controls the authoritative answer for their own domain can give a different answer the second time. Without this story, an administrator (or an attacker who later gains control of a domain an administrator once pointed a provider override at) can wait out the gap between "validated" and "read" and reach an address that was never actually approved.

**Independent Test**: Configure a provider connection whose override hostname resolves to a permitted address at save time. Before the next read, change what that hostname resolves to (a forbidden address). Trigger a read from that provider. Confirm the read is refused before any connection attempt, and the refusal reads as "this source is unavailable" rather than a raw error.

**Acceptance Scenarios**:

1. **Given** a saved Datadog connection whose `apiBase` override currently resolves to a private/internal address (having resolved to a public address when it was saved), **When** a telemetry read is attempted against that connection, **Then** no connection is made to the resolved private address, and the read fails in the same way any other unavailable/failing source fails — no unhandled exception, no raw transport error surfaced to the investigator.
2. **Given** the exact same stored value passed the address-policy check when it was configured, **When** the hostname's DNS answer has since changed to a forbidden address, **Then** the read-time check still refuses it — passing once at save time never grants permanent trust.
3. **Given** a saved mock-provider connection whose `baseUrl` currently resolves to a permitted, public address, **When** a read is attempted, **Then** the read proceeds normally, connecting to that validated address with the request's `Host` header and TLS SNI intact — no behavior change for the legitimate case.
4. **Given** a provider response redirects to a different host, **When** the client follows (or refuses to follow) that redirect, **Then** the new host is validated against the same address policy before any connection is made to it — or the redirect is not followed at all.

---

### User Story 2 - Existing adapter test seams keep working (Priority: P2)

An engineer working on the Datadog or mock adapter today writes a unit test that injects a fake `fetchImpl` to simulate a provider response without making a real network call. After this feature lands, that same test-injection pattern still works unchanged — the read-time address check sits underneath the real network layer, not in a place that displaces or duplicates the existing test seam.

**Why this priority**: This is what keeps the fix from becoming a regression for every existing adapter test. It is P2 because it protects an existing capability rather than closing a new gap, but a failure here would silently break test coverage across every adapter that uses `fetchImpl`.

**Independent Test**: Run the existing adapter unit tests that inject `fetchImpl` (or an equivalent fake network layer) with no changes to those tests. Confirm they still pass and still never make a real network call.

**Acceptance Scenarios**:

1. **Given** an existing Datadog or mock-adapter unit test that supplies its own `fetchImpl`, **When** the test suite runs after this feature lands, **Then** the test passes unmodified and the injected fake is still what actually receives the call — the read-time address check does not require or perform a real DNS resolution in that path.

---

### Edge Cases

- A hostname that resolves to a mix of permitted and forbidden addresses at read time is refused outright — never filtered down to only the permitted addresses (matching the save-time policy's existing "a partial pass is a refusal" rule).
- A hostname that fails to resolve at all at read time (e.g. NXDOMAIN) is treated as unavailable, not silently retried against a stale cached address.
- A redirect chain is either fully re-validated hop-by-hop or not followed — a redirect target is never connected to on the strength of the original hostname's validation alone.
- The AWS/CloudWatch provider path is explicitly unaffected by this feature — it does not go through this read-time check (a separate, sibling story covers the AWS SDK's own request path).
- Local development and CI, which point the Datadog and mock adapters at LocalStack/mock hosts over loopback, continue to work via the same development exemption story #332 already established — this story does not introduce a second, competing exemption.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST re-validate a stored provider URL's resolved address at the moment a read is actually made, not only rely on the validation performed when the value was saved.
- **FR-002**: The system MUST refuse a read whose target resolves, at read time, to a loopback, RFC 1918, link-local, CGNAT, multicast, or other reserved/forbidden address — using the identical address policy already enforced at save time (story #332), never a second, independently-maintained policy.
- **FR-003**: The connection actually made for a permitted read MUST be made to the specific address that passed validation, with the original `Host` header and TLS server-name (SNI) preserved — the safety property of "we validated this exact address" MUST NOT be lost when the connection is actually opened.
- **FR-004**: A read-time refusal MUST surface through the same "source unavailable" path any other failing or unreachable telemetry source already uses — never as an unhandled exception and never as a raw transport error exposed to the investigating agent or user.
- **FR-005**: If a provider response redirects to a different host, the system MUST either re-validate the new host against the same address policy before connecting to it, or MUST NOT follow the redirect at all.
- **FR-006**: This re-validation MUST apply to every `fetch`-based provider read path that carries an admin-supplied URL override — at minimum the Datadog provider's `apiBase` override and the mock provider's `baseUrl` — and MUST be structured so a future `fetch`-based provider inherits the same check without a bespoke integration per adapter.
- **FR-007**: The system MUST NOT alter behavior for a provider read whose resolved address is, and remains, permitted — no added failure mode, no change to response handling, no change to credentials sent.
- **FR-008**: Existing automated tests that substitute a fake network implementation for a provider adapter (to avoid a real network call in tests) MUST continue to pass without modification after this feature lands.
- **FR-009**: This feature MUST NOT alter the AWS/CloudWatch provider's request path — that path does not go through a `fetch`-shaped client and is covered separately.
- **FR-010**: The development/CI exemption that allows loopback/non-HTTPS addresses for local development (already established for the save-time check) MUST continue to apply consistently at read time, and MUST remain structurally unreachable in a production build, exactly as already guaranteed for the save-time check.

### Key Entities

- **Provider URL override** (existing `apiBase`/`baseUrl` config value on the Datadog and mock provider adapters): unchanged in shape; this feature changes when and how often its resolved address is checked, not what is stored.
- **Read-time refusal**: a new outcome a provider read can produce — distinct from a successful read and from a provider-side error — that the rest of the system already has a place for (the existing "source unavailable" handling used for any other failing telemetry source).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A provider connection whose stored URL override resolves to a forbidden address at the time of an actual read is never connected to, in 100% of tested read attempts — regardless of what address it resolved to when it was originally saved.
- **SC-002**: Every automated test suite that exercised the affected provider adapters before this feature — including tests that substitute a fake network layer — passes unmodified after this feature lands.
- **SC-003**: A person operating or investigating through the system experiences a read-time refusal identically to any other "this data source is currently unavailable" condition — never as a crash, stack trace, or unexplained failure.
- **SC-004**: A legitimate, permitted provider read's behavior (data returned, latency profile, credentials used) is unchanged by this feature in 100% of cases where the resolved address remains permitted.
- **SC-005**: Exactly one implementation of the address-validation policy is used by both the save-time check (story #332) and this read-time check — verified by inspection, not merely assumed.

## Assumptions

- Story #332 (`specs/106-url-ssrf-boundary/`) has already established the address-policy mechanism (`@landfall/net-policy`'s `classifyAddress`/`classifyHostname`/`resolveAndValidate`/`safeFetch`) and the save-time boundary check; this feature reuses that mechanism rather than re-deriving it.
- The AWS/CloudWatch provider path is out of scope for this feature — it is a distinct request mechanism (the AWS SDK's own request handler, not `fetch`) and is covered by a separate sibling story (#334).
- "Read time" means whenever the platform actually opens a network connection to read from the provider — a live investigation query, a scheduled health check, or any other outbound call — not merely the `configure`/`health-check` administrative actions story #332 already covers.
- The existing development/CI exemption for loopback and non-HTTPS addresses (used so local development and CI can point these adapters at LocalStack/mock hosts) is reused as-is; this feature does not invent a second exemption mechanism.
- No new persisted state is implied by this feature — the read-time check is evaluated fresh on each read, not cached in a way that would reintroduce the same time-of-check/time-of-use gap this feature exists to close.
