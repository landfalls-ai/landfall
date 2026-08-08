# Feature Specification: Paging-Tool Ingest Hardening (Tests, Replay/Flood Posture, Docs)

**Feature Branch**: `054-ingest-hardening`
**Created**: 2026-08-07
**Status**: Draft
**Input**: GitHub Story landfalls-ai/landfall#208, "Ingest hardening: integration tests, replay/flood posture, docs" (part of Epic #189, P0-1 · Alert ingest from paging tools)

## User Scenarios & Testing *(mandatory)*

Sibling stories #206 (PagerDuty Webhooks v3 inbound) and #207 (Opsgenie action webhook inbound, `specs/052-opsgenie-webhook-ingest/`) add the two new inbound webhook routes themselves. This story is the hardening layer on top of both: it does not add a new capability an end user directly interacts with — its "user" is the platform operator who needs confidence that a public, credential-bearing ingest endpoint fails safely under attack and misuse, and the admin who needs to know how to point their paging tool at Landfall in the first place.

### User Story 1 - Fail-closed under attack or malformed input (Priority: P1)

**As a** platform operator, **I want** the PagerDuty and Opsgenie ingest endpoints to reject bad-signature, replayed, and malformed requests the same fail-closed, oracle-free way feature 040's SNS endpoint already does, **so that** a public, unauthenticated-by-URL webhook surface cannot be probed for how it is configured or abused to create phantom incidents.

**Why this priority**: Both endpoints accept unauthenticated internet traffic by design (a paging tool must be able to reach them without prior handshake). Every rejection path is a potential oracle or DoS surface; this is the story that proves those paths are safe before customers are pointed at them.

**Independent Test**: Can be fully tested by exercising each endpoint with valid, invalid-signature, replayed, and structurally-unknown payloads inside a Testcontainers integration spec and asserting response shape, status code, and absence of any partial incident — no UI or manual step required.

**Acceptance Scenarios**:

1. **Given** a correctly-signed PagerDuty `incident.triggered` webhook, **When** it is POSTed to the ingest endpoint, **Then** a Landfall incident is opened (or an existing one attached) exactly as story #206 specifies.
2. **Given** a PagerDuty or Opsgenie webhook with an invalid or missing signature/secret, **When** it is POSTed, **Then** the endpoint returns the same rejection response (status code and body) that a malformed-but-correctly-signed request would return, and no incident — partial or complete — is created.
3. **Given** a previously-accepted PagerDuty or Opsgenie delivery is POSTed again unmodified (a redelivery, which both providers do on a timeout), **When** it arrives, **Then** it is treated as an idempotent retry (attaches to / no-ops against the already-linked incident) rather than creating a duplicate incident or a duplicate timeline event.
4. **Given** a payload that matches neither provider's recognized shape, **When** it is POSTed to either endpoint, **Then** the endpoint returns 422 (or the endpoint's documented unauthenticated-rejection status) with no partial incident, matching the existing `POST /triggers` contract for CloudWatch/Datadog.
5. **Given** a flood of unauthenticated, invalid-signature requests, **When** they arrive, **Then** each is rejected by cheap, in-process checks (string/HMAC comparison) before any database read, so the flood cannot be amplified into database load.

**Edge Cases**:

- A well-formed, correctly-signed payload whose `alertId`/`incident_key` was never seen before but whose event type is an update/ack rather than a create (e.g., PagerDuty `incident.escalated`, Opsgenie `Close`) — must not create a new incident; it is either attached to a match or accepted as a no-op, never silently dropped without an audit trail.
- A request whose signature is valid but whose body cannot be parsed as JSON at all.
- A request with a correct-shape body but wrong/absent per-org secret (org confusion) — must be indistinguishable in response shape from any other authentication failure.

---

### User Story 2 - Cost-ascending check ordering (Priority: P2)

**As a** platform operator, **I want** the ingest endpoints' checks ordered cheapest-first (structural/string checks, then signature/HMAC verification, then any database read), **so that** an unauthenticated flood is rejected before it can spend CPU on cryptography or I/O on the database — the same posture feature 040 established for the SNS endpoint.

**Why this priority**: This is what makes User Story 1's flood-safety claim true under load, not just under a single crafted request; it is a design constraint verified structurally rather than a separately visible behavior, so it is split out as its own testable story.

**Independent Test**: A code-level/structural test (or a benchmark-style integration test) can assert that a request failing an early check never reaches a later, more expensive one (e.g., an invalid-secret request performs zero database queries).

**Acceptance Scenarios**:

1. **Given** a request with a missing or structurally-invalid required field, **When** it is rejected, **Then** no signature/HMAC verification and no database call occurred.
2. **Given** a request with a valid shape but invalid secret/signature, **When** it is rejected, **Then** no database call occurred (the org-scoped secret lookup, if needed for verification, is the one database read the check ordering permits before rejection — call out explicitly which check requires it).

---

### User Story 3 - Admin setup documentation (Priority: P2)

**As an** administrator connecting my organization's PagerDuty or Opsgenie account to Landfall, **I want** clear, accurate setup docs for pointing my paging tool's outbound webhook at Landfall, **so that** I can configure this without guessing at URLs, payload formats, or where to find my per-tenant secret.

**Why this priority**: Stories #206/#207 build the endpoints; without this story nobody outside the team that built them knows how to actually use them, so the capability exists but is not adoptable.

