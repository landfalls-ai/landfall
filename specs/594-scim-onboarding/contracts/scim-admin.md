# Contract: SCIM administration (enable/disable + group→role mappings)

**Feature**: 594 | **Stories**: 1 (#596, panel), 2 (#597, durable mapping) | **Guards**:
`SessionAuthGuard` → `PoliciesGuard` with `@RequirePermission('admin', { objectType: 'organization',
param: 'slug' })` → **`EntitlementsGuard` with `@RequiresEntitlement('scim')`** (new — closes the
verified gap recorded in `research.md` R4).

**Revised by the senior design review (2026-09-11)** — see `research.md`'s Addendum (R9-R18) for
full rationale. Three changes from the first draft, load-bearing:
1. **`upsertGroup` (the IdP `Groups`-push handler behind `ScimController`) never writes this
   feature's durable table.** It is a pure protocol echo, unchanged in shape. The durable table has
   exactly one writer (`PUT` below) and one eraser (`DELETE` below), both admin-only and audited
   with a human actor. This closes a critical privilege-demotion bug (R9/M1): the first draft let a
   routine IdP group-sync push silently overwrite an admin's explicit mapping.
2. **No `:groupName` path segment.** `PUT`/`DELETE` address the group by body/query instead (R17/S8)
   — a raw path segment cannot safely carry a name containing `/`, `.`, or spaces.
3. **No new status route.** The existing `GET /o/:slug/organization` gains a `scimBaseUrl` field
   (R12/S3) instead of a bespoke duplicate.

All routes below are org-admin-only, entitlement-gated, and audited. None of them is the
token-authenticated SCIM ingest path (`ScimController`, `/scim/v2/:orgSlug/*`) — that path is
untouched by this feature and remains reachable regardless of entitlement state, per
`entitlements.guard.ts`'s "configuration only, never the live path" rule.

Base path: `/o/:slug/scim` (existing — `apps/core-api/src/scim/scim-admin.controller.ts`).

---

## Enable / disable / rotate (existing routes, gate closed)

### `POST /o/:slug/scim/enable`

**Unchanged response shape** (`{ token: string }`, the raw bearer token returned exactly once).
**Changed**: now refuses with `402 Payment Required` (the standard `EntitlementsGuard` shape —
`{ error: 'plan_upgrade_required', feature: 'scim', message: MESSAGES.scim }`) for an organization
whose plan lacks the `scim` entitlement, instead of succeeding unconditionally as it does today.
Calling it again while already enabled **rotates**: a new token is issued, the previous one is
invalidated (existing `enable()` behavior — replaces `scimTokenHash` unconditionally).

### `POST /o/:slug/scim/disable`

**Unchanged response** (`204`, no body). Same new `402` behavior as above.

**Deliberate choice, recorded (R16/S7)**: both routes above stay entitlement-gated even though this
means a lapsed org's admin cannot revoke a leaked SCIM bearer token through this controller. This
matches `tenant-idp-admin.controller.ts`'s identical treatment of `sso`'s `disable`/`rotate-secret`
— no new gating asymmetry is introduced. This is an access-REDUCING action gated behind a plan
check; a customer facing exactly this scenario still has an ungated escape hatch that bypasses
Landfall entirely — deleting or rotating the SCIM app integration at the identity provider's own
end immediately invalidates whatever the leaked token could do.

---

## Group→role mappings (new)

All three routes below are new and are the ONLY writers/erasers of `ScimGroupRoleMapping` — the
IdP-facing `upsertGroup` (`ScimController`'s `POST`/`PATCH /Groups`) never writes this table (R9/M1).
`groupName` is the mapping's matching key throughout — always compared case-insensitively
(`.trim().toLowerCase()`); a client MAY send any casing.

### `GET /o/:slug/scim/groups`

Lists every group→role mapping configured for the organization.

```ts
export interface ScimGroupRoleMappingView {
  groupName: string;      // as stored — lowercased, trimmed
  roleKey: string;
  updatedAt: string;      // ISO 8601
  updatedBy: string | null; // acting admin's display name, or null (defensive — see below)
}
```

Response: `ScimGroupRoleMappingView[]`, ordered by `groupName` ascending. Empty array (not 404)
when no mapping has ever been configured for the org — this is the expected steady state for an
org relying only on the `roleKeyForGroupName` system-role-name convention (FR-011).

**No raw user id ever appears in this response** (024/031 convention, same rule
`IdentityProviderSettings`'s `testedBy` already follows) — `updatedBy` is resolved server-side to
`user.displayName ?? user.email.split('@')[0]`, the exact pattern `tenant-idp.service.ts` already
uses for `testedBy` (N4). It is `null` only defensively (see `data-model.md`'s `createdBy` note) —
every row that exists today was written by a human admin, since `upsertGroup` no longer writes.

### `PUT /o/:slug/scim/groups`

Create-or-update. **No `:groupName` path segment** (R17/S8 — a raw path segment cannot safely carry
a name containing `/`, `.`, or spaces). Body:

```ts
export interface SetScimGroupRoleMapping {
  groupName: string; // required, non-empty after trim; matched case-insensitively
  roleKey: string;   // validated against the tenant's seeded Role keys is NOT required —
                      // resolveRole's existing fallback-to-default applies symmetrically
                      // (spec.md Edge Cases) if the key does not (yet) exist for this tenant.
}
```

Response: the updated `ScimGroupRoleMappingView`. Idempotent — setting the same `roleKey` again is
a no-op write (still updates `updatedAt`/`updatedBy`, still audited).

**Behavior**: upserts `ScimGroupRoleMapping` on `(tenantId, groupName.trim().toLowerCase())`,
records `this.audit.record({ action: 'scim.group_role_mapping.set', targetType:
'scim_group_role_mapping', metadata: { groupName, roleKey } })` with `actorType: 'human'` and the
session's resolved `actorId`.

### `DELETE /o/:slug/scim/groups?groupName=...`

Removes the mapping named by the **query parameter** `groupName` (R17/S8 — same path-segment-safety
reasoning as `PUT`; a query parameter has no analogous encoding ambiguity for `/`). `204` on success
(whether or not a row existed — deleting an absent mapping is not an error, matching this
codebase's general idempotent-delete convention, e.g. `DomainClaims`'s `revokeDomain`). Audited as
`scim.group_role_mapping.removed`.

**Effect**: after removal, a user provisioned into that group falls back to the
`roleKeyForGroupName` system-role-name convention, then `DEFAULT_ROLE_KEY` — exactly the same
resolution order as a group that was never mapped (FR-010 unchanged).

---

## Organization: `scimBaseUrl` (R12/S3, not a new route)

`GET /o/:slug/organization` (existing, `organizations.controller.ts`, any member) gains one
additive field on its `Organization` response:

```ts
scimBaseUrl: string; // `${publicBaseUrl}/scim/v2/${slug}` — always present, matching workspaceUrl
```

Computed identically to `ScimService.scimBase()`, so the admin panel never has to guess the SCIM
base URL from a build-time client env var. Also carries the existing `scimEnabled: boolean` field
(already present, previously unused by any web caller).

---

## Errors

- `402 Payment Required` — `scim` entitlement missing/lapsed, on every route in this contract
  (enable/disable/groups CRUD). Shape: `{ error: 'plan_upgrade_required', feature: 'scim', message:
  string }`.
- `403 Forbidden` — caller is not an org admin (`PoliciesGuard`/`RequirePermission`), unchanged.
- `404 Not Found` — unknown `:slug`, unchanged. `DELETE .../groups?groupName=...` on a nonexistent
  mapping is NOT a 404 (see above).
- `400 Bad Request` — `groupName` or `roleKey` missing/empty (including a `groupName` that
  normalizes to empty after trimming) on `PUT .../groups`; `groupName` missing/empty on
  `DELETE .../groups`.
- `503 Service Unavailable` — the durable mapping lookup itself failed transiently during
  provisioning (`ScimController`'s ingest path, not this admin contract) — SCIM-shaped
  (`scimError(503, ...)`, R10/S1), thrown before any membership write, so a real IdP retries rather
  than the caller silently landing on the default role.

No cross-tenant leakage on any path (RLS-backed, `data-model.md`).
