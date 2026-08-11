-- Feature 105 (2026-08-11): the poll side of the CLI browser-handoff, added
-- alongside the existing localhost-push mechanism after discovering the push
-- is unusable in Safari (WebKit refuses an https: page's fetch() to any
-- http: target outright, no loopback exemption). `POST /auth/cli-handoff`
-- stores one of these (best-effort) so the CLI can retrieve the SAME result
-- over an ordinary server-to-server HTTPS poll instead, entirely outside the
-- browser.
--
-- Stores CLAIMS, not a minted token — mirrors `mcp_authorization_codes`'
-- established shape (an intent record, exchanged once, later) rather than
-- parking a live bearer/refresh credential at rest.
--
-- RLS policy shape: identical "permissive when no tenant context is set"
-- policy `cli_refresh_chains` (0035) and `mcp_authorization_codes` (0021)
-- already use, for the same reason — a presented nonce is looked up BEFORE
-- any tenant context exists, since resolving that lookup is part of what
-- establishes the caller's org pin (or confirms there isn't one).

CREATE TABLE "cli_handoff_grants" (
    "id" UUID NOT NULL,
    -- SHA-256 of the CLI-generated nonce. The nonce itself is the redemption
    -- credential (no session/auth on the poll route) — mirrors
    -- `mcp_authorization_codes`' exchange model.
    "nonce_hash" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "org_slug" TEXT,
    -- Present only for a tenant-OIDC-pinned browser session — mirrors
    -- `mint_cli_session`'s own pinned/unpinned split.
    "inherited_tid" UUID,
    "inherited_amr" TEXT,
    -- Short — matches the CLI's own overall handoff timeout, not the 1-hour
    -- session TTL. This is a pending-handoff window, not a session.
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Single use, enforced by a conditional UPDATE ... WHERE consumed_at IS
    -- NULL (same discipline as mcp_authorization_codes.consumed_at).
    "consumed_at" TIMESTAMPTZ(6),

    CONSTRAINT "cli_handoff_grants_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "cli_handoff_grants_nonce_hash_key" ON "cli_handoff_grants"("nonce_hash");
CREATE INDEX "cli_handoff_grants_inherited_tid_idx" ON "cli_handoff_grants"("inherited_tid");
CREATE INDEX "cli_handoff_grants_user_id_idx" ON "cli_handoff_grants"("user_id");
CREATE INDEX "cli_handoff_grants_expires_at_idx" ON "cli_handoff_grants"("expires_at");

ALTER TABLE "cli_handoff_grants" ADD CONSTRAINT "cli_handoff_grants_inherited_tid_fkey"
  FOREIGN KEY ("inherited_tid") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cli_handoff_grants" ADD CONSTRAINT "cli_handoff_grants_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level security: same permissive-when-unset shape as `cli_refresh_chains`
-- (0035) and `mcp_authorization_codes` (0021) — see header comment above.
ALTER TABLE "cli_handoff_grants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "cli_handoff_grants" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "cli_handoff_grants"
  USING (current_setting('app.tenant_id', true) IS NULL
         OR current_setting('app.tenant_id', true) = ''
         OR "inherited_tid" IS NULL
         OR "inherited_tid" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (current_setting('app.tenant_id', true) IS NULL
         OR current_setting('app.tenant_id', true) = ''
         OR "inherited_tid" IS NULL
         OR "inherited_tid" = current_setting('app.tenant_id', true)::uuid);
