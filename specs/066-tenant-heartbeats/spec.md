# Feature Specification: Heartbeat Registration + Ping Endpoint

**Feature Branch**: `066-tenant-heartbeats`
**Created**: 2026-08-08
**Status**: Draft
**Input**: GitHub Story landfalls-ai/landfall#224, "Heartbeat registration + ping endpoint" (part of Epic #199, P1-6 · Tenant heartbeats — dead-man's switch as a product feature)

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An administrator registers a heartbeat for a scheduled job (Priority: P1)

**As an** organization administrator, **I want** to register a named heartbeat with an expected ping interval and grace period, **so that** a scheduled job, cron, or batch process outside Landfall can be watched for silence — the classic "dead-man's switch" pattern.

**Why this priority**: Without a registered heartbeat there is nothing to ping and nothing for the (separate, sibling-story) silence sweep to watch. This is the entry point for the whole epic.

**Independent Test**: As an admin, create a heartbeat with a name, an expected interval, and a grace period; verify it appears in the tenant's heartbeat list with those exact values and no ping recorded yet — fully testable without any ping ever being sent.

**Acceptance Scenarios**:

1. **Given** an authenticated organization admin, **When** they register a heartbeat with a name, expected interval, and grace period, **Then** the heartbeat is created and is visible in that tenant's heartbeat list.
2. **Given** an existing heartbeat name for a tenant, **When** an admin attempts to register another heartbeat with the same name for the same tenant, **Then** the registration is rejected (names are unique per tenant) rather than silently creating a duplicate or overwriting the existing one.
3. **Given** a non-admin member of the tenant, **When** they attempt to register, update, or delete a heartbeat, **Then** the request is rejected — heartbeat configuration is admin-gated.
4. **Given** an admin of organization A, **When** they attempt to read, update, or delete a heartbeat belonging to organization B, **Then** the request is rejected exactly as if the heartbeat did not exist (no cross-tenant visibility).

---

### User Story 2 - A scheduled job pings its heartbeat (Priority: P1)

**As an** external scheduled job (cron, batch pipeline, backup script), **I want** to notify Landfall each time I run successfully, **so that** Landfall has an up-to-date record of my last-seen time without needing to authenticate as a human.

**Why this priority**: The ping is the entire point of a heartbeat — a registered heartbeat that can never be pinged is inert. Equal priority to User Story 1 since neither delivers value alone.

**Independent Test**: Register a heartbeat, then send a ping with the correct ingest token; verify the heartbeat's last-seen timestamp updates to (approximately) the time of the ping — fully testable without the silence-detection sweep (a separate, sibling story) existing yet.

**Acceptance Scenarios**:

1. **Given** a registered heartbeat and a valid ingest token for that tenant, **When** a ping is sent to that heartbeat's ping endpoint, **Then** the heartbeat's last-seen timestamp is updated to reflect the ping.
2. **Given** an invalid, missing, or wrong-tenant ingest token, **When** a ping is attempted, **Then** the request is rejected before any heartbeat state is read or written, with a response that does not reveal whether the heartbeat name exists.
3. **Given** a ping for a heartbeat name that does not exist for the authenticated tenant, **When** the ping is sent, **Then** the request is rejected the same way an authentication failure is rejected (no oracle for which heartbeat names exist).
4. **Given** a burst of many pings sent in rapid succession for the same heartbeat (e.g., a misconfigured retry loop), **When** they arrive, **Then** the system remains responsive and does not record unbounded per-ping history — only the current last-seen state is retained, updated idempotently.

---

### Edge Cases

