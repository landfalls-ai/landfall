-- Migration 0003: link a Membership to the Role granted at join time.
-- Nullable so existing rows (and the pre-0003 owner membership) remain valid;
-- new writes populate it (owner membership seeded with the `owner` role, and
-- invited members with the invitation's role). No new RLS needed — the
-- memberships table already carries the tenant_isolation policy from 0001.

ALTER TABLE "memberships" ADD COLUMN "role_id" UUID;

ALTER TABLE "memberships" ADD CONSTRAINT "memberships_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "memberships_role_id_idx" ON "memberships"("role_id");
