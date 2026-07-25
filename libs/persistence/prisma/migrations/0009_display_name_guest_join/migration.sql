-- Feature 024: human identity + guest access.
-- `users.display_name` is the resolved human name for a member (nullable until set;
-- read-time fallback is the email local-part). `organizations.guest_join_enabled`
-- gates whether unauthenticated people may join a war room as named guests
-- (default false = authenticated-only, secure-by-default). Mirrors the existing
-- sso_enabled / scim_enabled admin-toggle columns (migrations 0004/0005).
ALTER TABLE "users" ADD COLUMN "display_name" TEXT;
ALTER TABLE "organizations" ADD COLUMN "guest_join_enabled" BOOLEAN NOT NULL DEFAULT false;
