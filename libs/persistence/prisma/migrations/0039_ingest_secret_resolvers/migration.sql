-- 0039_ingest_secret_resolvers — resolve an organization by an INGEST SECRET
-- hash BEFORE a tenant is established.
--
-- Fifth and sixth call sites of the same pre-tenant/RLS problem as 0006
-- (slug -> id), 0025 (user -> tenant ids), 0026 (org pin facts) and 0031
-- (invite token -> invitation). Both endpoints here are public and
-- credential-authenticated: the caller presents only a bearer token or a shared
-- secret, and the organization that secret belongs to is what DECIDES the
-- tenant — so the lookup necessarily happens before any tenant scope exists.
--
-- Both guards did that lookup as a bare
-- `organization.findFirst({ where: { <hash column> } })` on the root client,
-- which under the least-privilege `landfall_app` role (`organizations` is FORCE
-- ROW LEVEL SECURITY since 0001/0006) matches ZERO rows for every secret.
-- Result:
--
--   * `POST /triggers` — the automated ingest path for Datadog webhooks,
--     CloudWatch alarms and Coralogix alerts — answered 401 "Invalid trigger
--     ingest token" for EVERY token, including one minted seconds earlier
--     through the admin endpoint. So no monitoring tool could open an incident
--     at all.
--   * `POST /triggers/opsgenie/...` — the Opsgenie webhook — rejected every
--     delivery for the same reason.
--
-- Verified live on dev 2026-08-14 by minting a fresh ingest token via
-- `POST /o/landfall/triggers/ingest-token` and immediately presenting it, which
-- 401'd.
--
-- Why this was not caught: `apps/core-api/src/no-bare-slug-org-reads.spec.ts`
-- is issue #1166's recurrence guard for exactly this bug class, but its pattern
-- only matches `where: { slug` — a pre-tenant organization read keyed on a
-- SECRET HASH slipped straight through it. That spec is widened in the same
-- change that adds this migration. And it passes CI regardless, because local
-- dev and CI provision the schema with `prisma db push` (no raw-SQL migrations,
-- always superuser), where RLS is inert.
--
-- Both functions return the identifiers only — (id, slug), never row data —
-- matching the discipline of every existing resolver: the caller re-reads
-- tenant-scoped via `withTenant` when it needs more. `search_path` is pinned to
-- defeat hijacking, as in all of them.

CREATE OR REPLACE FUNCTION "landfall_resolve_org_by_ingest_token"(p_token_hash text)
  RETURNS TABLE(id uuid, slug citext)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT o.id, o.slug
    FROM organizations o
   WHERE o.trigger_ingest_token_hash = p_token_hash
   LIMIT 1;
$$;

COMMENT ON FUNCTION "landfall_resolve_org_by_ingest_token"(text) IS
  'SECURITY DEFINER resolver for the public automated trigger-ingest endpoint (POST /triggers): given the sha256 hash of a per-tenant ingest token, returns the owning organization''s id and slug. Runs as owner (bypasses FORCE RLS) because the token is what decides the tenant, so the lookup necessarily precedes any tenant scope. Exposes identifiers only.';

GRANT EXECUTE ON FUNCTION "landfall_resolve_org_by_ingest_token"(text) TO "landfall_app";

CREATE OR REPLACE FUNCTION "landfall_resolve_org_by_opsgenie_secret"(p_secret_hash text)
  RETURNS TABLE(id uuid, slug citext)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT o.id, o.slug
    FROM organizations o
   WHERE o.opsgenie_webhook_secret_hash = p_secret_hash
   LIMIT 1;
$$;

COMMENT ON FUNCTION "landfall_resolve_org_by_opsgenie_secret"(text) IS
  'SECURITY DEFINER resolver for the Opsgenie alert-action webhook: given the sha256 hash of the per-tenant shared secret, returns the owning organization''s id and slug. Same pre-tenant rationale as landfall_resolve_org_by_ingest_token. Exposes identifiers only.';

GRANT EXECUTE ON FUNCTION "landfall_resolve_org_by_opsgenie_secret"(text) TO "landfall_app";