- What happens when an admin tries to register a heartbeat with an invalid interval or grace period (e.g., zero, negative, or absurdly large)? Registration is rejected with a clear reason rather than silently clamped or accepted as-is.
- What happens when an admin deletes a heartbeat that has an active last-seen record? The heartbeat and its last-seen state are both removed; a later ping to that now-deleted name is treated the same as a ping to a heartbeat name that never existed (rejected, no oracle).
- What happens when the same heartbeat is pinged concurrently from two sources at nearly the same moment? Both pings succeed; the recorded last-seen time reflects whichever ping's update lands, with no error surfaced to either caller and no corrupted state.
- What happens when a ping arrives for a tenant whose ingest token was recently rotated? The old token is rejected exactly like any other invalid token — no grace window for a stale token.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST allow an organization admin to register a named heartbeat with an expected ping interval and a grace period.
- **FR-002**: Heartbeat names MUST be unique within a tenant; registering a duplicate name for the same tenant MUST be rejected.
- **FR-003**: The system MUST allow an organization admin to list, update, and delete heartbeats belonging to their own tenant.
- **FR-004**: Heartbeat registration, update, and deletion MUST be restricted to organization admins; a non-admin member's attempt MUST be rejected.
- **FR-005**: A heartbeat belonging to one tenant MUST NOT be readable, updatable, or deletable by a different tenant's admin — a cross-tenant attempt MUST be rejected identically to a not-found case (no existence oracle).
- **FR-006**: The system MUST provide a ping endpoint, scoped to one tenant and one heartbeat name, that records the current time as that heartbeat's last-seen time.
- **FR-007**: The ping endpoint MUST be authenticated using the same ingest-token posture already used by the trigger-ingest endpoint (`POST /triggers`) — a per-tenant bearer token, not a human session.
- **FR-008**: A ping presenting an invalid, missing, or wrong-tenant token MUST be rejected before any heartbeat-specific data is read, and MUST NOT reveal whether the named heartbeat exists.
- **FR-009**: A ping for a heartbeat name that does not exist for the authenticated tenant MUST be rejected using a response indistinguishable from an authentication failure (no enumeration oracle for heartbeat names).
- **FR-010**: Repeated pings for the same heartbeat MUST be idempotent in effect — each ping updates the same single last-seen record; the system MUST NOT accumulate a separate record per ping.
- **FR-011**: The ping endpoint MUST be rate-limited and MUST perform its cheapest rejection checks first, so that a flood of invalid or excessive ping attempts cannot impose unbounded cost.
- **FR-012**: Registration MUST reject an invalid expected interval or grace period (e.g., non-positive values) rather than accepting and silently misbehaving later.
- **FR-013** *(added 2026-09-11, senior design review S10)*: The system MUST publish a public docs-site setup guide (`apps/docs`) for this feature, covering: the ping URL shape (`POST /o/:slug/heartbeats/:name/ping`), the `Authorization: Bearer <ingest token>` header the caller presents, and how to register a heartbeat (name, expected interval, grace period) before a scheduled job can ping it — with the standard docs-site pattern (page component + route + `nav.ts` entry + `DocsIndex` card) and screenshots of the registration flow, matching the constitution's binding integration Definition-of-Done, item 1. This item is required for this story specifically because it is the externally-facing half of the epic: an admin must be able to self-serve configuring their own scheduled job against this endpoint without reading source code.

### Key Entities

- **Heartbeat**: A tenant-scoped, admin-configured registration — name (unique per tenant), expected interval, grace period, and its current last-seen time (null until first pinged). Not an event-sourced timeline entity; this is ordinary tenant-scoped configuration + state, analogous to an integration connection (feature 041/046), not an incident.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An admin can register a heartbeat and see it listed within the same request/response cycle — no propagation delay.
- **SC-002**: A valid ping updates the heartbeat's last-seen time in a way immediately visible to a subsequent list/read call.
- **SC-003**: An invalid ping (bad token, wrong tenant, or unknown heartbeat name) always returns a response indistinguishable across all three failure reasons — verified structurally, not just by example.
- **SC-004**: A sustained flood of ping attempts against one endpoint does not degrade response time for other tenants' legitimate traffic (rate-limited, cheap-rejection-first).
- **SC-005**: 100% of heartbeat configuration actions (register/update/delete) are rejected for a non-admin or cross-tenant caller.

## Assumptions

- This story delivers registration + ping recording only. The silence-detection sweep that opens an incident when a heartbeat goes quiet, and the recovery event when it resumes, are explicitly the scope of the sibling story #226 ("Heartbeat sweep: silence opens an incident, recovery appends") and are NOT implemented here — this story's "done" is a correctly recorded last-seen time, nothing more.
- The ping endpoint's authentication reuses the existing per-tenant ingest-token concept (`Organization.triggerIngestTokenHash`, `POST /triggers`'s `IngestTokenGuard`) rather than minting a new, heartbeat-specific token family — consistent with the epic's own stated design ("same ingest-token posture as `POST /triggers`"). Because the ping route is tenant-scoped in its path (`/o/:slug/heartbeats/:name/ping`), unlike `POST /triggers` (which has no slug and derives the tenant from the token alone), the guard is adapted to verify the presented token against the specific tenant named in the path rather than to discover the tenant from the token.
- A heartbeat's state (last-seen time) is ordinary mutable tenant configuration, not an event-sourced incident timeline entry — recording a ping is explicitly required (FR-010, spec User Story 2 Scenario 4) to avoid unbounded per-ping history, which an event-sourced approach would otherwise accumulate.
- "Rate-limited" reuses the existing `@nestjs/throttler` mechanism already used elsewhere in the codebase (e.g., the trigger-ingest surface), not a new rate-limiting component.
- No new npm dependency and no new external system are introduced; this is ordinary Prisma-modeled tenant data plus a NestJS controller/service, consistent with every other tenant-scoped feature in the codebase.
