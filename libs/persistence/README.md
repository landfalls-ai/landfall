# @landfall/persistence

Prisma-backed persistence for Landfall: the Nest `PrismaService`, the global
`PersistenceModule`, the RLS tenant helper (`withTenant`), and the default-role
seeder.

## Tenant isolation is enforced by Postgres RLS

Every tenant-scoped table has `ENABLE` + `FORCE ROW LEVEL SECURITY` and a
`tenant_isolation` policy keyed on the per-transaction GUC `app.tenant_id`
(set by `withTenant`). RLS is only **enforced** when the app connects as a role
that is **not** a superuser and does **not** have `BYPASSRLS`.

### Production wiring (the deployment step)

1. **Apply migrations, don't `db push`.** Run `prisma migrate deploy` (or apply
   the raw `prisma/migrations/**/migration.sql` in order) as the database
   owner/superuser. `db push` materialises tables but skips the RLS policies,
   append-only triggers, and the `landfall_app` role/grants in `0006_app_role`.
2. **Point `DATABASE_URL` at the `landfall_app` role**, not the bootstrap superuser:
   `postgresql://landfall_app:<password>@host:5432/landfall`. `landfall_app` is
   `NOSUPERUSER NOBYPASSRLS` with `SELECT/INSERT/UPDATE/DELETE` on tenant tables
   (minus `UPDATE/DELETE` on the append-only `timeline_events` /
   `audit_log_entries`), so the RLS policies actually deny cross-tenant rows.
   (Change the seeded password from the migration default before production.)

### Pre-tenant slug lookups

Requests arrive as `/o/:slug`; the app must map the slug to a tenant UUID
**before** it can `SET app.tenant_id` and open a tenant-scoped transaction. Under
`landfall_app`, a direct `SELECT ... FROM organizations WHERE slug = $1` returns 0
rows (RLS default-deny with no GUC) — a chicken-and-egg. Migration `0006`
provides a `SECURITY DEFINER` resolver that runs as the owner (bypassing FORCE
RLS) and exposes only id-by-slug:

```sql
SELECT landfall_resolve_tenant_by_slug('acme'::citext);  -- -> tenant uuid
```

When switching to the `landfall_app` role in production, the pre-tenant slug reads in
`TenantContextMiddleware`, `PoliciesGuard`, and `OrganizationsService.getBySlug`
must call `landfall_resolve_tenant_by_slug(slug)` instead of a direct
`organizations` query. These call sites are left on the direct query today
because the current integration suite runs as the superuser (where RLS is
bypassed and the direct query still works); the resolver is proven at the DB
layer by `test/rls.integration-spec.ts`.

## Tests

- Unit: `pnpm nx run persistence:test` (placeholder).
- RLS proof (SC-005): `pnpm nx run persistence:test:integration` — starts a
  Postgres container, applies the raw migrations, connects as `landfall_app`, and
  asserts default-deny, tenant isolation, the SECURITY DEFINER resolver, and
  append-only `UPDATE` denial.
