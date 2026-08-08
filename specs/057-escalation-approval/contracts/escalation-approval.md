# Contract: Standing Pre-Approval for Automated Escalation Pages

## Admin endpoints (new — `apps/core-api/src/oncall/escalation-approval.controller.ts`)

Mirrors `apps/core-api/src/oncall/oncall-egress.controller.ts` / story #210's `escalation-config.controller.ts` (`SessionAuthGuard` + `PoliciesGuard` + `RequirePermission('admin', ...)`, audited by the existing `AuditInterceptor`).

### `GET /o/:slug/oncall/escalation-approval`

Returns the org's current approval state (no secret involved).

```jsonc
// 200 OK — valid
{ "status": "approved", "approvedPolicyVersion": "2026-08-08T12:00:00.000Z", "grantedBy": "u_123", "grantedAt": "2026-08-08T12:00:00.000Z" }

// 200 OK — never granted / revoked / invalidated by edit
{ "status": "not-approved" }
```

### `POST /o/:slug/oncall/escalation-approval/grant`

```jsonc
// 200 OK
{ "status": "approved", "approvedPolicyVersion": "2026-08-08T12:00:00.000Z", "grantedBy": "u_123", "grantedAt": "2026-08-08T12:00:00.000Z" }

// 422 — no escalation policy configured for this org (FR-005)
{ "error": "no-escalation-policy-configured" }
```

### `POST /o/:slug/oncall/escalation-approval/revoke`

```jsonc
// 200 OK — real revocation
{ "status": "not-approved", "revoked": true }

// 200 OK — no-op (was already not approved) — same response shape, no error (FR-012)
{ "status": "not-approved", "revoked": false }
```

## Internal port: `StandingApprovalPort` (implements the shape story #210 already documented)

This feature provides the real implementation of the port sibling story #210's `contracts/escalation-timer.md` already specifies — no shape change from what #210 documented:

```ts
interface StandingApprovalPort {
  getValidApproval(tenantId: string): Promise<{ version: string | number } | null>;
}
```

`escalation-approval.service.ts`'s `getValidApproval` implements this exactly (data-model.md). Story #210's task #489 ("Swap `StandingApprovalPort` binding to the real, story-#211-backed implementation") is closed by this feature's `oncall.module.ts` change — no code in `libs/oncall/src/escalation-sweep.ts` or `escalation-sweep.service.ts` (story #210) needs to change; only the DI binding does.

## Audit entries

Two distinguishable action types, both carrying `{ actor, tenantId, timestamp, outcome }` per the existing global audit shape:

- `oncall.escalation-approval.granted` — `outcome: { approvedPolicyVersion }`
- `oncall.escalation-approval.revoked` — `outcome: { revoked: true }` for a real revocation, `outcome: { revoked: false }` for a no-op (FR-012's distinguishability requirement)

These are audit-log action names, not incident-timeline event types (spec Assumptions — this is administrative configuration, not an incident-scoped fact).

## No public/external contract

Like story #210, this feature adds no externally-reachable webhook or third-party-facing surface — only the admin endpoints above, gated the same way every other admin on-call setting already is.
