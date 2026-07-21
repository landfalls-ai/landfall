-- US4 / T048: per-org enterprise OIDC SSO configuration.
-- Stores the org's brokered IdP settings (issuer, clientId, and the client
-- secret) as JSON. The secret is persisted here but never returned by the API.
ALTER TABLE "organizations" ADD COLUMN "sso_config" JSONB;
