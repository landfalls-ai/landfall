# Data Model: Self-Service Identity Onboarding

## New entity: `ScimGroupRoleMapping`

Replaces `ScimService.groupRoleMap` (`apps/core-api/src/scim/scim.service.ts:64`), the process-local
`Map<string, Map<string,string>>`. One row per (tenant, group name).

| Field | Type | Notes |
|---|---|---|
| `id` | `String @id @default(uuid(7)) @db.Uuid` | Standard id shape used across this schema. |
| `tenantId` | `String @db.Uuid` | `@map("tenant_id")`. FK → `Organization.id`, `ON DELETE RESTRICT`. |
| `groupName` | `String` | `@map("group_name")`. Stored **lowercased and trimmed** at write time (R2) — the matching key, mirroring current in-memory behavior (`perOrg.set(displayName.toLowerCase(), roleKey)`). The *original-cased* display name is not separately retained; nothing in the current UI or SCIM protocol contract needs it echoed back, and the epic's stated scope is the mapping rule, not a display-name registry. |
| `roleKey` | `String` | `@map("role_key")`. A Landfall role key (`owner`/`admin`/`responder`/… — whatever the tenant's `Role.key` values are). Not FK-constrained to `Role` (a `Role` is tenant-scoped and this table must accept a key for a role that is later renamed or not yet seeded — `resolveRole`'s existing fallback-to-`DEFAULT_ROLE_KEY` behavior already handles an unresolvable key gracefully, and this table should not be stricter than the code path that reads it). |
| `createdAt` | `DateTime @default(now()) @db.Timestamptz(6)` | `@map("created_at")`. |
| `updatedAt` | `DateTime @updatedAt @db.Timestamptz(6)` | `@map("updated_at")`. |
| `createdBy` | `String?` | `@map("created_by")`. The acting admin's user id — **always set in practice** as of the senior design review fix (R9/M1): `upsertGroup` (the IdP `Groups`-push handler) no longer writes this table at all, so every row that exists was created through the human-admin `PUT` route. Kept nullable rather than `NOT NULL` purely defensively (schema should not be stricter than a hypothetical future non-human writer would need), not because a real `null` row is expected today. |
| `updatedBy` | `String?` | `@map("updated_by")`. Same rule as `createdBy`, refreshed on every write. |

```prisma
/// Durable, tenant-scoped SCIM group→role mapping (594/#597), replacing the
/// in-memory `ScimService.groupRoleMap`. One row per (tenant, group name);
/// `groupName` is the matching key, stored lowercased+trimmed — see
/// research.md R2 for why the SCIM Group resource `id` cannot be the key
/// (upsertGroup mints a fresh randomUUID() per call, so it is not stable
/// across an IdP's repeated pushes of "the same" group). Tenant-owned admin
/// configuration, not an incident fact — same precedent and RLS shape as
/// `IntegrationConfig`/`SourceInstall`. Every write is audited
/// (`scim.group_role_mapping.set` / `.removed`).
model ScimGroupRoleMapping {
  id        String   @id @default(uuid(7)) @db.Uuid
  tenantId  String   @map("tenant_id") @db.Uuid
  groupName String   @map("group_name")
  roleKey   String   @map("role_key")
  createdAt DateTime @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt DateTime @updatedAt @map("updated_at") @db.Timestamptz(6)
  createdBy String?  @map("created_by")
  updatedBy String?  @map("updated_by")

  organization Organization @relation(fields: [tenantId], references: [id])

  @@unique([tenantId, groupName])
  @@index([tenantId])
  @@map("scim_group_role_mappings")
}
```

Add the inverse relation on `Organization`:

```prisma
model Organization {
  // ...existing fields...
  scimGroupRoleMappings ScimGroupRoleMapping[]
}
```

### Migration `0063_scim_group_role_mappings`

(Renumbered from `0062` after rebasing onto `origin/dev`: epic #201's PR #2213
`0062_maintenance_windows` merged first and claimed that number — see `research.md` R18.)

Mirrors `0057_source_installs/migration.sql` verbatim in shape (table name substituted, extra
nullable `created_by`/`updated_by` columns added, `updated_at` instead of a single `changed_at` to
match this table's create/update-in-place semantics rather than `SourceInstall`'s toggle
semantics):

