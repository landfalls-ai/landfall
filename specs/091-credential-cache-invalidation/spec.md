# Feature Specification: Invalidate the resolved-credential cache on save and on remove

**Feature Branch**: `091-credential-cache-invalidation`
**Created**: 2026-08-10
**Status**: Draft
**Input**: User description: "Invalidate the resolved-credential cache on save and on remove (GitHub issue #308, epic #307). As an administrator who has just revoked a compromised integration connection, I want the next read to stop using it immediately, so that revocation is an action I take rather than a timer I wait out."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Revoking a connection stops it from being used immediately (Priority: P1)

An administrator discovers that a connected integration's credential has been compromised and removes the connection. They need the very next attempt to use that credential — anywhere in the system — to fail, not to keep working for up to a minute on borrowed time.

**Why this priority**: This is the entire point of the story. A revocation that takes effect on a timer rather than as an action is not really a revocation — it is a promise that comes true later, which is the wrong shape for a security control.

**Independent Test**: Can be fully tested by resolving a connection's credentials (so a resolution is cached), removing the connection, and immediately — with no waiting — resolving again: the second resolution must refuse, not reuse the cached success.

**Acceptance Scenarios**:

1. **Given** a connection has been resolved and its resolution is cached, **When** an administrator removes that connection, **Then** the very next resolution attempt for it refuses, with no delay.
2. **Given** the same connection was previously requested both by name and without naming a connection, **When** it is removed, **Then** neither form of the cached resolution is reused afterward.
3. **Given** an organization has exactly one connection configured for a capability, **When** that connection is removed, **Then** that capability stops being listed as available to that organization in the same request cycle, not up to a minute later.

---

### User Story 2 - A newly configured or rotated credential takes effect immediately (Priority: P1)

An administrator finishes connecting a new integration, or rotates an existing one's credential after a previous attempt was refused (or after intentionally replacing it), and expects the very next use to reflect what they just did — not a stale "not configured" answer or the old credential.

**Why this priority**: Equal in importance to User Story 1 — both are the same underlying defect (a write that does not tell the read side anything changed) observed from opposite directions. A completed setup wizard that still reports "not connected" for up to a minute erodes trust in the product exactly as much as a revocation that doesn't take.

**Independent Test**: Can be fully tested by resolving an unconfigured connection (caching a refusal), configuring it, and immediately resolving again: the result must reflect the new configuration, not the cached refusal. Separately, resolving a configured connection, replacing its credential, and immediately resolving again must yield the new credential.

**Acceptance Scenarios**:

1. **Given** a capability was resolved before it was configured (and that refusal is cached), **When** an administrator configures it, **Then** the very next resolution attempt succeeds, with no delay.
2. **Given** a connection's credential is rotated (replaced with a different value), **When** an administrator saves the new credential, **Then** the very next resolution attempt uses the new credential, with no delay.

---

### User Story 3 - Revoking one organization's connection never disturbs another organization (Priority: P1)

A platform operator needs assurance that fixing "revocation is slow" cannot be achieved by the cheaper, wrong shortcut of clearing everyone's cached state at once — which would turn one organization's routine credential change into a burst of re-authentication work for every other organization on the platform at the same moment.

**Why this priority**: This is the safety rail on User Stories 1 and 2. Both could be satisfied by a global flush, which is exactly the outcome this story must NOT produce — a shared-tenancy platform where one customer's action measurably affects every other customer's cost and latency is a regression, not a fix.

**Independent Test**: Can be fully tested by caching resolutions for two different organizations, removing one organization's connection, and confirming the other organization's cached resolution is untouched — verified by observing that the second organization's next read does not re-read its underlying configuration, not merely by it still returning the same answer (which a global flush would also produce).

**Acceptance Scenarios**:

1. **Given** two organizations each have a cached resolution for the same kind of connection, **When** one organization's connection is removed, **Then** the other organization's cached resolution is left in place and is not re-derived on its next read.

---

### User Story 4 - Revoking a Slack or PagerDuty connection stops its webhook signature from validating immediately (Priority: P1, added 2026-09-11)

An administrator revokes or rotates the signing secret backing an inbound Slack or PagerDuty
webhook. They need the very next delivery signed with the old secret to be refused, not accepted
for up to a minute on borrowed time — the identical concern as User Story 1, on a different pair of
caches discovered during this story's own senior design review (research.md R7).

**Why this priority**: Same reasoning as User Story 1 — a signing-secret cache that authenticates
inbound, unauthenticated-until-verified webhook deliveries is a security control, and this story's
own review found it shares the exact defect this story exists to fix, fed by the exact same writes.

**Independent Test**: Configure a Slack (or PagerDuty) connection with a signing secret, trigger a
webhook delivery so the secret is cached, remove or rotate the connection, and immediately — with no
waiting — trigger another delivery signed with the old secret: it must be refused, not accepted.

**Acceptance Scenarios**:

1. **Given** a Slack connection's signing secret is cached, **When** an administrator removes or
   rotates that connection, **Then** the very next webhook delivery signed with the old secret is
   refused, with no delay.
2. **Given** a PagerDuty connection's signing secret is cached, **When** an administrator removes or
   rotates that connection, **Then** the very next webhook delivery signed with the old secret is
   refused, with no delay.

---

### Edge Cases

