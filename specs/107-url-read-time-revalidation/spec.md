# Feature Specification: Re-validate provider URLs at the moment of the outbound request

**Feature Branch**: `107-url-read-time-revalidation`
**Created**: 2026-08-11
**Status**: Draft
**Input**: GitHub issue #333 (Epic #331), "Validate at the moment of the request, not only at save time" — sibling of story #332 (`specs/106-url-ssrf-boundary/`)

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A read against a stored URL is refused if that URL now resolves somewhere forbidden (Priority: P1)

An organization's Datadog `apiBase` override (or any other `fetch`-based provider URL) passed the address-policy check when it was saved. Time passes. The DNS record behind that hostname changes — deliberately, by an attacker who controls the domain, or incidentally — so it now resolves to a loopback, private-network, or otherwise forbidden address. The next time an incident investigation reads from that provider, the read is refused at the moment of the network call, before any connection is opened, exactly as if the URL had never passed validation at all.

**Why this priority**: This is the property that makes story #332's save-time check honest rather than decorative. Without it, an administrator (or an attacker who later gains control of the DNS behind an already-configured hostname) has a five-month-wide window — the gap between when a value was validated and when it is actually dialled — during which the save-time check provides no protection at all.

**Independent Test**: Configure a Datadog `apiBase` pointing at a hostname that resolves to a permitted address at save time. Before the next read, change what that hostname resolves to (a forbidden address). Trigger a live Datadog read (e.g. during a diagnosis-agent investigation) and confirm the read is refused before any connection is made to the new address, and that no request reaches it.

**Acceptance Scenarios**:

1. **Given** a Datadog connection whose `apiBase` currently resolves to a forbidden address, **When** an investigation reads from Datadog, **Then** the read is refused before any connection is opened to that address.
2. **Given** a Datadog connection whose `apiBase` resolved to a permitted address at `configure` time and now resolves to a forbidden one, **When** the same URL is read again later, **Then** the second read is refused even though the first `configure` call succeeded — proving the check re-runs at read time rather than trusting the save-time result.
3. **Given** a Datadog connection whose `apiBase` still resolves to a permitted, public address, **When** an investigation reads from Datadog, **Then** the read proceeds exactly as it does today, with no behavior change for a working configuration.

---

### User Story 2 - The mock adapter's outbound fetch cannot be used to exfiltrate an organization's API key to an arbitrary host (Priority: P1)

The mock/test integration adapter makes a direct `fetch` call that carries the organization's own API key as a bearer token on the wire. Because this call is not currently routed through any address check, a `baseUrl` naming an internal or attacker-controlled host would cause that credential to be sent there. This story closes that specific, named risk by routing the mock adapter's fetch through the same guarded client every other `fetch`-based provider path uses.

**Why this priority**: Named explicitly in the epic evidence as the one path where the unguarded value is not merely "Landfall's process reaches an unintended host" but "an organization's own secret is placed on the wire to that host." It is P1 for the same reason story #332 treats credential-carrying paths as the primary risk.

**Independent Test**: Configure the mock adapter with a `baseUrl` naming a forbidden address and trigger the read/verify path that fires its `fetch` call. Confirm the call is refused before the request (and therefore the bearer token) leaves the process.

**Acceptance Scenarios**:

1. **Given** the mock adapter is configured with a `baseUrl` resolving to a forbidden address, **When** its guarded call fires, **Then** the request — including the Authorization header carrying the organization's API key — is never sent.
2. **Given** the mock adapter is configured with a `baseUrl` resolving to a permitted address, **When** its guarded call fires, **Then** the request proceeds and carries the same Authorization header it does today — no change to the working case.

---

### User Story 3 - A redirect cannot be used to reach a forbidden address after the initial hop passed (Priority: P2)

A `fetch`-based provider path follows a response that redirects to a different URL. Without per-hop re-validation, an initial permitted address could redirect to a loopback or private address on the second hop, defeating the entire address policy through a single extra round trip.

