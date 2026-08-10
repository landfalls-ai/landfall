# Feature Specification: Propagate credential invalidation to every replica

**Feature Branch**: `093-credential-invalidation-fanout`
**Created**: 2026-08-10
**Status**: Draft
**Input**: User description: "Propagate credential invalidation to every replica, carrying a key and never a credential (GitHub issue #309, epic #307). As an administrator revoking a connection on a horizontally-scaled deployment, I want every replica to drop that credential, so that revocation does not depend on which replica happened to serve my request."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A revocation reaches a replica that never served the request (Priority: P1)

An administrator removes a compromised integration connection. The request that performed the removal was served by one particular replica, but the organization's next credential read may land on any replica behind the load balancer — including one that has its own independently warmed, still-valid-by-its-own-clock cached resolution for that exact connection. That replica must also fail closed, immediately, not merely when its own 60-second timer eventually lapses.

**Why this priority**: This is the entire point of the story — the whole epic (#307) exists because story #308 (`specs/091-credential-cache-invalidation/`) is provably correct on one instance and provably insufficient on more than one. Without this story, revocation's real-world latency is bounded not by the fix, but by whichever replica's cache happens to be freshest.

**Independent Test**: Can be fully tested with two application instances sharing one Redis: warm a cached resolution for a connection on instance B (the "silent" replica, which never handles the removal request), remove the connection via instance A, and immediately — with no clock advance — attempt a resolution on instance B: it must refuse.

**Acceptance Scenarios**:

1. **Given** two replicas share one Redis and one has a warm cached resolution for a connection, **When** an administrator removes that connection via the other replica, **Then** the replica that never served the removal fails closed on its very next read for that connection.
2. **Given** the same setup, **When** an administrator instead saves a new or rotated credential via one replica, **Then** the other replica's next read reflects the new credential, not a stale refusal or the old credential.
3. **Given** a Redis outage or partition prevents the fan-out signal from being delivered, **When** a replica other than the one that served the write is read afterward, **Then** it still refuses (or reflects the change) within the pre-existing 60-second expiry window — never later than that, and the write on the originating replica still succeeds.

---

### User Story 2 - The signal itself can never leak a credential (Priority: P1)

A platform operator needs assurance that closing the multi-replica gap cannot be achieved by the cheaper, wrong shortcut of putting the cached credential material itself into the shared Redis store — which story #308's own design explicitly rejected for the single-instance case and which this story must not reopen by a different door.

**Why this priority**: Equal in importance to User Story 1. A fan-out mechanism that "works" by leaking plaintext tenant cloud credentials into shared infrastructure is not a fix, it is a new, worse vulnerability wearing the shape of a fix.

**Independent Test**: Can be fully tested by capturing every payload published to the invalidation channel during a save and a removal, for connections configured with real-shaped secret values (an access key id, a secret access key, a session token, an API key), and asserting none of those values — or anything else beyond an organization and connection identifier — ever appears in a published payload.

**Acceptance Scenarios**:

1. **Given** a connection holding secret-shaped values is removed, **When** the invalidation signal is published, **Then** the payload contains only identifiers (never a credential, key, or token value).
2. **Given** the resolver's cache is inspected on any replica, **When** compared against what Redis carries, **Then** the resolver's cache continues to live only in that replica's own process memory — nothing credentialed is ever written to or read from Redis.

---

### User Story 3 - One organization's revocation never disturbs another organization, on any replica (Priority: P1)

The safety rail from story #308 must hold across the fan-out too: fixing "a silent replica keeps serving a stale answer" must not be achievable by the cheaper, wrong shortcut of every replica flushing its entire cache on any signal — which would turn one organization's routine credential change into a platform-wide cache stampede felt by every other customer, on every replica, at the same moment.

**Why this priority**: Same class of regression risk as story #308's own User Story 3, now multiplied by the number of replicas a naive "just clear everything" implementation would touch.

**Independent Test**: Can be fully tested by warming cached resolutions for two different organizations on a replica that never handles either organization's write, removing one organization's connection on a different replica, and confirming — on the replica that received the fan-out signal — that only the affected organization's cached entry is gone and the other organization's is provably left in place (its next read does not re-derive from the underlying store).

**Acceptance Scenarios**:

1. **Given** a replica holds cached resolutions for two organizations, **When** one organization's connection is removed on a different replica, **Then** the receiving replica drops only the affected organization's cached state and leaves the other organization's untouched.
2. **Given** the replica that published the signal also happens to be subscribed to it (self-delivery), **When** it processes its own message, **Then** the result is a harmless no-op — not a duplicate flush, not an error.
3. **Given** a malformed, incomplete, or otherwise untrustworthy-looking message arrives on the channel, **When** a replica receives it, **Then** the replica drops that message and logs it, and specifically does not fall back to clearing all cached state as a "safe" default.

---

### Edge Cases

- A revocation for a connection nothing on the receiving replica ever cached is a harmless no-op on that replica — there is nothing to drop, and processing the signal must not error.
- A replica that is offline, restarting, or network-partitioned at the moment a signal is published simply misses it; when it comes back, it is not "caught up" retroactively — it is bounded by the same pre-existing expiry window story #308 already relies on as the ultimate backstop, so a missed signal degrades to today's behavior rather than to an unbounded one.
- Publishing the signal must never block, delay, or be able to fail the underlying save or removal that triggered it — the credential change is durable regardless of whether the fan-out signal is ever delivered anywhere.
- A message that names a syntactically invalid organization or connection identifier is rejected using the same validation the system already applies to identifiers arriving over any other boundary (e.g. an HTTP request) — it is untrusted input the moment it crosses a channel shared with anything else that can publish to Redis.
- This story assumes story #308's local, single-instance invalidation exists and runs first on the replica that serves the write; this story is purely the additional, best-effort cross-replica fan-out layered on top of it — it does not replace or duplicate the local call.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: When a connection is saved or removed, the system MUST, in addition to the existing local (single-replica) invalidation, publish a fan-out signal identifying the affected organization and connection so that every other running replica can invalidate its own independently cached state for the same organization and connection.
- **FR-002**: A replica receiving a fan-out signal MUST drop every cached, per-organization derived entry the signal's organization+connection could have made stale — covering the same set of cached-state kinds story #308's own local invalidation covers (individual connection resolutions under every key variant they could be cached under, and the organization-level capability/connection listings), not a subset of them.
- **FR-003**: The fan-out signal's payload MUST carry only identifiers (an organization identifier and a connection/integration identifier) and MUST NOT be able to carry, directly or indirectly, any credential value, access key, secret value, session token, or other material that would let a recipient reconstruct or reuse a credential from the signal alone.
- **FR-004**: The credential cache itself MUST remain exclusively in-process on every replica; no replica may populate, read, or reconstruct a cached credential resolution from anything received over the shared fan-out channel — the channel carries only the instruction "this may be stale," never an answer.
- **FR-005**: Publishing the fan-out signal MUST be best-effort: a failure to publish, or the shared channel being entirely unavailable, MUST NOT cause the triggering save or removal to fail, be delayed, or be rolled back.
- **FR-006**: A replica receiving its own previously published signal (self-delivery) MUST treat processing it as a safe no-op, whether or not its local state was already invalidated by the originating call.
- **FR-007**: A replica receiving a signal MUST treat the message as untrusted input: a malformed, incomplete, or otherwise invalid payload MUST be dropped and logged, and MUST NOT be treated as an instruction to clear more state than the specific organization+connection it (attempts to) name — in particular, an unparseable or invalid message MUST NOT trigger a global cache flush on that replica.
- **FR-008**: A fan-out signal MUST be scoped to exactly the organization and connection it names; delivering it MUST NOT disturb any other organization's cached state on any replica that receives it.
- **FR-009**: This story MUST NOT change the duration of the existing single-replica cache expiry window — that window remains the upper bound on how stale any replica's answer can be when the fan-out signal is delayed, dropped, or never delivered.
- **FR-010**: A replica MUST still invalidate its own local cache as story #308 already establishes, independent of and not contingent on that replica successfully publishing or receiving any fan-out signal — the fan-out is additive to the existing local behavior, not a replacement for it.
- **FR-011**: The mechanism used to carry the fan-out signal MUST be one already present in every deployment today; this story MUST NOT introduce a new infrastructure component, message broker, or shared data store to the deployment.

### Key Entities

- **Invalidation signal**: A small, ephemeral, best-effort message naming one organization and one connection/integration whose cached credential state may be stale — carries no credential material, is never persisted, and is not part of the incident event timeline.
- **Cached credential resolution** *(carried over from story #308, unchanged by this story)*: The per-organization, per-connection outcome of resolving a connection's usable credential, held in one replica's own process memory.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: After a connection is removed, 100% of credential-resolution attempts made afterward on any running replica — not only the one that served the removal, and with no waiting period — receive a refusal rather than a stale success.
- **SC-002**: After a connection is saved (newly configured or rotated), 100% of credential-resolution attempts made afterward on any running replica reflect the new state, with no waiting period.
- **SC-003**: Zero credential material of any kind is observed in the fan-out channel's traffic across all tested scenarios, including connections configured with realistic secret-shaped values.
- **SC-004**: A revocation or rotation of one organization's connection never alters another organization's cached state on any replica, verified across 100% of tested cross-organization, cross-replica scenarios.
- **SC-005**: When the fan-out channel is unavailable, 100% of tested scenarios still show every replica converging on the correct answer within the pre-existing single-replica expiry window, and the triggering write still succeeds.
- **SC-006**: Zero regressions — every existing automated check covering credential resolution, connection management, and realtime cross-replica behavior continues to pass, or any change to an existing check is explained.

## Assumptions

- Story #308 (`specs/091-credential-cache-invalidation/`, GitHub issue #308) lands first, or is planned/implemented alongside this story against the same design: this story's local-invalidation behavior on the originating replica is story #308's, unmodified, and this story adds only the cross-replica fan-out on top of it.
- "Already-adopted" pub/sub infrastructure refers to the Redis (Valkey) instance every deployment already runs for Socket.IO cross-replica realtime fan-out; this story's shared channel rides that same Redis instance rather than introducing a second message broker.
- Best-effort, at-most-once delivery (no replay, no delivery guarantee) is an accepted property of the fan-out signal, not a defect — the pre-existing single-replica expiry window is the correctness backstop for whatever the signal itself does not (or cannot) reach in time.
- No new externally-facing integration, provider, or credential type is introduced by this story — it changes only how promptly an already-shipped, already-correct-on-one-instance invalidation mechanism reaches every replica, so no new customer-facing setup documentation is implicated.
- "Every replica" in this story's scope means every running instance of the same backend service that hosts `TenantCredentialResolver`; it does not imply or require any change to how many replicas are deployed or how they are load-balanced.
