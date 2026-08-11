-- Fixes a live production bug found 2026-08-11 while end-to-end testing
-- feature 104: POST /auth/cli-refresh 500'd for every call, always --
-- PrismaClientUnknownRequestError: invalid input syntax for type uuid: ""
-- from inside CliRefreshService.resolveRefreshToken's
-- cliRefreshChain.findFirst() (confirmed via /landfall/dev/core-api
-- CloudWatch logs, 8 occurrences, all this call site -- cross-checked and
-- NOT reproduced against api_keys or mcp_authorization_codes in the
-- preceding 24h, i.e. this is dormant elsewhere, not yet observed live).
--
-- Root cause: the "permissive when no tenant context is set" RLS policy
-- shape used by three tables (mcp_authorization_codes 0021, api_keys
-- 0034, cli_refresh_chains 0035) writes
--   current_setting('app.tenant_id', true) IS NULL
--   OR current_setting('app.tenant_id', true) = ''
--   OR "tenant_id" = current_setting('app.tenant_id', true)::uuid
-- relying on OR short-circuit to keep the ::uuid cast from ever seeing an
-- empty string. PostgreSQL does NOT guarantee that: per the manual's own
-- section on control structures, the order of evaluation of subexpressions
-- is not defined for AND/OR -- only CASE WHEN is a documented, guaranteed
-- short-circuit. On a connection where app.tenant_id genuinely reads back
-- as '' (a session/pool-level artifact of SET LOCAL reverting on a
-- pre-tenant read -- exactly the code path all three of these tables
-- deliberately exist to serve, per their own migration comments), the
-- planner evaluated the cast anyway and crashed the request with a 500
-- instead of the intended permissive read.
--
-- Fix: rewrite all three USING/WITH CHECK clauses with an explicit CASE,
-- which PostgreSQL's documentation DOES guarantee short-circuits -- the cast
-- is now lexically unreachable whenever the setting is unset or empty,
-- rather than merely unreachable in the common case. Semantics are
-- unchanged: still fully permissive (every row visible) when no tenant
-- context is set, still tenant_id IS NULL OR tenant_id = <ctx> once one is.

DROP POLICY "tenant_isolation" ON "mcp_authorization_codes";
CREATE POLICY "tenant_isolation" ON "mcp_authorization_codes"
  USING (CASE
           WHEN NULLIF(current_setting('app.tenant_id', true), '') IS NULL THEN true
           ELSE "tenant_id" IS NULL OR "tenant_id" = current_setting('app.tenant_id', true)::uuid
         END)
  WITH CHECK (CASE
           WHEN NULLIF(current_setting('app.tenant_id', true), '') IS NULL THEN true
           ELSE "tenant_id" IS NULL OR "tenant_id" = current_setting('app.tenant_id', true)::uuid
         END);

DROP POLICY "tenant_isolation" ON "api_keys";
CREATE POLICY "tenant_isolation" ON "api_keys"
  USING (CASE
           WHEN NULLIF(current_setting('app.tenant_id', true), '') IS NULL THEN true
           ELSE "tenant_id" IS NULL OR "tenant_id" = current_setting('app.tenant_id', true)::uuid
         END)
  WITH CHECK (CASE
           WHEN NULLIF(current_setting('app.tenant_id', true), '') IS NULL THEN true
           ELSE "tenant_id" IS NULL OR "tenant_id" = current_setting('app.tenant_id', true)::uuid
         END);

DROP POLICY "tenant_isolation" ON "cli_refresh_chains";
CREATE POLICY "tenant_isolation" ON "cli_refresh_chains"
  USING (CASE
           WHEN NULLIF(current_setting('app.tenant_id', true), '') IS NULL THEN true
           ELSE "tenant_id" IS NULL OR "tenant_id" = current_setting('app.tenant_id', true)::uuid
         END)
  WITH CHECK (CASE
           WHEN NULLIF(current_setting('app.tenant_id', true), '') IS NULL THEN true
           ELSE "tenant_id" IS NULL OR "tenant_id" = current_setting('app.tenant_id', true)::uuid
         END);