**Why this priority**: A known bypass class for exactly this kind of control (the same reasoning feature 043's `safeFetch` was already built to close for tenant-IdP provider calls). It is P2 relative to US1/US2 because it protects against an actively adversarial provider host rather than the default-case gap those two stories close, but leaving it out would make the read-time check only partially trustworthy.

**Independent Test**: Point a `fetch`-based provider path at a host that responds with a redirect to a forbidden address, and confirm the second hop is refused (or not followed) rather than connected to.

**Acceptance Scenarios**:

1. **Given** a provider host that redirects to a loopback address, **When** a `fetch`-based read follows that response, **Then** the redirect target is refused and no connection is made to it.
2. **Given** a provider host that redirects to another permitted, public address, **When** a `fetch`-based read follows that response, **Then** the redirect is followed exactly as it would be today.

---

### User Story 4 - A read-time refusal reads as "this source is unavailable," never as a crash (Priority: P2)

When a read is refused because the resolved address is forbidden, the investigator (human or agent) sees the same "this source is unavailable" outcome any other transient integration failure already produces — never an unhandled exception, a raw transport error, or a stack trace surfaced into the investigation.

**Why this priority**: Directly named in the story's own design constraints ("a refusal at read time is an integration failure, not a crash"). It is P2 because it is a presentation/error-handling concern layered on top of US1-US3's actual refusal behavior, not a distinct security control.

**Independent Test**: Trigger a read-time refusal (per US1) during a live diagnosis-agent investigation and confirm the agent/timeline sees the standard "source unavailable" outcome shape, not an unhandled exception.

**Acceptance Scenarios**:

1. **Given** a read-time refusal occurs during a live investigation, **When** the calling code (diagnosis agent, chat-reactive agent, live-metrics path, etc.) receives the outcome, **Then** it is the same shape as any other unavailable-source outcome, with no unhandled exception propagating.

---

### Edge Cases

- A hostname that resolves to a mix of permitted and forbidden addresses at read time is refused outright, matching story #332's "a partial pass is a refusal" rule.
- `VerifyContext.fetchImpl` — the existing seam adapters use to inject a fake fetch for tests — must keep working: adopting the guarded client as the network layer must not bypass or shadow this injection point, or every existing adapter test that relies on it breaks.
- The AWS/CloudWatch path is explicitly OUT OF SCOPE: it dials through the AWS SDK's own request handler, never `globalThis.fetch`, so nothing here touches it — that path is sibling story #334's job.
- A malformed/unparseable URL encountered at read time (e.g. a stored value that somehow became invalid, or a redirect Location header that doesn't parse) is refused, not passed through, mirroring the existing "cannot classify is not the same as safe" rule.
- The development exemption that lets AWS/Datadog reach LocalStack/mock hosts in dev and CI (story #332, `research.md` R2) must keep working here too — a `fetch`-based read against a permitted-in-dev loopback/private address must not become newly broken by this change.
- A read-time refusal must not leak the resolved forbidden address, a stack trace, or transport-level detail to the agent/investigator — only that the source is unavailable, mirroring story #332's own "resolved address is audit-log-only, never returned to the caller" rule.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST re-run address-policy validation at the moment of the outbound network call for every `fetch`-based provider read path, rather than relying solely on the value having passed validation when it was saved.
- **FR-002**: The system MUST refuse a read whose resolved address is forbidden even when the same URL passed validation at `configure` time, covering the case where DNS resolution changed between the two moments.
- **FR-003**: The system MUST connect to the specific address it validated for the request (preserving the correct `Host` header and TLS SNI for that address), so the validated-address guarantee is not lost in translation between the check and the actual connection.
- **FR-004**: The system MUST re-validate the address of each redirect hop before following it, or MUST NOT follow redirects at all.
- **FR-005**: The system MUST cover the Datadog `apiBase`-driven client construction (`libs/signals/src/plugins/datadog/datadog.plugin.ts`) and the mock adapter's direct `fetch` call (`libs/integrations/src/mock-adapter.ts`), including the credential (bearer token) the mock adapter's call carries.
- **FR-006**: The system MUST NOT allow the mock adapter's Authorization header (or any credential riding on a guarded request) to leave the process when the resolved address is forbidden.
- **FR-007**: The system MUST preserve the existing `VerifyContext.fetchImpl` test-injection seam — adapters that inject a fake `fetchImpl` for testing MUST continue to work unchanged.
- **FR-008**: The system MUST present a read-time refusal through the same "source unavailable" outcome path every other integration failure already uses — never as an unhandled exception or a raw transport error surfaced to the diagnosis agent or any other caller.
- **FR-009**: The system MUST NOT change the behavior of a read against a URL that still resolves to a permitted address — an already-working configuration continues to work exactly as it does today.
- **FR-010**: The system MUST reuse the existing address-classification/guarded-fetch implementation (the library story #332 places at `@landfall/net-policy`) rather than introducing a second implementation of address-resolution-and-validation.
- **FR-011**: The system MUST NOT persist or return the resolved forbidden address, or any transport-level failure detail, to the caller on a refusal — only that the source is unavailable, mirroring story #332's audit-log-only treatment of resolved addresses.
- **FR-012**: The AWS/CloudWatch SDK read path is explicitly OUT OF SCOPE for this feature; it is not modified here.

### Key Entities

- No new persisted entity. This feature changes how an existing outbound `fetch` call is made (adopting the guarded client from `@landfall/net-policy` as the network layer for the two named call sites), not what is stored.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A stored provider URL that resolved to a permitted address at save time and now resolves to a forbidden one is refused at read time in 100% of trials, with zero outbound connections made to the forbidden address.
- **SC-002**: The mock adapter's bearer-token-carrying request is never sent when its `baseUrl` resolves to a forbidden address, verified by a test asserting no request left the process (not merely that the response was an error).
- **SC-003**: A crafted redirect to a forbidden address is refused (or not followed) in 100% of trials — no connection reaches the redirect target.
- **SC-004**: Every existing adapter test that injects `VerifyContext.fetchImpl` continues to pass unmodified.
- **SC-005**: A read-time refusal presents identically, from the calling code's perspective, to any other "this source is unavailable" outcome — asserted by a test that inspects what the diagnosis agent/live-read caller actually receives, not just what the guarded client returns internally.
- **SC-006**: A working Datadog configuration pointed at a real, public regional endpoint sees zero behavior change (same success path, same latency order of magnitude) after this change ships.

## Assumptions

- This feature depends on `@landfall/net-policy` (story #332 / `specs/106-url-ssrf-boundary/`) existing as the single shared implementation of address classification and guarded fetch; it does not reimplement or fork that logic. If story #332 has not yet merged when this feature is implemented, the implementation plan is expected to depend on that branch/library directly rather than duplicate it, per the epic's "exactly one implementation" success criterion.
- The two call sites named in the story (`datadog.plugin.ts`'s `ServerConfiguration`, `mock-adapter.ts`'s direct `fetch`) are the complete `fetch`-shaped surface in scope; any other adapter later found to make a raw `fetch` call against a stored provider URL is a new instance of this same class of gap, not silently covered by this feature.
- The AWS SDK's own request-handler seam (sibling story #334) is a genuinely different mechanism (not `fetch`-based) and is out of scope here, per the epic's own scope split.
- "Refuse before connecting" is interpreted as "no TCP/TLS handshake is initiated to the forbidden address," not merely "the response is treated as an error after the fact" — this is what makes SC-002's assertion (no request left the process) meaningful.
- The existing per-adapter "unavailable source" outcome shape (already used for ordinary network failures, timeouts, and provider-side errors) is reused as-is for a read-time refusal; this feature does not invent a new outcome shape for the agent-facing side, only reuses the existing one for a new cause.
