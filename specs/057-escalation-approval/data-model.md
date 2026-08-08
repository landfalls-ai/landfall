# Phase 1 Data Model: Standing Pre-Approval for Automated Escalation Pages

## Persisted entities

### `OnCallEscalationApproval` (new Prisma model, new migration `00NN_oncall_escalation_approval`)

Tenant-scoped, `FORCE ROW LEVEL SECURITY`, at most one row per organization (current-state table, not history — see research.md R2).

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @default(uuid())` | |
| `tenantId` | `String` | FK to `Organization.id`; RLS partition key, same convention as `OnCallEscalationConfig` (story #210). |
| `approvedPolicyVersion` | `String` | The `OnCallEscalationConfig.updatedAt.toISOString()` value at grant time (research.md R1). |
| `grantedBy` | `String` | The approving admin's user id. |
| `grantedAt` | `DateTime` | |
| `revokedBy` | `String?` | Nullable — set only if explicitly revoked. |
| `revokedAt` | `DateTime?` | Nullable. `revokedAt IS NOT NULL` ⇒ invalid regardless of `approvedPolicyVersion` (FR-002). |

Constraints: `@@unique([tenantId])`. Validity (derived, never stored as a boolean column — avoids a second source of truth that could drift):

```
valid = row exists
        AND row.revokedAt IS NULL
        AND row.approvedPolicyVersion === currentConfig.updatedAt.toISOString()
```

**Why one mutable row, not an append-only table**: see research.md R2 — history lives in the audit trail (FR-003), this table is current-state only, matching `OnCallEscalationConfig`'s and `oncall-egress`'s own shape.

### No changes to `OnCallEscalationConfig` (story #210)

This feature reads `OnCallEscalationConfig.updatedAt` but adds no column to it and performs no write to it. Grant/revoke operations here never touch story #210's table.

## In-memory / derived (not persisted) shapes

Defined in `libs/oncall/src/types.ts` (already extended by story #210 with `StandingApprovalPort`; unchanged here) and `libs/oncall/src/approval.ts` (new):

```ts
/** Pure — no I/O. Given the fetched approval row (or null) and the config's
 * current version string, decide validity (research.md R1/R2). */
function isApprovalValid(
  approval: { approvedPolicyVersion: string; revokedAt: Date | null } | null,
  currentPolicyVersion: string,
): boolean {
  if (!approval || approval.revokedAt) return false;
  return approval.approvedPolicyVersion === currentPolicyVersion;
}

/** Pure — derives the version identifier from a config row (research.md R1). */
function policyVersionOf(config: { updatedAt: Date }): string {
  return config.updatedAt.toISOString();
}
```

`escalation-approval.service.ts`'s `getValidApproval(tenantId)` — the real implementation of story #210's `StandingApprovalPort` — is the only place these two pure functions are combined with an actual DB read:

```ts
async getValidApproval(tenantId: string): Promise<{ version: string } | null> {
  return withTenant(tenantId, async (tx) => {
    const [approval, config] = await Promise.all([
      tx.onCallEscalationApproval.findUnique({ where: { tenantId } }),
      tx.onCallEscalationConfig.findUnique({ where: { tenantId } }), // read-only; owned by #210
    ]);
    if (!config) return null; // FR-005's counterpart: nothing to be approved for
    const currentVersion = policyVersionOf(config);
    return isApprovalValid(approval, currentVersion) ? { version: currentVersion } : null;
  }).catch(() => null); // FR-011: fail closed on any error, never throw into the caller
}
```

## Validation rules (from Functional Requirements)

- Grant MUST reject (with a named reason) when `OnCallEscalationConfig` does not exist for the org (FR-005) — nothing to approve.
- Grant always writes the row's `approvedPolicyVersion` to the config's *current* `updatedAt` at grant time, `revokedAt: null`, regardless of any prior row state (an upsert, not an insert-only) — a fresh grant after a revoke or after an edit is the normal path back to valid.
- Revoke sets `revokedAt`/`revokedBy` on the existing row if one exists and `revokedAt IS NULL`; if the row doesn't exist or is already revoked, it is a no-op (FR-012) — distinguished from a real revocation in the audit entry (`outcome: 'no-op'` vs `outcome: 'revoked'`).
- `getValidApproval` MUST NOT throw to its caller under any internal error — always resolves `null` on failure (FR-011), matching story #210's `AlwaysRefuseApprovalPort` stub's fail-closed contract exactly, so swapping the DI binding never changes the failure-mode contract #210's sweep already depends on.
