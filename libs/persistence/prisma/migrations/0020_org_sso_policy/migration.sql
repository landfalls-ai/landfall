-- Feature 043, slice 5 -- organization-level SSO policy.
--
-- Every default is the SAFE one: no organization requires SSO, no organization
-- JIT-provisions, no organization is internal. `is_internal` is set by an
-- operator via SQL or a Terraform-managed seed -- never by an API, and never by
-- an organization admin. Setting it wrongly would hand a customer the Landfall
-- personnel authentication branch, so it is deliberately absent from every
-- admin contract in this feature.

ALTER TABLE "organizations"
  ADD COLUMN "sso_required"             BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "jit_provisioning_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "default_role_id"          UUID,
  ADD COLUMN "is_internal"              BOOLEAN NOT NULL DEFAULT false,
  -- Bumped by the org-wide "revoke all sessions" action (FR-044). A session
  -- whose `sgen` claim is below this is refused on its next request. Stateless
  -- revocation -- no session table scan, no per-request store lookup.
  ADD COLUMN "session_generation"       INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "organizations" ADD CONSTRAINT "organizations_default_role_id_fkey"
  FOREIGN KEY ("default_role_id") REFERENCES "roles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- JIT-provisioned memberships are distinguishable from SCIM-provisioned ones,
-- so an organization can see how each member arrived.
ALTER TYPE "MembershipSource" ADD VALUE IF NOT EXISTS 'sso';
