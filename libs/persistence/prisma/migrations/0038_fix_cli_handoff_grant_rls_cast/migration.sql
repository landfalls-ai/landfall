-- Fixes a live production bug found 2026-08-11, confirmed live against
-- api.landfalls.ai: POST /auth/cli-handoff/poll 500'd for every call, always
-- -- PrismaClientUnknownRequestError: invalid input syntax for type uuid: ""
-- from inside CliHandoffGrantService.redeem's cliHandoffGrant.updateMany()
-- (confirmed via /landfall/dev/core-api CloudWatch logs, blocking a real
-- `landfall login` in progress).
--
-- Root cause: migration 0037 (cli_handoff_grants) was written by copying the
-- ORIGINAL pre-0036 text of cli_refresh_chains' RLS policy -- 0036 fixed this
-- exact bug for three tables (mcp_authorization_codes, api_keys,
-- cli_refresh_chains) by rewriting their OR-chained USING/WITH CHECK clauses
-- as an explicit CASE (the only construct PostgreSQL's own documentation
-- guarantees short-circuits -- OR does not), but 0037 landed the SAME day,
-- reading 0035's ORIGINAL on-disk migration file rather than knowing about
-- 0036's later, separate DROP+CREATE POLICY fix. Same bug, same shape,
-- fourth occurrence of the pattern 0036 already named -- this migration is
-- 0036's fix applied to the one table it didn't yet exist to cover.
--
-- Semantics are unchanged: still fully permissive (every row visible) when
-- no tenant context is set, still inherited_tid IS NULL OR inherited_tid =
-- <ctx> once one is.

DROP POLICY "tenant_isolation" ON "cli_handoff_grants";
CREATE POLICY "tenant_isolation" ON "cli_handoff_grants"
  USING (CASE
           WHEN NULLIF(current_setting('app.tenant_id', true), '') IS NULL THEN true
           ELSE "inherited_tid" IS NULL OR "inherited_tid" = current_setting('app.tenant_id', true)::uuid
         END)
  WITH CHECK (CASE
           WHEN NULLIF(current_setting('app.tenant_id', true), '') IS NULL THEN true
           ELSE "inherited_tid" IS NULL OR "inherited_tid" = current_setting('app.tenant_id', true)::uuid
         END);
