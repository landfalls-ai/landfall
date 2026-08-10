-- 0031_invitation_token_resolver — resolve an invitation by its token hash
-- BEFORE a tenant is established.
--
-- Fourth call site of the same pre-tenant/RLS problem as 0006 (slug -> id),
-- 0025 (user -> tenant ids) and 0026 (org pin facts). `POST /invitations/accept`
-- is public: the invitee holds only the emailed single-use token, and the
-- invitation row it names is what DECIDES the tenant — so the lookup necessarily
-- happens before any tenant scope exists. `InvitationsService.accept()` did that
-- lookup as a bare `invitation.findFirst({ where: { tokenHash } })` on the root
-- client, which under the least-privilege `landfall_app` role (`invitations` is
-- FORCE ROW LEVEL SECURITY since 0001/0006) matches ZERO rows for every token.
-- Result: every accept — including a freshly minted, pending, unexpired one —
-- answered 410 "invalid, expired, revoked, or already used". Verified live on
-- dev 2026-08-10 with a first-use token taken straight from the email.
--
-- Returns identifiers only — (id, tenant_id), never row data — matching the
-- discipline of the three existing resolvers: the caller re-reads the row
-- tenant-scoped via `withTenant`, so status/expiry checks and everything after
-- them run under RLS pinned to the org that minted the invitation.
-- `search_path` is pinned to defeat hijacking, as in all three.

CREATE OR REPLACE FUNCTION "landfall_resolve_invitation_by_token"(p_token_hash text)
  RETURNS TABLE(id uuid, tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT i.id, i.tenant_id
    FROM invitations i
   WHERE i.token_hash = p_token_hash
   LIMIT 1;
$$;

COMMENT ON FUNCTION "landfall_resolve_invitation_by_token"(text) IS
  'SECURITY DEFINER resolver for the public invitation-accept endpoint: given the sha256 hash of an emailed single-use invite token, returns the matching invitation''s id and tenant id. Runs as owner (bypasses FORCE RLS) because the invitation row is what decides the tenant, so the lookup necessarily precedes any tenant scope. Exposes identifiers only — the caller re-reads the row inside withTenant, where RLS is back in force.';

GRANT EXECUTE ON FUNCTION "landfall_resolve_invitation_by_token"(text) TO "landfall_app";
