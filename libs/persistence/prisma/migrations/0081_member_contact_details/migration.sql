-- 0081_member_contact_details: specs/20261017-oncall-contact-details (FR-001, FR-005, FR-007).
--
-- How a member wants to be reached when they are on call: a mobile number (E.164), a time zone (IANA),
-- the order of ways to try (slack, email, phone), and an optional second email. One row per membership.
-- `configured_at` is set when the member saves; `skipped_at` when they choose "Not now".
--
-- Personal data, kept apart from `users` (global) and `memberships` (read widely, rewritten by SCIM).
-- The row is ERASED in the same transaction that ends the membership (SCIM deprovision, plan.md M1); the
-- cascade from `memberships` is a backstop, since memberships are never deleted today. Every read also
-- joins an active membership, so a row that somehow survived is never shown or used.
--
-- Tenant scoped, FORCE ROW LEVEL SECURITY, the same policy as 0080_business_process_slo_bindings.

CREATE TABLE "member_contact_details" (
  "id"             UUID NOT NULL,
  "tenant_id"      UUID NOT NULL,
  "membership_id"  UUID NOT NULL,
  "user_id"        UUID NOT NULL,
  "phone_e164"     TEXT,
  "time_zone"      TEXT,
  "contact_order"  TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "second_email"   CITEXT,
  "configured_at"  TIMESTAMPTZ(6),
  "skipped_at"     TIMESTAMPTZ(6),
  "created_at"     TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"     TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "member_contact_details_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "member_contact_details_membership_id_key" ON "member_contact_details"("membership_id");
CREATE INDEX "member_contact_details_tenant_user_idx" ON "member_contact_details"("tenant_id", "user_id");

ALTER TABLE "member_contact_details" ADD CONSTRAINT "member_contact_details_membership_id_fkey"
  FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "member_contact_details" ADD CONSTRAINT "member_contact_details_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "member_contact_details" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "member_contact_details" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "member_contact_details"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "member_contact_details" TO "landfall_app";
