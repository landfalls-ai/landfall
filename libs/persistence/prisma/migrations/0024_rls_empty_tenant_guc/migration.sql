-- 0024_rls_empty_tenant_guc — treat an EMPTY `app.tenant_id` as "no tenant set".
--
-- ── THE BUG ───────────────────────────────────────────────────────────────
--
-- Every `tenant_isolation` policy since 0001 compares against
--   current_setting('app.tenant_id', true)::uuid
-- and relies on `missing_ok = true` returning NULL when no tenant is set, so an
-- untenanted query simply matches no rows (default-deny).
--
-- That holds only until the FIRST `SET LOCAL app.tenant_id` runs on a given
-- physical connection. `app.tenant_id` is a *placeholder* GUC (it has a dot and
-- no owning extension). Setting a placeholder — even with `SET LOCAL`, which
-- reverts at COMMIT — permanently defines it for the remainder of that SESSION,
-- and its reset value is the EMPTY STRING, not NULL. So from the second
-- transaction onward on that connection:
--
--   current_setting('app.tenant_id', true)  ->  ''      (NOT NULL)
--   ''::uuid                                ->  ERROR:  invalid input syntax for type uuid: ""
--
-- Because connections are pooled and reused, and `withTenant()` runs on
-- essentially every request, in practice EVERY connection reaches that state
-- within seconds of boot. From then on any query that does not itself set the
-- GUC — the legitimately pre-tenant slug lookups in `TenantContextMiddleware`
-- and `PoliciesGuard` — throws instead of returning zero rows. The guard
-- catches it, resolves no tenant, and returns
-- `403 Authorization target could not be resolved` for every org-scoped route.
--
-- Observed live on `dev` 2026-08-03: a newly created organization was
-- completely unusable (every page erroring), and the feature-036 first-run demo
-- seed failed with the same message. It surfaced only once `DATABASE_URL` was
-- repointed at the least-privilege `landfall_app` role — a superuser bypasses
-- RLS entirely, so the policy never evaluates and the bug stays invisible.
-- Local dev and CI additionally use `prisma db push`, which never creates these
-- policies at all, which is why no test caught it.
--
-- ── THE FIX ───────────────────────────────────────────────────────────────
--
-- Wrap every read of the GUC in `NULLIF(..., '')`, so an empty string means
-- exactly what an unset GUC means. This restores the intended default-deny
-- (untenanted queries match zero rows) instead of raising, and leaves tenanted
-- behaviour byte-for-byte identical — verified against a real Postgres:
-- correct tenant still sees its row, another tenant still sees none.
--
-- Applied programmatically over `pg_policy` rather than as 18 hand-written
-- statements: it covers every `tenant_isolation` policy that exists at apply
-- time (including the `tenant_id IS NULL OR ...` variants on
-- `audit_log_entries` / `user_identities` and the partial hand-rolled guard on
-- `mcp_authorization_codes`), so a policy added between this being written and
-- being applied cannot be silently missed.

DO $$
DECLARE
  r            record;
  bare_call    text := 'current_setting(''app.tenant_id''::text, true)';
  guarded_call text := 'NULLIF(current_setting(''app.tenant_id''::text, true), ''''::text)';
  new_using    text;
  new_check    text;
  stmt         text;
BEGIN
  FOR r IN
    SELECT c.relname                                   AS table_name,
           n.nspname                                   AS schema_name,
           p.polname                                   AS policy_name,
           pg_get_expr(p.polqual, p.polrelid)          AS using_expr,
           pg_get_expr(p.polwithcheck, p.polrelid)     AS check_expr
      FROM pg_policy p
      JOIN pg_class     c ON c.oid = p.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE p.polname = 'tenant_isolation'
  LOOP
    -- Already migrated (or authored correctly): leave it alone. Makes this
    -- re-runnable and safe if a later migration adds a correct policy.
    IF coalesce(r.using_expr, '') LIKE '%NULLIF%'
       OR coalesce(r.check_expr, '') LIKE '%NULLIF%' THEN
      CONTINUE;
    END IF;

    -- `replace()` is a single left-to-right pass and never rescans what it
    -- inserted, so wrapping the call in a NULLIF that itself contains the call
    -- cannot recurse.
    new_using := replace(r.using_expr, bare_call, guarded_call);
    new_check := replace(r.check_expr, bare_call, guarded_call);

    stmt := format('ALTER POLICY %I ON %I.%I', r.policy_name, r.schema_name, r.table_name);
    IF new_using IS NOT NULL THEN
      stmt := stmt || format(' USING (%s)', new_using);
    END IF;
    IF new_check IS NOT NULL THEN
      stmt := stmt || format(' WITH CHECK (%s)', new_check);
    END IF;

    EXECUTE stmt;
    RAISE NOTICE 'tenant_isolation hardened on %.%', r.schema_name, r.table_name;
  END LOOP;
END $$;