**Independent Test**: Can be tested independently by having someone unfamiliar with the implementation follow the doc end-to-end against a running `dev` environment and successfully receive a test alert as a Landfall incident.

**Acceptance Scenarios**:

1. **Given** the setup doc, **When** an administrator follows it for PagerDuty, **Then** they can locate their org's ingest URL and secret and configure a PagerDuty Webhooks v3 subscription that successfully delivers a test event.
2. **Given** the setup doc, **When** an administrator follows it for Opsgenie, **Then** they can configure an Opsgenie action webhook that successfully delivers a test event, with the doc noting Opsgenie's 2027-04-05 end-of-life status so adopters go in with eyes open.

---

### Edge Cases (feature-wide)

- What happens when PagerDuty or Opsgenie redelivers a webhook after Landfall's own response timed out (network-layer duplicate, not an application-level retry)? Must resolve to the same idempotent-attach behavior as User Story 1 Scenario 3.
- How does the system handle a signature/secret that was valid at delivery time but has since been rotated by the admin? (Verify against the current secret only; a stale delivery using an old secret is rejected like any other invalid-signature request — no grace window is required unless story #206/#207 already specify one.)
- How does the system handle a request body larger than any reasonable webhook payload (flood/DoS via oversized body)? Must be capped and rejected before full-body buffering, mirroring feature 040's `MAX_BODY_BYTES` pattern.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST provide Testcontainers-backed integration test coverage, for both the PagerDuty and Opsgenie ingest endpoints, of: a valid authenticated payload, an invalid-signature/invalid-secret payload, a replayed (duplicate) delivery, and a payload matching neither provider's recognized shape.
- **FR-002**: Every rejection path (invalid signature, invalid secret, malformed body, unrecognized shape) MUST return a response indistinguishable in status code and body shape from every other rejection reason for that endpoint, so no response acts as a configuration oracle.
- **FR-003**: No partial incident (and no partial timeline event) MUST ever be created as a side effect of a rejected request, verified explicitly by the integration tests in FR-001.
- **FR-004**: A redelivered/replayed webhook for an already-processed event MUST be idempotent: it MUST NOT create a duplicate incident, and MUST NOT append a duplicate timeline event for the same provider-side event.
- **FR-005**: Each endpoint's checks MUST execute in cost-ascending order — structural/string validation before cryptographic signature or secret verification, and any check requiring a database read MUST occur only after all cheaper checks have passed — mirroring feature 040's `SnsSignatureGuard` ordering.
- **FR-006**: An unauthenticated flood of invalid requests MUST be rejected without executing a database query per request, verified by a structural or count-based test.
- **FR-007**: Request bodies MUST be capped at a fixed maximum size, with oversized bodies rejected before the full body is buffered into memory.
- **FR-008**: Written setup documentation MUST exist covering, for both PagerDuty and Opsgenie: where to find the organization's ingest URL and secret, the exact webhook configuration steps in each provider's UI, and (for Opsgenie) a note on its 2027-04-05 end-of-life.
- **FR-009**: The documentation from FR-008 MUST be validated by actually following it against a running environment (dev or local) and confirming a test alert opens or attaches an incident end-to-end.
- **FR-010**: This story MUST NOT alter the existing CloudWatch/Datadog ingest behavior on `POST /triggers` — their existing integration tests MUST continue to pass unmodified.

### Key Entities

This story adds no new persisted entities. It hardens and documents the ingest paths and (via #206/#207) the linkage entities those stories define between a provider-side alert identifier and a Landfall incident.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of the request classes named in FR-001 (valid, invalid-signature, replayed, unrecognized-shape) have a passing automated integration test for both PagerDuty and Opsgenie.
- **SC-002**: Zero database calls are observed for a rejected request that fails on a pre-database check, verified by an automated assertion (not manual inspection).
- **SC-003**: A person unfamiliar with the implementation can go from "I have a PagerDuty/Opsgenie account" to "a test alert appears as a Landfall incident" using only the written setup doc, with zero undocumented steps.
- **SC-004**: The existing CloudWatch and Datadog trigger-ingest integration tests pass with zero modification after this story lands.

## Assumptions

- Story #206 (PagerDuty Webhooks v3 inbound) and story #207 (Opsgenie action webhook inbound, already spec'd at `specs/052-opsgenie-webhook-ingest/`) supply the actual ingest endpoints, signature/secret verification primitives, and open-or-attach linkage this story tests and documents. This story does not itself introduce a new ingest route; if either sibling story's implementation lags behind this one at planning time, the planning artifacts here still stand — the tasks that depend on the concrete guard/controller code are sequenced after those stories' own implementation tasks.
- "Replay" in this story means an application-level redelivery of the identical (or near-identical, provider-retried) webhook body — not a cryptographic replay-window attack requiring nonce tracking; providers redeliver on timeout as a matter of normal operation, so idempotent handling of that case is the load-bearing requirement, not defending against a sophisticated forged-timestamp replay.
- The cost-ascending ordering and oracle-free rejection posture are drawn directly from feature 040's `SnsSignatureGuard` (`apps/core-api/src/selfmon/sns-signature.guard.ts`) as the established in-repo pattern for a public, credential-bearing ingest endpoint; this story reuses that pattern's shape rather than inventing a new one.
- Documentation lands as a markdown doc in the repo (mirroring how other integration setup docs are written), not a new in-app UI surface — no new UI is implied by FR-008.
