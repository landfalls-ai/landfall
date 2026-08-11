# Feature Specification: Guard fetch-based provider reads at request time (close the save-time/read-time DNS-rebinding race)

**Feature Branch**: `107-url-read-time-validate`
**Created**: 2026-08-11
**Status**: Draft
**Input**: GitHub issue #333 (Epic #331) — "Validate at the moment of the request, not only at save time"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A Datadog telemetry read is guarded at the moment it happens (Priority: P1)

An organization has a working Datadog connection whose `apiBase` passed the boundary check at
`configure` time (story #332). Months later, the hostname that `apiBase` names resolves to a
different address — because the organization's own DNS changed, or because an adversary who
controls that hostname's authoritative DNS chose to answer differently this time. When the
diagnosis agent or the live-metrics path next queries Datadog for that organization, the actual
outbound HTTP request the Datadog SDK client makes is itself checked against the address policy,
at the moment it is made — not only trusted because a stored value once passed a check.

**Why this priority**: This is what the parent epic calls "what makes story #332's check honest
rather than decorative." A save-time-only check protects nothing against a value that later
resolves somewhere else; 043's own header names this exact race. Every live incident read against
a Datadog connection depends on this holding.

**Independent Test**: Configure a Datadog connection with an `apiBase` that resolves to a permitted
address at `configure` time, then — without changing the stored value — make the resolver answer a
forbidden address for that same hostname on the next read. Confirm the read is refused before any
connection is opened, using a test double that can vary DNS resolution between two calls.

**Acceptance Scenarios**:

1. **Given** a Datadog connection whose stored `apiBase` currently resolves to a forbidden address
   (simulating a value that passed validation earlier and rebound since), **When** the diagnosis
   agent or live-metrics path reads from that source, **Then** the request is refused before any
   TCP connection is opened, and no data is returned.
2. **Given** the same connection's `apiBase` resolves to a permitted, public address, **When** a
   read is made, **Then** the request proceeds exactly as it does today, reaching the real (or
   sandboxed) Datadog endpoint with `Host` and TLS SNI matching the validated address.
3. **Given** a read-time refusal occurs, **When** the calling code (diagnosis agent, live-metrics
   proxy) observes the outcome, **Then** it is presented as an ordinary "source unavailable"
   result — the same shape any other unreachable or misconfigured source already produces — never
   an unhandled exception or a raw transport error.
4. **Given** the Datadog client would otherwise follow an HTTP redirect, **When** a response names a
   redirect target, **Then** the new location is re-validated against the address policy before it
   is followed, or the redirect is not followed at all.

---

### User Story 2 - Existing adapter tests keep injecting a fake fetch (Priority: P1)

Adapter tests today construct a `VerifyContext` with a fake `fetchImpl` to exercise `verify()`
without a real network call (`libs/integrations/src/mock-adapter.ts`'s own `verify()`, and any other
adapter's `verify()` that reads `ctx.fetchImpl ?? globalThis.fetch`). Adopting a guarded fetch as the
production default must not remove or bypass that seam — a test that injects its own `fetchImpl`
must still have that double take priority, unmodified.

**Why this priority**: Equal priority to Story 1: this is the safety rail that lets the change ship
without silently breaking every adapter test that already relies on `fetchImpl` injection, and the
story's own acceptance criteria name this explicitly ("Adapter tests that inject `fetchImpl` still
work").

**Independent Test**: Run the existing `libs/integrations` adapter test suite unmodified after this
feature lands; every test that injects `ctx.fetchImpl` continues to pass, exercising its injected
double rather than the guarded fetch.

**Acceptance Scenarios**:

1. **Given** a test constructs `VerifyContext` with its own `fetchImpl`, **When** `verify()` runs,
   **Then** the test's fetch double is called, not the guarded fetch.
2. **Given** no `fetchImpl` is supplied (the production path), **When** `verify()` runs against a
   `url`-typed field, **Then** the guarded fetch is used by default, applying the same address
   policy story #332 applies at `configure`/`health-check`.

---

### User Story 3 - A rebound AWS-adjacent surface is explicitly out of scope here (Priority: P3)

The AWS/CloudWatch read path is deliberately not touched by this story, because it does not go
through `fetch` at all — it goes through the AWS SDK's own request-handler seam, which this epic's
sibling story (#334) covers on its own terms. A reader of this spec (or its implementation) should
not be surprised that `aws-adapter.ts` / `cloudwatch.plugin.ts` are absent from its scope.

**Why this priority**: Named to prevent scope creep or a false sense that AWS reads are covered once
this story ships — lowest priority because it is a scope boundary, not a capability.

**Independent Test**: Confirm, by inspection or a structural test, that this story's changes touch no
file under `libs/integrations/src/aws-adapter.ts` or `libs/signals/src/plugins/cloudwatch/`.

**Acceptance Scenarios**:

1. **Given** this story is complete, **When** the diff is inspected, **Then** no AWS/CloudWatch
   client-construction code has changed as part of it.

---

### Edge Cases

- A stored `apiBase`/`baseUrl` left blank (the provider's real, public default is used) is not
  evaluated against the address policy at read time either — mirrors story #332's same rule for the
  same reason: an absent override cannot name a forbidden address.
- A hostname that resolves to a mix of permitted and forbidden addresses at read time is refused
  outright, matching the existing "a partial pass is a refusal" rule — never filtered to the allowed
  subset.
- A read-time DNS failure (the hostname stops resolving at all between configure and read) is
  refused the same way an explicitly forbidden address is, not treated as a different, more lenient
  outcome.
- A response larger than the guarded fetch's existing size cap, or a non-2xx/timeout from a
  permitted address, is an ordinary provider failure (unchanged behavior) — this story only changes
  what happens when the *destination itself* is disallowed, not how provider errors are handled.
- The mock/test adapter (`MockIntegrationAdapter`) is in scope for this story's mechanism (its
  `verify()` fetch inherits the guarded default) regardless of the separate, still-open question
  (story #335) of whether that adapter should ship in the production registry at all — if #335 later
  removes it, this story's guard on it becomes moot rather than wasted, since the same default wiring
  serves every other current and future adapter's `fetchImpl`-less path.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST route every outbound HTTP request the Datadog source plugin makes
  (metrics queries, log queries — the actual telemetry reads, not only `verify()`) through the
  guarded fetch, validating the request's destination address at the moment each request is made.
- **FR-002**: The system MUST supply the guarded fetch as the default `fetchImpl` for any adapter's
  `verify()` call (including but not limited to `MockIntegrationAdapter`) when the caller does not
  inject its own `fetchImpl` — i.e., in every real (non-test) invocation.
- **FR-003**: The existing `VerifyContext.fetchImpl` injection seam MUST continue to take priority
  over the guarded default whenever a caller (a test) supplies its own value.
- **FR-004**: A destination address that fails the address policy at the moment of an actual request
  MUST be refused before any network connection is opened, regardless of whether the same stored
  value previously passed validation at `configure` or `health-check` time.
- **FR-005**: The system MUST re-validate the target address of every redirect hop a guarded read
  encounters against the address policy, or MUST NOT follow redirects for these requests — mirroring
  the existing guarded-fetch behavior used elsewhere in the codebase.
- **FR-006**: The system MUST connect to the specific address resolved and validated for a given
  request (resolved once), preserving the original `Host` header and TLS SNI, and MUST NOT perform a
  second, unguarded hostname resolution to make the actual connection.
- **FR-007**: A read-time refusal MUST surface through the same "source unavailable" path any other
  unreachable or misconfigured telemetry source already uses — never as an unhandled exception and
  never as a raw transport error exposed to the diagnosis agent.
- **FR-008**: The guarded fetch used by this story MUST be the same, single address-policy
  implementation used by the tenant-IdP path and by the `configure`/`health-check` boundary check
  (story #332) — no second, independently maintained implementation of address classification or
  guarded fetching may be introduced.
- **FR-009**: The AWS/CloudWatch read path, which does not use `fetch`, is explicitly out of scope
  for this story (covered by story #334) and MUST NOT be modified as part of delivering it.

### Key Entities

- **Guarded read (request-time check)**: the property that an outbound HTTP request made by a
  provider read path — not only its `configure`-time value — has its destination validated
  immediately before the connection is made. Not a stored entity; a behavior applied uniformly
  wherever a `url`-typed config value is dialled.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A Datadog read against a stored `apiBase` that currently resolves to a forbidden
  address is refused before any connection attempt, in 100% of tested forbidden-address classes
  (loopback, RFC 1918 private, link-local, carrier-grade NAT, multicast, unresolvable/unparseable).
- **SC-002**: A stored value that passed validation at `configure` time and resolves to a forbidden
  address by the time of the next read is refused on that read — demonstrated by a test that varies
  DNS resolution between two calls against the same stored value, with no change to the stored value
  itself.
- **SC-003**: Every pre-existing adapter test that injects `VerifyContext.fetchImpl` continues to
  pass unmodified after this change ships.
- **SC-004**: A read-time refusal is observed, in a test, to reach the diagnosis/live-metrics caller
  through the identical code path used for any other unavailable source — not inferred from
  configuration, but asserted by exercising that path.
- **SC-005**: Exactly one implementation of address-classification/guarded-fetch logic exists in the
  codebase after this story ships (no new, second guarded-HTTP-client implementation is added for
  the signals path).

## Assumptions

- The shared guard this story adopts is the same address-policy implementation story #332 uses at
  the `configure`/`health-check` boundary (`safeFetch`/`resolveAndValidate`, landing at
  `@landfall/net-policy` per that story's own planning decision). If this story's implementation
  begins before #332 has merged, it may import directly from today's location
  (`libs/tenant-idp/src/safe-fetch.ts`) and update the import path once the extraction lands — a
  sequencing detail with no behavioral effect, left to the planning phase rather than fixed here.
- Two read-shaped call sites are in scope today: the Datadog source plugin's actual telemetry reads,
  and `MockIntegrationAdapter`'s `verify()`-time fetch (and, by the same default-`fetchImpl` wiring,
  any other current or future adapter's `verify()` that does not inject its own `fetchImpl`). The
  AWS/CloudWatch path is explicitly excluded (story #334), matching the epic's own scope split.
- The Datadog SDK client (`@datadog/datadog-api-client`) is assumed to expose a construction-time
  seam (a custom HTTP library / request handler) capable of routing its requests through the guarded
  fetch, mirroring the `openid-client`-`customFetch` adoption pattern already used for tenant-IdP.
  The precise mechanism is a technical decision left to the planning phase.
- "Redirects are re-validated per hop, or not followed" is satisfied by whichever behavior the
  shared guarded-fetch implementation already provides; this story does not introduce a second,
  different redirect policy for the signals path.
