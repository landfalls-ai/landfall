-- 0082_business_process_subscriptions: specs/20261017-business-impact-v2 (slice 6, subscriptions).
--
-- Which channels an organization administrator subscribed to a business process. The subscription is the
-- approved rule (constitution v2.3.3): when the process becomes established and observed, changes level, or
-- works again, the server sends one fixed-template update to each subscribed channel through the comms gate,
-- approved under the named rule `business-impact-update`. Channels are comms channels that are never
-- human-only (no PagerDuty, Opsgenie or Jira); the service refuses those before a row is written.
--
-- Tenant scoped, FORCE ROW LEVEL SECURITY, the same policy as 0059_architecture_map, 0078 and 0080.

CREATE TABLE "business_process_subscriptions" (
  "id"         UUID NOT NULL,
  "tenant_id"  UUID NOT NULL,
  "element_id" UUID NOT NULL,
  "channel"    TEXT NOT NULL,
  "created_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "business_process_subscriptions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "business_process_subscriptions_channel_check" CHECK (length("channel") BETWEEN 1 AND 200)
);

CREATE UNIQUE INDEX "business_process_subscriptions_element_channel_key" ON "business_process_subscriptions"("element_id", "channel");
CREATE INDEX "business_process_subscriptions_tenant_id_idx" ON "business_process_subscriptions"("tenant_id");

ALTER TABLE "business_process_subscriptions" ADD CONSTRAINT "business_process_subscriptions_element_id_fkey"
  FOREIGN KEY ("element_id") REFERENCES "architecture_elements"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "business_process_subscriptions" ADD CONSTRAINT "business_process_subscriptions_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "business_process_subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "business_process_subscriptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "business_process_subscriptions"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "business_process_subscriptions" TO "landfall_app";
