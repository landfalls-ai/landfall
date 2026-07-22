-- US6 / T066: per-organization SCIM bearer token.
-- SCIM inbound provisioning is enabled per org (`scim_enabled`) and
-- authenticated with a per-org bearer token issued to that org's IdP connector.
-- Only the SHA-256 hash of the token is persisted here; the raw token is
-- returned to the admin exactly once at enable time and never stored.
ALTER TABLE "organizations" ADD COLUMN "scim_token_hash" TEXT;
