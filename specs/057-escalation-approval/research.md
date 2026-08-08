# Phase 0 Research: Standing Pre-Approval for Automated Escalation Pages

## R1 — Policy versioning mechanism (FR-006/FR-007/FR-008)

**Decision**: Use story #210's `OnCallEscalationConfig.updatedAt` timestamp, serialized to an ISO-8601 string, as the policy's version identifier. `policyVersionOf(config) = config.updatedAt.toISOString()`. No new column is added to `OnCallEscalationConfig`.

**Rationale**: `updatedAt` already changes on every edit to that row (it's a standard Prisma-managed timestamp column, present on every model in this schema by convention) and is already unique-enough per edit for this purpose — two edits happening at the exact same millisecond is not a realistic concern for an admin-driven config change. Reusing it avoids modifying story #210's schema at all (this feature only reads that table), which keeps the two features' migrations independent aside from ordering. Directly satisfies FR-008 (revert-to-identical-value still counts as a new version, since a fresh write always produces a new `updatedAt` even if every other field returns to a prior value).

**Alternatives considered**:
- *A monotonic integer counter column added to `OnCallEscalationConfig`* — rejected: requires modifying story #210's already-planned schema (a cross-story edit this feature would need to coordinate), for no behavioral benefit over the timestamp approach.
- *A content hash of the config's fields* — rejected: more code (a canonical serialization + hash function) for a property (`updatedAt` changes on every write) the database already gives for free; a hash would also need to be told to change on a re-save of identical content to satisfy FR-008, so it doesn't even simplify that requirement.

## R2 — Storage shape for the approval record

**Decision**: A single `OnCallEscalationApproval` row per organization (`@@unique([tenantId])`), holding the current approval state directly — `approvedPolicyVersion`, `grantedBy`, `grantedAt`, and a nullable `revokedAt`. A row with `revokedAt IS NULL` and `approvedPolicyVersion` matching the config's current `updatedAt` is "valid"; anything else (row absent, `revokedAt` set, or version mismatch) is "not valid."

**Rationale**: The spec's own Assumptions section states "at most one currently-valid approval per organization at any time" — a single mutable row (not an event-sourced append-only history) matches that shape directly and matches the precedent of `oncall-egress`'s and #210's own `OnCallEscalationConfig`'s "current settings, admin-editable" tables. The *history* of grants/revokes lives in the audit trail (FR-003), not in this table — this table is current-state only, exactly mirroring how `OnCallEscalationConfig` itself is current-state-only with history in the audit log.

**Alternatives considered**:
- *An append-only `OnCallEscalationApproval` history table, "current" derived by querying the latest row* — rejected: adds a query-time "find the latest" step for every validity check (a hot path called on every sweep tick per outstanding round) for no benefit the audit trail doesn't already provide; Principle IV's event-sourcing mandate applies to the *incident* timeline, not to every piece of admin configuration state — `oncall-egress`, `guestJoinEnabled`, and #210's own config table are all precedent for plain current-state rows backed by the audit trail for history.

## R3 — Concurrency (FR-013)

**Decision**: Grant/revoke both perform a single `UPSERT`/conditional `UPDATE` inside `withTenant`'s transaction, keyed on `tenantId` — Postgres's row-level locking on the unique `tenantId` key serializes concurrent grant/revoke/policy-edit-triggered-invalidation against the same organization automatically. No application-level locking is introduced.

**Rationale**: This is the same concurrency posture every other single-row-per-tenant admin config table in this codebase already relies on (`OnCallEscalationConfig` itself, `integration_configs`); Postgres already provides the coherence guarantee FR-013 asks for as long as the write is a single statement against the unique-keyed row, which it is here.

**Alternatives considered**: An explicit application-level mutex/lock — rejected as unjustified additional complexity; the database already serializes concurrent writers to the same row.

## R4 — Where policy-edit invalidation actually happens

**Decision**: Invalidation is **not** a background job reacting to a policy-changed event — it is implicit in the validity check itself (R2's comparison: does the stored `approvedPolicyVersion` match the config's *current* `updatedAt`?). There is nothing to "notice" or sweep; a stale approval simply stops matching the moment the config's `updatedAt` changes, on the very next read.

**Rationale**: This is simpler and more correct than an active invalidation mechanism — an active job could have a lag window (violating FR-007's "MUST invalidate ... automatically, without requiring a separate admin action to notice the change," which a delayed reconciliation sweep would technically satisfy but with an avoidable gap); a comparison-on-read has zero such window, satisfying SC-005's "no observable propagation delay" for revocation and, by the same mechanism, for edit-triggered invalidation.

**Alternatives considered**: A trigger or application hook on `OnCallEscalationConfig` writes that actively deletes/marks any dependent approval — rejected: adds a cross-table side effect to story #210's own config-write path (a change to code this feature does not own) for a correctness property the read-side comparison already provides for free.
