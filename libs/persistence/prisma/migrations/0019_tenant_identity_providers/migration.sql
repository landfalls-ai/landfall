-- Feature 043, slice 2 -- an organization's OWN OIDC provider, and its proven
-- email-domain claims.
--
-- NO DATA IS MIGRATED FROM `organizations.sso_config`. Two reasons, and both
-- matter: (1) the population is empty in every environment that exists -- `dev`
-- is deployed with no Keycloak at all and `prod` has never been applied, so no
-- organization has ever been brokered; (2) `sso_config` holds the customer's
-- client secret as PLAINTEXT JSON, and copying it forward would carry that
-- defect into the new model. The secret must be re-entered by the admin so it
-- lands in the SecretsBackend (feature 041) instead of a column. `sso_config`
-- is left in place, unread, and dropped by `0021` in slice 6.

CREATE TYPE "tenant_idp_status"   AS ENUM ('draft', 'verified', 'active', 'disabled');
CREATE TYPE "domain_claim_status" AS ENUM ('pending', 'verified', 'lapsed');

CREATE TABLE "tenant_identity_providers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "display_name" TEXT NOT NULL,
    "issuer" TEXT NOT NULL,
    "discovery_url" TEXT,
    "client_id" TEXT NOT NULL,
    -- A REFERENCE into the SecretsBackend, shaped
    -- `landfall/tenants/<tenantId>/idp/<providerId>`. The secret VALUE is never
    -- in this table, in any column, in any form (FR-003).
    "client_secret_ref" TEXT NOT NULL,
    "scopes" TEXT[] NOT NULL DEFAULT ARRAY['openid', 'email', 'profile']::TEXT[],
    -- Endpoints + algorithms resolved from discovery at validation time, so
    -- beginning a sign-in makes NO network call (FR-023).
    "discovered_metadata" JSONB NOT NULL,
    "status" "tenant_idp_status" NOT NULL DEFAULT 'draft',
    "last_verified_at" TIMESTAMPTZ(6),
    "tested_by_user_id" UUID,
    "tested_at" TIMESTAMPTZ(6),
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tenant_identity_providers_pkey" PRIMARY KEY ("id")
);

-- FR-008: at most ONE provider per organization in this feature.
CREATE UNIQUE INDEX "tenant_identity_providers_tenant_id_key"
  ON "tenant_identity_providers"("tenant_id");

ALTER TABLE "tenant_identity_providers" ADD CONSTRAINT "tenant_identity_providers_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "tenant_domain_claims" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "domain" CITEXT NOT NULL,
    "verification_token" TEXT NOT NULL,
    "status" "domain_claim_status" NOT NULL DEFAULT 'pending',
    "verified_at" TIMESTAMPTZ(6),
    "last_checked_at" TIMESTAMPTZ(6),
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_domain_claims_pkey" PRIMARY KEY ("id")
);

-- GLOBALLY unique on the domain -- a SECURITY CONTROL, not a convenience.
-- Without it an attacker registers a free organization, claims `victim.com`,
-- and harvests every sign-in redirect and every auto-link for that domain.
CREATE UNIQUE INDEX "tenant_domain_claims_domain_key" ON "tenant_domain_claims"("domain");
CREATE INDEX "tenant_domain_claims_tenant_id_idx"     ON "tenant_domain_claims"("tenant_id");

ALTER TABLE "tenant_domain_claims" ADD CONSTRAINT "tenant_domain_claims_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row-level security, same shape as every other tenant-scoped table. Defence in
-- depth: inert on `dev`, where the connection is a superuser.
ALTER TABLE "tenant_identity_providers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_identity_providers" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "tenant_identity_providers"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);

ALTER TABLE "tenant_domain_claims" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_domain_claims" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "tenant_domain_claims"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
