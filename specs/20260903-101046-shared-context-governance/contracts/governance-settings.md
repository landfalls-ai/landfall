# Contract: Governance settings (organization)

## Storage
- `organizations.admission_policy` (existing JSONB, `schema.prisma:126`): migration `0053` sets
  `mode:'on'`, `enabledAt: now()` on every row, keeping `kinds`. `resolveGateMode(null)` → `'on'`.
  Org creation seeds `{ mode:'on', enabledAt }`.
- `organizations.retraction_delivery_mode` (new, nullable TEXT): `'urgency-routing' |
  'always-interrupt' | 'next-interaction'`; NULL → `'urgency-routing'`.

## Product switch
`ADMISSION_GATE_ENABLED` default `'true'` (`libs/config/src/config.schema.ts:248`); `.env.example`
updated; the product switch still overrides the tenant when explicitly `false`
(`admission-gate.service.ts:82`), so an operator can still kill the gate fleet-wide.

## `GET /o/:slug/governance-settings`
Guards: `SessionAuthGuard, PoliciesGuard`, `@RequirePermission('admin', …)`. Lives in
`apps/core-api/src/organizations/governance-settings.controller.ts` beside the guest-join setting
it copies (implementation note: the vetting module was being extended by the read-route work in
parallel, and the setting is an organization column, so the organizations module is its home).
```json
{
  "retractionDeliveryMode": "urgency-routing",
  "retractionDeliveryModes": ["urgency-routing", "always-interrupt", "next-interaction"]
}
```
The admission gate keeps its own `GET /o/:slug/admission-policy` read
(`admission-policy.controller.ts:47-73`); the Governance settings page issues both reads.

## `PATCH /o/:slug/governance-settings`
Body (zod, `libs/contracts/src/dto/governance.ts`, `.strict()`):
```ts
{ retractionDeliveryMode?: 'urgency-routing' | 'always-interrupt' | 'next-interaction' }
```
Admission mode/kinds keep their own `PATCH /o/:slug/admission-policy` route (its 422 floor semantics
are unchanged). The web client type `setAdmissionPolicy` gains `mode` so the UI can write the
three-state mode the server already accepts.

Audit: the global interceptor row, plus a semantic entry with the full `AuditEntryInput`
(`libs/observability/src/audit/audit.service.ts:16-30`):
```ts
audit.record({ tenantId, actorType: 'human', actorId: req.user.sub, action: 'governance.settings.changed',
               targetType: 'organization', targetId: slug, outcome: 'allowed', metadata: { before, after } })
```
The same semantic record is written by the admission-policy PATCH for `mode` changes.

## Web
- Settings tab `governance` in `OrgDashboardPage.tsx:93-108` hosting `AdmissionPolicyConfig` (with
  the new mode control) and `RetractionDeliveryConfig` (new).
- API client `apps/web/src/api/governanceSettings.ts` following `guestJoin.ts` (403 → admin message).

## Read path for routing
`EdgeRoutingService.policyFor()` (`edge-routing.service.ts:345-347`) reads
`retraction_delivery_mode` under `withTenant` and passes `retractionMode` into the `InterruptPolicy`
it builds with `mergeInterruptPolicy(defaultInterruptPolicy(), override)`.