```sql
CREATE TABLE "scim_group_role_mappings" (
  "id"         UUID NOT NULL,
  "tenant_id"  UUID NOT NULL,
  "group_name" TEXT NOT NULL,
  "role_key"   TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "created_by" TEXT,
  "updated_by" TEXT,

  CONSTRAINT "scim_group_role_mappings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "scim_group_role_mappings_tenant_id_group_name_key"
  ON "scim_group_role_mappings"("tenant_id", "group_name");
CREATE INDEX "scim_group_role_mappings_tenant_id_idx"
  ON "scim_group_role_mappings"("tenant_id");

ALTER TABLE "scim_group_role_mappings" ADD CONSTRAINT "scim_group_role_mappings_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "scim_group_role_mappings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "scim_group_role_mappings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "scim_group_role_mappings"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON "scim_group_role_mappings" TO "landfall_app";
```

## Behavior changes to existing code (not new entities, recorded for completeness)

**Revised by the senior design review (R9-R11, M1/M2/S1/S2) — this section reflects the FIXED
design, not the plan's first draft.**

- `ScimService.groupRoleMap` field is **removed**.
- `ScimService.resolveRoleKey` becomes **async** and takes the active transaction client
  (`tx: DbClient`) as its first parameter, so it runs INSIDE `provisionUser`'s/`patchUser`'s
  existing `withTenant` block rather than opening a second one (R11/S2). It issues exactly one
  `tx.scimGroupRoleMapping.findMany({ where: { tenantId, groupName: { in: candidateNames } } })`
  covering every group name on the payload (not one lookup per candidate), builds an in-memory
  `Map<groupName, roleKey>` from the result, then applies the existing precedence order unchanged:
  for each group in payload order, an explicit durable mapping wins; else the `roleKeyForGroupName`
  system-role-name convention; else continue to the next group; falling through every group yields
  `DEFAULT_ROLE_KEY`. If the `findMany` call itself throws (a real DB error), `resolveRoleKey`
  re-throws it as `scimError(503, 'SCIM role mapping lookup is temporarily unavailable; retry.')`
  (R10/S1) — a proper SCIM-shaped error, thrown before any `membership.upsert`/`update` runs (both
  are later statements in the same `withTenant` callback), so a transient DB blip can never result
  in a silent role downgrade. Every caller of `resolveRoleKey` already runs inside an `async`
  method, so this is a non-breaking signature change internal to the class.
- `ScimService.upsertGroup` becomes a **pure SCIM-protocol echo and gains NO write to
  `scimGroupRoleMapping`** (R9/M1 — the critical fix). The original design had it upsert a
  `roleKeyForGroupName`-derived row on every IdP `Groups` push, which meant a routine, unattended
  IdP group-sync could silently overwrite an admin's own explicit mapping back to the naming
  convention's result (typically `responder`) — a real privilege-demotion bug. `upsertGroup` now
  only validates `displayName` and returns the SCIM Group resource envelope (`id`/`meta`), exactly
  as before minus the `Map.set`/table write. The durable table is written from exactly ONE place:
  the new admin-facing `PUT /o/:slug/scim/groups` route, always with a human `actorId`, gaining
  `this.audit.record({ action: 'scim.group_role_mapping.set', ... })` (FR-013) there. `DELETE
  /o/:slug/scim/groups` similarly is the only path that removes a row, auditing
  `scim.group_role_mapping.removed`.
- No change to `ScimController`'s `POST`/`PATCH /Groups` routes or their request/response shapes —
  `upsertGroup`'s return value (the echoed SCIM Group resource) is byte-for-byte unchanged; only
  its side effect (none, now) changed.
- **Regression test (required by the review given M1's severity)**: `scim.service.spec.ts` proves
  an admin-set mapping survives a simulated IdP group-sync push — set `engineering → admin` via the
  admin path, then call `upsertGroup` (simulating both `POST /Groups` and `PATCH /Groups/:id`) for
  the same group name, and assert the stored row and the next `resolveRoleKey` resolution are both
  unchanged. See `contracts/scim-admin.md` and `tasks.md` for the exact task.

## Existing entities referenced, unchanged (plus one additive contract field)

- **`Organization.scimEnabled` / `scimTokenHash`** — Story 1's panel is a UI over this existing
  state; no Prisma schema change. The `Organization` **contract** DTO (`@landfall/contracts`,
  `apps/core-api/src/organizations/organizations.service.ts`'s `toContract()`) gains one additive
  field, `scimBaseUrl: string`, computed identically to `ScimService.scimBase()`
  (`${config.publicBaseUrl}/scim/v2/${slug}`) and always present — the same "always shown,
  regardless of enabled state" treatment `workspaceUrl` already gets on the same DTO (R12/S3). This
  is a response-shape addition on the existing `GET /o/:slug/organization` route, not a new
  database column or a new route.
- **`Membership.source = 'scim'`** — still the record of a provisioned user's *resulting* role
  (R3); unaffected by this feature.
- **`Role.key`** — the target of a mapping's `roleKey`; unaffected.
