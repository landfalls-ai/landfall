-- Feature 042 -- the hosted manager connector's OAuth authorization-server state.
--
-- NUMBERED 0021, NOT 0018. The plan and data-model say `0018_mcp_oauth`; 0018,
-- 0019 and 0020 were taken by features 043 and 037 between 042's planning and
-- its implementation, and main's head is `0020_org_sso_policy`. Renumbering is
-- the only correct resolution -- Prisma applies migrations in lexical order.
--
-- Feature 030 needed no tables only because it named Keycloak as the
-- authorization server, so Keycloak held this state. Removing that dependency
-- is the whole point of 042 (`dev` has no Keycloak, and after feature 043
-- customer organizations must never be brokered through it), so the state moves
-- here. Three small tables. NO INCIDENT DATA IS STORED: every read remains a
-- projection of the existing event store.

-- ---------------------------------------------------------------------------
-- A registered assistant application (RFC 7591).
--
-- Deliberately NOT tenant-scoped, and therefore carrying NO RLS POLICY: a client
-- registers before it knows which organization a user will consent for, and one
-- Claude installation may be consented into several organizations. Tenant
-- scoping lives on the grant, never on the client. The row holds no tenant data.
-- A REGISTERED CLIENT CONFERS NO ACCESS -- a human must still sign in and consent.
-- ---------------------------------------------------------------------------
CREATE TABLE "mcp_oauth_clients" (
    "id" UUID NOT NULL,
    "client_id" TEXT NOT NULL,
    -- SELF-DECLARED by the client. Attacker-controlled text: sanitized and
    -- capped on write, shown on the consent screen as UNVERIFIED.
    "client_name" TEXT NOT NULL,
    -- Validated by `enforceSafeRegistration` before insert: https any host,
    -- http LOOPBACK ONLY (RFC 8252 s7.3), or a reverse-DNS private scheme.
    "redirect_uris" TEXT[] NOT NULL,
    "grant_types" TEXT[] NOT NULL,
    "response_types" TEXT[] NOT NULL,
    "token_endpoint_auth_method" TEXT NOT NULL,
    "scopes" TEXT[] NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "mcp_oauth_clients_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "mcp_oauth_clients_client_id_key" ON "mcp_oauth_clients"("client_id");
CREATE INDEX "mcp_oauth_clients_expires_at_idx" ON "mcp_oauth_clients"("expires_at");

-- ---------------------------------------------------------------------------
-- A one-time authorization code. Lives 60 seconds.
-- THE CODE ITSELF IS NEVER STORED -- only its SHA-256 digest, so a database read
-- cannot mint a token.
-- ---------------------------------------------------------------------------
CREATE TABLE "mcp_authorization_codes" (
    "id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "redirect_uri" TEXT NOT NULL,
    "code_challenge" TEXT NOT NULL,
    "resource" TEXT NOT NULL,
    "incident_id" UUID,
    "scopes" TEXT[] NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    -- Single use, enforced by a conditional UPDATE on `consumed_at IS NULL`, so
    -- two concurrent exchanges cannot both succeed.
    "consumed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mcp_authorization_codes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "mcp_authorization_codes_code_hash_key" ON "mcp_authorization_codes"("code_hash");
CREATE INDEX "mcp_authorization_codes_expires_at_idx" ON "mcp_authorization_codes"("expires_at");

ALTER TABLE "mcp_authorization_codes" ADD CONSTRAINT "mcp_authorization_codes_client_id_fkey"
  FOREIGN KEY ("client_id") REFERENCES "mcp_oauth_clients"("client_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- One manager's approved connection -- the unit of revocation.
-- ---------------------------------------------------------------------------
CREATE TABLE "mcp_grants" (
    "id" UUID NOT NULL,
    "client_id" TEXT NOT NULL,
    -- THE ORGANIZATION THIS CONNECTION MAY READ. Never widened after issue.
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    -- Non-null => this connection may read that ONE incident only (FR-033).
    "incident_id" UUID,
    "resource" TEXT NOT NULL,
    "scopes" TEXT[] NOT NULL,
    -- SHA-256 of the CURRENT refresh token, rotated on every use.
    "refresh_token_hash" TEXT,
    -- The immediately-prior hash, kept for REUSE DETECTION.
    "previous_refresh_hash" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "mcp_grants_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "mcp_grants_tenant_id_idx"         ON "mcp_grants"("tenant_id");
CREATE INDEX "mcp_grants_user_id_idx"           ON "mcp_grants"("user_id");
CREATE INDEX "mcp_grants_refresh_token_hash_idx" ON "mcp_grants"("refresh_token_hash");

ALTER TABLE "mcp_grants" ADD CONSTRAINT "mcp_grants_client_id_fkey"
  FOREIGN KEY ("client_id") REFERENCES "mcp_oauth_clients"("client_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mcp_grants" ADD CONSTRAINT "mcp_grants_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row-level security on the tenant-scoped tables, same shape as every other.
-- DEFENCE IN DEPTH ONLY: `dev`'s DATABASE_URL is a Postgres superuser, and
-- Postgres exempts superusers from RLS, so this is INERT on the one environment
-- this feature is verified against. Every query in the connector therefore
-- carries an EXPLICIT tenant filter as the operative isolation, not as a
-- redundancy (research D16.4, and specs/OPEN-WORK.md).
ALTER TABLE "mcp_grants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mcp_grants" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "mcp_grants"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);

ALTER TABLE "mcp_authorization_codes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mcp_authorization_codes" FORCE ROW LEVEL SECURITY;
-- The authorization code is created and consumed OUTSIDE any tenant context
-- (the token endpoint is authenticated by the client, not by a session), so the
-- policy permits access when no tenant is set and constrains it when one is.
CREATE POLICY "tenant_isolation" ON "mcp_authorization_codes"
  USING (current_setting('app.tenant_id', true) IS NULL
         OR current_setting('app.tenant_id', true) = ''
         OR "tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (current_setting('app.tenant_id', true) IS NULL
         OR current_setting('app.tenant_id', true) = ''
         OR "tenant_id" = current_setting('app.tenant_id', true)::uuid);
