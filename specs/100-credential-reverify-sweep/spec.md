# Feature Specification: Scheduled Credential Re-Verification Sweep

**Feature Branch**: `100-credential-reverify-sweep`
**Created**: 2026-08-11
**Status**: Draft
**Input**: User description: "A scheduled, single-flight re-verification sweep so credential rot is found before an incident finds it (GitHub issue #325, epic #324)."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A rotated credential is caught by the platform, not by an investigator (Priority: P1)

An organization administrator connected AWS (or Datadog, or any other telemetry/cloud provider) months ago. Since then, someone on their platform team rotated the access key as part of routine hygiene, and nobody told Landfall. Today, without any administrator opening the integrations page, Landfall's own scheduled sweep re-verifies the connection, discovers the credential no longer authenticates, and records the connection as failing.

**Why this priority**: This is the entire point of the epic — the "healthy" badge must mean "recently verified," not "verified once, whenever someone typed the key." Without this story, nothing in the product ever discovers a rotted credential except a live investigation failing mid-incident.

**Independent Test**: Seed a configured connection with valid-looking stored credentials, replace the provider's real credential (or point the adapter's mock at a revoked one) so verification would fail, run the sweep, and confirm the connection's health record flips to failing with no human interaction anywhere in the test.

**Acceptance Scenarios**:

1. **Given** a configured connection whose provider-side credential has been revoked, **When** the scheduled sweep runs, **Then** the connection's recorded health status becomes "failed" with no administrator action.
2. **Given** a configured connection whose credential is still valid, **When** the scheduled sweep runs, **Then** the connection's recorded health status stays "connected" and its last-checked timestamp advances.

---

### User Story 2 - The organization is told, not just the database (Priority: P1)

Following on from User Story 1: once the sweep marks a connection as failing, the organization's owners and admins receive the same "an integration went quiet" email that already exists in the product today — but today that email can only fire from a human-initiated manual re-check. This story is what makes it reachable from an unattended sweep result, closing the exact gap the epic names: the administrator learns about the rotted credential "from an email on a Tuesday" instead of from a failed investigation.

**Why this priority**: A sweep that silently updates a database column but never surfaces to a human accomplishes nothing an administrator would notice before their next incident. The notification is what actually closes the loop.

**Independent Test**: Drive a connection from healthy to sweep-detected-failing in a test harness and assert the existing stale-integration notification path is invoked exactly once, addressed to the organization's owners/admins, with no manual re-check click anywhere in the test.

**Acceptance Scenarios**:

1. **Given** a connection the sweep just marked failing for the first time, **When** the sweep completes that connection's check, **Then** the organization's owners and admins receive a notification.
2. **Given** a connection that was already notified as failing within the existing notification cooldown window, **When** the sweep re-checks it again and it is still failing, **Then** no duplicate notification is sent (the existing cooldown behavior governs unchanged).

---

### User Story 3 - The sweep is safe to run across a scaled-out deployment (Priority: P2)

Landfall runs multiple replicas of its API service. The sweep must not turn into N simultaneous probes per connection — one per replica — because each probe is a real outbound authenticated call into a customer's cloud or observability provider. An administrator's AWS account should see one verification call per connection per sweep interval, regardless of how many Landfall replicas are running, so the feature never becomes a source of rate-limiting or provider-side alerts on the customer's side.

