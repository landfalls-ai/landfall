# Contract: Escalation Timer

## Admin config endpoints (new — `apps/core-api/src/oncall/escalation-config.controller.ts`)

Mirrors the shape of `apps/core-api/src/oncall/oncall-egress.controller.ts` (admin-only, `PoliciesGuard` + `RequirePermission('admin', ...)`, audited by the global `AuditInterceptor`).

### `GET /o/:slug/oncall/escalation-config`

Returns the organization's current escalation configuration (no secret — this is not a credential).

```jsonc
// 200 OK
{
  "timeoutMinutes": 5,
  "fallbackResponders": [
    { "responderId": "r_123", "displayName": "Jordan Ellis", "contactRef": "slack:jordan" }
  ]
}
```

If no row exists yet (org never configured this), the response reflects the documented default (`timeoutMinutes: 5`, `fallbackResponders: []`) rather than a 404 — consistent with FR-001's "documented default when an org has not configured one."

### `PUT /o/:slug/oncall/escalation-config`

```jsonc
// Request
{
  "timeoutMinutes": 3,
  "fallbackResponders": [
    { "responderId": "r_123", "displayName": "Jordan Ellis", "contactRef": "slack:jordan" },
    { "responderId": "r_456", "displayName": "Sam Okafor", "contactRef": "slack:sam" }
  ]
}
```

- `timeoutMinutes <= 0` or non-integer → `400` (validation rule, data-model.md).
- Any `fallbackResponders` entry missing `responderId` → `400`.
- Success → `200` with the saved shape (same as GET). Audited (actor, old value, new value) by the existing global interceptor — no bespoke audit code in this feature.

## Internal port: standing-approval read (consumed from story #211)

This feature does not define this port's implementation — only the read shape it depends on (research.md R5). Documented here so #211's plan and this feature's plan agree on the boundary.

```ts
interface StandingApprovalPort {
  /** Does org `tenantId` currently have a valid standing approval for its
   * escalation policy? Returns null when none exists / has been revoked /
   * is invalidated by a since-edited policy (per #211's version-binding). */
  getValidApproval(tenantId: string): Promise<{ version: string | number } | null>;
}
```

## Internal port: PagerDuty escalation-policy read (consumed from story #212)

Documented here so #212's plan and this feature's plan agree on the boundary (research.md R6). This feature treats the output as opaque, already-normalized data — no PagerDuty API shape leaks into `libs/oncall`.

```ts
interface EscalationPolicyPort {
  /** Resolve the ordered escalation levels for the incident's service, or an
   * honest outcome distinguishing "no policy" from "lookup failed" (FR-006/FR-014). */
  resolvePolicy(tenantId: string, serviceRef: string): Promise<
    | { outcome: 'resolved'; policyRef: string; levels: OnCallResponder[] }
    | { outcome: 'not-configured' }
    | { outcome: 'lookup-failed'; detail: string }
  >;
}
```

## Timeline event contracts

See `data-model.md` for the full payload shapes of:
- `oncall.escalation.exhausted` (new event type)
- The `escalationLevel` / `chainRef` / `standingApprovalVersion` additive fields on the existing `comms.message.*` page draft/send events

Both are additive-only — no existing event payload shape loses or changes a field, so every existing consumer (room feed rendering, postmortem projection, the MCP brief) continues to work unmodified, consistent with how feature 048 and feature 055 each added fields/events without touching downstream consumers.

## No public/external contract

This feature adds no externally-reachable webhook or third-party-facing surface (unlike #206/#207/#412) — its only new HTTP surface is the admin config endpoint above, gated the same way every other admin on-call setting already is.
