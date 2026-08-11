-- Feature 104: refresh capability for the CLI's browser-handoff session
-- (feature 103). One row per `landfall login`. Mirrors `mcp_grants`'
-- refresh-token columns (0021) on purpose — rotate on every use,
-- `previous_refresh_hash` kept ONLY for reuse detection.
--
-- RLS policy shape: same "permissive when no tenant context is set" policy
-- `api_keys` (0034) and `mcp_authorization_codes` (0021) already use, and for
-- the identical reason — a presented refresh token is looked up by its hash
-- BEFORE any tenant context exists, since resolving that lookup is what
-- establishes the caller's org pin (or confirms there isn't one). Every
-- write (mint/rotate/revoke) DOES run with a resolved actor already known,
-- but the verification READ that starts a refresh cannot presuppose a
-- tenant filter. `tenant_id` is nullable — see column comment.

CREATE TABLE "cli_refresh_chains" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    -- Nullable: set for a tenant-OIDC-pinned session (043/081), absent for a
    -- native session that legitimately spans every organization its owner
    -- belongs to — mirrors `mint_cli_session`'s existing pinned/unpinned split.
    "tenant_id" UUID,
    -- How the ORIGINAL session authenticated; carried into every refreshed
    -- access token unchanged (FR-005).
    "amr" TEXT NOT NULL,
    -- organizations.session_generation as of the last successful mint/
    -- refresh; null for an unpinned chain. Compared against a FRESH read of
    -- the organization's CURRENT generation on every refresh, the same
    -- "stamped once, compared fresh" pattern the access token's own sgen
    -- claim already uses (research.md R5).
    "sgen" INTEGER,
    "refresh_token_hash" TEXT NOT NULL,
    "previous_refresh_hash" TEXT,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "cli_refresh_chains_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "cli_refresh_chains_refresh_token_hash_key" ON "cli_refresh_chains"("refresh_token_hash");
CREATE INDEX "cli_refresh_chains_tenant_id_idx" ON "cli_refresh_chains"("tenant_id");
CREATE INDEX "cli_refresh_chains_user_id_idx" ON "cli_refresh_chains"("user_id");

ALTER TABLE "cli_refresh_chains" ADD CONSTRAINT "cli_refresh_chains_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cli_refresh_chains" ADD CONSTRAINT "cli_refresh_chains_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level security: same permissive-when-unset shape as `api_keys` (0034)
-- and `mcp_authorization_codes` (0021) — see header comment above.
ALTER TABLE "cli_refresh_chains" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "cli_refresh_chains" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "cli_refresh_chains"
  USING (current_setting('app.tenant_id', true) IS NULL
         OR current_setting('app.tenant_id', true) = ''
         OR "tenant_id" IS NULL
         OR "tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (current_setting('app.tenant_id', true) IS NULL
         OR current_setting('app.tenant_id', true) = ''
         OR "tenant_id" IS NULL
         OR "tenant_id" = current_setting('app.tenant_id', true)::uuid);