**Why this priority**: This is a correctness property the epic calls out explicitly as a hard requirement (referencing a prior incident, issue #165, where an existing scheduled job fired once per replica with no coordination). Shipping the sweep without this property would trade "credential rot goes undetected" for "Landfall looks like it's probing customer accounts from a botnet," which is worse.

**Independent Test**: Run two instances of the service that both have the sweep enabled against one shared database, trigger the sweep window on both simultaneously, and confirm exactly one verification call is issued for each connection.

**Acceptance Scenarios**:

1. **Given** two replicas of the service running the same sweep schedule against the same database, **When** their sweep windows overlap, **Then** exactly one of them performs the verification work for any given connection in that interval, and the other observes it was already handled.
2. **Given** a sweep is already in progress when its own next scheduled tick arrives (a slow run), **When** the next tick fires, **Then** it does not start a second overlapping pass.

---

### User Story 4 - One bad connection doesn't stall or break the sweep for everyone else (Priority: P2)

A sweep iterates every configured connection across every organization. One provider might be slow, erroring, or actively rate-limiting Landfall's probe. That must never delay or fail the verification of unrelated connections belonging to other organizations, and the sweep itself must never crash or leave its own scheduling in a broken state because of one bad response.

**Why this priority**: Without isolation and bounded time per check, a single misbehaving provider integration degrades the health-detection story for every other customer, which undermines the reliability the whole epic exists to establish.

**Independent Test**: Configure one connection whose verification call hangs or errors, run the sweep alongside several normal connections, and confirm the normal connections are still checked and recorded within the expected pass, while the failing one is recorded as failed (or left at its prior status, per the timeout handling) without throwing out of the scheduled method.

**Acceptance Scenarios**:

1. **Given** one connection's verification call hangs indefinitely, **When** the sweep runs, **Then** that check is bounded by a timeout and every other connection in the same and other organizations is still checked.
2. **Given** the sweep encounters an unexpected error while processing a connection (a thrown exception, a malformed response), **When** that happens, **Then** the sweep logs/records the failure for that connection only and continues to the next connection rather than aborting the whole pass or throwing out of the scheduled method.

---

### Edge Cases

- What happens when a connection is deleted or its organization is removed in between the sweep enumerating it and actually checking it? The sweep must not throw and must not resurrect a deleted connection's health record.
- What happens when the sweep is disabled (the default posture outside production) — does anything about existing manual re-check or `configure`-time verification change? It must not; this feature only adds a new caller of verification, never changes what manual/`configure`-time verification already does.
- What happens when the sweep's own single-flight coordination mechanism itself is unavailable (e.g., the coordination primitive can't be acquired due to an infrastructure hiccup)? The sweep must make an explicit, documented choice between skipping that tick entirely or proceeding without coordination, rather than leaving the behavior unspecified.
- What happens across sweep intervals shorter than the existing notification cooldown? No duplicate notification should be sent; the existing cooldown behavior governs this without needing a second, competing throttle.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST periodically re-verify every configured integration connection's credential against its provider, on a recurring schedule, without any human initiating each check.
- **FR-002**: The system MUST record the outcome of each scheduled re-verification using the exact same health-record mechanism a manual re-check already uses, so a sweep-recorded result is indistinguishable in shape from a manually-triggered one.
- **FR-003**: When a scheduled re-verification finds a previously-connected credential no longer authenticates, the system MUST mark that connection's recorded health as failing.
- **FR-004**: When a connection newly transitions to failing as a result of the sweep, the system MUST notify the organization's owners and administrators, using the same notification mechanism and throttle that already exists for a failing health check, without requiring a human to have opened the integrations page first.
- **FR-005**: The system MUST ensure that, regardless of how many instances of the service are running concurrently, at most one verification call per connection is issued for any given sweep interval across the whole deployment.
- **FR-006**: The system MUST bound the time spent verifying any single connection so that a slow, hanging, or rate-limiting provider cannot delay or block verification of other connections.
- **FR-007**: The system MUST isolate failures per connection — an error verifying one connection (timeout, exception, malformed response) MUST NOT prevent other connections, in the same or other organizations, from being checked in the same sweep pass.
- **FR-008**: A failure anywhere within a scheduled sweep run MUST NOT cause the scheduled job itself to throw or terminate abnormally; the sweep mechanism must be resilient to per-connection failures by design.
- **FR-009**: All connection reads performed by the sweep MUST be tenant-scoped through the same tenant-isolation mechanism every other read of integration connections already uses; the sweep MUST NOT introduce a path that reads connection data across tenants without that scoping.
- **FR-010**: The sweep's re-verification calls MUST be treated as read-only authentication checks against credentials the organization itself supplied for this purpose, and MUST NOT be gated by any outbound-communication consent/egress mechanism that governs sending messages or data to third parties on the organization's behalf.
- **FR-011**: The sweep MUST be disabled by default in any non-production-configured environment (including automated test runs), such that no scheduled outbound verification call can occur unless the deployment has explicitly enabled it via one documented setting.
- **FR-012**: The system MUST introduce the recurring schedule using the deployment's existing scheduled-task mechanism and existing cross-instance coordination primitives already used elsewhere in the product, rather than introducing a new kind of infrastructure component.
- **FR-013**: The sweep's start time SHOULD be randomized/jittered within its scheduling window so that many independent deployments do not all issue their verification calls to a shared provider at the same instant.

### Key Entities

- **Integration Connection**: An organization's configured credential for a specific external provider (e.g., AWS, Datadog). Already carries a recorded health status and the timestamp of when it was last checked; this feature adds a new, scheduled caller that updates those same fields.
- **Sweep Run**: A single scheduled execution of the re-verification process across all organizations' configured connections. Not a persisted business entity in its own right — represented only by the single-flight coordination state needed to prevent duplicate concurrent runs, and by the ordinary health-record updates it produces.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An organization whose connected credential is revoked at the provider learns about it (via notification) without any administrator having opened the integrations page — measured end-to-end from provider-side revocation to notification receipt within one sweep interval plus the existing notification path's own latency.
- **SC-002**: With any number of service replicas running, no connection receives more than one verification call per sweep interval, deployment-wide.
- **SC-003**: A slow or failing provider affecting one connection has zero measurable effect (no added delay, no failure) on the recorded outcome of any other connection's check in the same sweep pass.
- **SC-004**: Outside of an explicit, documented opt-in, zero scheduled outbound verification calls occur — confirmed by the sweep being fully inert (no route registered, no job scheduled) in default test/CI configuration.

## Assumptions

- This feature adds a *caller* of the existing credential-verification and health-recording mechanisms; it does not change what verification means, how it is performed per-provider, or the shape of a recorded health result. Those are out of scope and assumed unchanged.
- The existing "an integration went quiet" notification and its cooldown behavior already exist and are reused as-is; this feature is responsible only for making that notification reachable from a non-human-initiated trigger, not for redesigning it.
- "Production" vs. "non-production" for the purpose of the default-off posture follows the same configuration convention already used by comparable scheduled/conditionally-registered features in this product (e.g., other opt-in background sweeps), rather than introducing a new environment-detection mechanism.
- Cross-instance single-flight coordination is expected to be built from a coordination primitive already present in the deployment's existing infrastructure (e.g., a database-level advisory lock or an existing in-memory-store-backed lease), not a new standalone coordination service.
- The sweep's interval (how often "periodic" means) is a configurable operational parameter with a reasonable default; this spec does not mandate a specific number of minutes/hours, only that the interval is shorter than or otherwise compatible with the existing notification cooldown so the cooldown — not a new gate — is what prevents duplicate notifications.
- Organizations with zero configured connections are simply skipped by the sweep with no error.
