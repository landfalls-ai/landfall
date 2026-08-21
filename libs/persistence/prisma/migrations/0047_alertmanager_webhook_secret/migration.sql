-- 0047_alertmanager_webhook_secret — 20260824-otel-collector (FR-008b, US3).
--
-- Adds the per-organization Alertmanager webhook shared secret (hashed at rest, exactly like
-- `opsgenie_webhook_secret_hash`) AND its SECURITY DEFINER by-hash resolver in the same
-- migration, since the two only ever exist together — unlike 0029/0039, which added the Opsgenie
-- column and its resolver two migrations apart.
--
-- Purely additive: one nullable column, one new function. No column dropped, no existing column
-- retyped — applies to a populated production database with zero effect on any existing row.
--
-- WHY THIS NEEDS TO BE A SECURITY DEFINER RESOLVER, NOT A BARE `organization.findFirst`. This is
-- research.md R4's finding, already lived through twice on this exact table
-- (`landfall_resolve_org_by_ingest_token` / `landfall_resolve_org_by_opsgenie_secret`, migration
-- 0039): `POST /triggers/alertmanager` is public and resolves its tenant FROM the presented
-- secret, before any tenant scope exists. A bare pre-tenant read under the least-privilege
-- `landfall_app` role (FORCE ROW LEVEL SECURITY, no `app.tenant_id` GUC set yet) matches ZERO
-- rows — every real Alertmanager delivery would be rejected as an invalid secret, exactly the
-- defect that broke both the ingest-token guard and the Opsgenie guard on live dev on
-- 2026-08-14. Making this a fresh, avoidable third instance of the same bug would be the story
-- research.md's revision note explicitly warns against repeating.

ALTER TABLE "organizations" ADD COLUMN "alertmanager_webhook_secret_hash" TEXT;

CREATE OR REPLACE FUNCTION "landfall_resolve_org_by_alertmanager_secret"(p_secret_hash text)
  RETURNS TABLE(id uuid, slug citext)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT o.id, o.slug
    FROM organizations o
   WHERE o.alertmanager_webhook_secret_hash = p_secret_hash
   LIMIT 1;
$$;

COMMENT ON FUNCTION "landfall_resolve_org_by_alertmanager_secret"(text) IS
  'SECURITY DEFINER resolver for the Alertmanager incident-trigger webhook (POST /triggers/alertmanager): given the sha256 hash of the per-organization shared secret, returns the owning organization''s id and slug. Same pre-tenant rationale as landfall_resolve_org_by_ingest_token / landfall_resolve_org_by_opsgenie_secret (migration 0039). Exposes identifiers only.';

GRANT EXECUTE ON FUNCTION "landfall_resolve_org_by_alertmanager_secret"(text) TO "landfall_app";
