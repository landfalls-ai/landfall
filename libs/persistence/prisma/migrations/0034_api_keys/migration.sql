-- Feature 102: personal, named, revocable CLI/API credentials.
--
-- THE RAW SECRET IS NEVER STORED — only its SHA-256 digest ("key_hash"),
-- exactly like `mcp_authorization_codes.code_hash` (0021). `last_four` exists
-- purely so the owner can recognize "which key is this" in the list UI; it is
-- never enough to reconstruct or redisplay the key.
--
-- RLS policy shape: this table needs the SAME "permissive when no tenant
-- context is set" policy as `mcp_authorization_codes` (0021), not the strict
-- single-tenant-only policy most tables use (e.g. `voice_recordings`, 0027).
-- The reason is identical to that table's: a presented API key is looked up
-- by its hash BEFORE any tenant context exists — verification is what
-- ESTABLISHES the caller's tenant pin, so it cannot presuppose one. Every
-- write (create/list/revoke) DOES run inside an already-resolved tenant
-- context (the caller is signed in and has picked an organization), so those
-- paths are unaffected by the permissive branch.

CREATE TABLE "api_keys" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "key_hash" TEXT NOT NULL,
    "last_four" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "api_keys_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "api_keys_key_hash_key" ON "api_keys"("key_hash");
CREATE INDEX "api_keys_tenant_id_user_id_idx" ON "api_keys"("tenant_id", "user_id");
CREATE INDEX "api_keys_tenant_id_idx" ON "api_keys"("tenant_id");

ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level security: same permissive-when-unset shape as
-- `mcp_authorization_codes` (0021) — see header comment above.
ALTER TABLE "api_keys" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "api_keys" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "api_keys"
  USING (current_setting('app.tenant_id', true) IS NULL
         OR current_setting('app.tenant_id', true) = ''
         OR "tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (current_setting('app.tenant_id', true) IS NULL
         OR current_setting('app.tenant_id', true) = ''
         OR "tenant_id" = current_setting('app.tenant_id', true)::uuid);
