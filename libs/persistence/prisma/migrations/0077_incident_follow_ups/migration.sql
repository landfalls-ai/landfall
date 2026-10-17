-- 0077_incident_follow_ups: specs/20261017-120818-jira-follow-ups (data-model.md).
--
-- One new tenant-scoped table and one SECURITY DEFINER tenant-discovery function.
--
--   * incident_follow_ups: a PROJECTION of the incident timeline's `followup.*`
--     events, never the truth. FollowUpsService upserts a row from the re-folded
--     timeline after each append, advancing only (`last_seq`, senior design review
--     finding 6), and can rebuild an incident's rows from the timeline. It serves
--     the two reads that cross incidents: the Jira status sweep and the open
--     follow-ups shown beside a related incident. RLS identical in shape to every
--     other tenant table (ENABLE + FORCE, a tenant_isolation policy, GRANT to
--     landfall_app; the 0070_second_brain_learning boilerplate).
--   * landfall_list_follow_up_sync_tenant_ids(): SECURITY DEFINER, the 0012/0061
--     shape. The background worker connects as landfall_app with RLS forced and no
--     app.tenant_id set, so a bare SELECT here returns nothing; this runs as owner
--     to say WHICH tenants have something for the sweep (a linked follow-up not yet
--     done, or a push draft not yet settled), and the sweep then re-enters RLS with
--     withTenant per tenant. It exposes only tenant_id, never row data.
--
-- No existing table is altered.

CREATE TABLE "incident_follow_ups" (
  "tenant_id"            UUID NOT NULL,
  "incident_id"          UUID NOT NULL,
  "follow_up_id"         UUID NOT NULL,
  "description"          TEXT NOT NULL,
  "owner_name"           TEXT,
  "status"               TEXT NOT NULL,
  "issue_key"            TEXT,
  "issue_url"            TEXT,
  "external_category"    TEXT,
  "external_status_name" TEXT,
  "external_checked_at"  TIMESTAMPTZ(6),
  "external_unavailable" TEXT,
  "push_pending_since"   TIMESTAMPTZ(6),
  "last_seq"             BIGINT NOT NULL,
  "updated_at"           TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "incident_follow_ups_pkey" PRIMARY KEY ("tenant_id", "follow_up_id"),
  CONSTRAINT "incident_follow_ups_status_check" CHECK ("status" IN ('open', 'in-progress', 'done', 'dropped'))
);

CREATE INDEX "incident_follow_ups_tenant_id_incident_id_idx"
  ON "incident_follow_ups"("tenant_id", "incident_id");
-- The sweep's work set: linked and not yet done or dropped.
CREATE INDEX "incident_follow_ups_sync_idx"
  ON "incident_follow_ups"("tenant_id") WHERE "issue_key" IS NOT NULL AND "status" NOT IN ('done', 'dropped');
-- ...and pushes drafted but not settled, which the sweep reconciles.
CREATE INDEX "incident_follow_ups_push_pending_idx"
  ON "incident_follow_ups"("tenant_id") WHERE "push_pending_since" IS NOT NULL;

ALTER TABLE "incident_follow_ups" ADD CONSTRAINT "incident_follow_ups_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "incident_follow_ups" ADD CONSTRAINT "incident_follow_ups_incident_id_fkey"
  FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "incident_follow_ups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "incident_follow_ups" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "incident_follow_ups"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON "incident_follow_ups" TO "landfall_app";

CREATE OR REPLACE FUNCTION "landfall_list_follow_up_sync_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM incident_follow_ups
   WHERE (issue_key IS NOT NULL AND status NOT IN ('done', 'dropped'))
      OR push_pending_since IS NOT NULL;
$$;

COMMENT ON FUNCTION "landfall_list_follow_up_sync_tenant_ids"() IS
  'SECURITY DEFINER tenant-id discovery for FollowUpJiraSyncJob. Runs as owner (bypasses FORCE RLS) so the app role can enumerate which tenants have a linked, not-done follow-up or an unsettled push before re-entering RLS via withTenant for the actual read. Exposes only tenant_id, never row data.';

GRANT EXECUTE ON FUNCTION "landfall_list_follow_up_sync_tenant_ids"() TO "landfall_app";