- Revoking a connection that was never resolved (nothing cached for it) must be a harmless no-op — there is nothing to invalidate, and the removal itself must not fail because of that.
- If the step that would clear cached state itself fails for some reason, the underlying save or removal that already succeeded must not be rolled back or reported as failed — the credential change is real either way, and the cached-state clearing is a best-effort accompaniment to it, with the existing time-based expiry acting as the ultimate backstop.
- A capability check that aggregates across an organization's several connections of the same kind must also reflect a single connection's change immediately, not only the specific connection that changed.
- This story is explicitly scoped to a single running instance of the service. When the product runs as more than one instance, an instance other than the one that handled the revocation may continue serving a cached answer until its own timer expires — that is a known, separately-tracked follow-on concern, not a defect in this story.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Removing a connection MUST cause the very next credential-resolution attempt for that same connection to refuse, without waiting for any expiry.
- **FR-002**: Saving a connection (whether newly configuring it or replacing its credential) MUST cause the very next credential-resolution attempt for that connection to reflect the change, without waiting for any expiry.
- **FR-003**: The invalidation triggered by a save or a removal MUST be scoped to the specific organization and the specific connection affected — no other organization's cached state may be disturbed by it.
- **FR-004**: A connection's cached resolution MUST be cleared under every form it could have been cached — both a request that named this specific connection and a request that did not name one, when only this connection was eligible to answer it.
- **FR-005**: Every kind of cached, per-organization derived state that could go stale as a result of a save or removal MUST be covered by the invalidation — not only the most obvious one. (Concretely, at the time of this specification three such kinds of cached state exist for the affected surface: individual connection resolutions, an organization's list of which capabilities are currently usable, and an organization's list of which connections are currently configured — all three MUST be covered; if a future change to the underlying system introduces a fourth kind of cached, per-organization derived state fed by the same save/remove events, closing that gap is separately tracked, not silently assumed to already be covered.)
- **FR-006**: A failure while attempting to invalidate cached state MUST NOT cause the triggering save or removal to fail or be rolled back — the underlying credential change must still take effect durably. The invalidation attempt and its outcome (including a failure) MUST be recorded somewhere an operator can find it.
- **FR-007**: This story MUST NOT change how long a resolution normally remains cached in the absence of a save or removal — the existing expiry window is unaffected, and continues to serve as the safety-net upper bound in every scenario invalidation does not (or cannot) reach.
- **FR-008**: Introducing this capability MUST NOT create a circular dependency between the module that persists connections and the module that resolves and caches credentials.
- **FR-009**: This story is scoped to a single running instance of the service; ensuring the same immediacy across multiple simultaneously running instances is explicitly out of scope and tracked separately.
- **FR-010**: Any documentation that already promises immediate fail-closed behavior after a removal MUST be verified true by this change, or corrected to accurately state what still remains a known gap.
- **FR-011** (added 2026-09-11, senior design review M2): The Slack and PagerDuty inbound-webhook signing-secret caches (`SlackWebhookSecrets`/`PagerDutyWebhookSecrets`) — a distinct pair of per-tenant, 60-second-TTL, in-process caches fed by the identical connection-save/-remove events this story already covers, each already carrying an unused `invalidate(tenantId)` method — MUST be invalidated by the same mechanism. This is the identical defect class this story exists to close (a revoked/rotated signing secret otherwise keeps authenticating inbound webhook deliveries for up to 60 seconds), discovered by name during this story's own senior design review rather than named in the originating issue; closing it here rather than deferring it avoids shipping a story titled "credential cache invalidation" with two known instances of exactly that bug left unfixed on the same write path. See research.md R7.

### Key Entities

- **Cached credential resolution**: The per-organization, per-connection outcome of resolving a connection's usable credential — either a success (holding a constructed, usable client) or a refusal with a reason — held temporarily so repeated requests do not each re-derive it from scratch.
- **Cached capability listing**: A per-organization summary of which kinds of connections currently resolve successfully at all, without naming a specific connection.
- **Cached connection listing**: A per-organization summary of which individual connections are currently configured, across every kind.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: After a connection is removed, 100% of credential-resolution attempts for it made afterward — with no waiting period — receive a refusal rather than a stale success.
- **SC-002**: After a connection is saved (newly configured or rotated), 100% of credential-resolution attempts for it made afterward — with no waiting period — receive an outcome reflecting the new state.
- **SC-003**: A save or removal in one organization measurably affects only that organization's cached state — a second organization's cached state is provably untouched (its next read does not re-derive from the underlying configuration), verified for 100% of tested cross-organization scenarios.
- **SC-004**: Zero regressions — every existing automated check covering credential resolution and connection management continues to pass, or any change to an existing check is explained.
- **SC-005**: A save or removal whose accompanying cache-clearing step fails still results in the underlying credential change taking effect durably, in 100% of tested failure-injection scenarios.

## Assumptions

- "The next read" in every scenario above means the very next attempt with no artificial delay and no advancement of the clock — this specification's tests are written to prove immediacy structurally, not merely to observe that a long-enough wait eventually shows the right answer (which the pre-existing expiry window already guarantees today).
- The three kinds of cached, per-organization derived state named in FR-005 are the complete set that exists in the system today for this surface, verified by reading the current implementation rather than assumed from the originating request, which named only two.
- This story completes a mechanism (invalidation) whose hook already exists in the system today with no production caller — it gives that hook a real, production trigger rather than inventing a new caching or invalidation model from scratch.
- Multi-instance propagation (making the same immediacy true when the product runs as more than one simultaneous instance) is a distinct, separately scoped follow-on story and is explicitly not delivered here; this story is complete and correct for a single running instance.
- No new externally-facing integration, provider, or credential type is introduced by this story — it changes only how promptly an existing, already-shipped credential-resolution mechanism reflects a change, so no new customer-facing setup documentation is implicated.
