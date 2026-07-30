-- Migration 0013: native email+password auth (feature 037).
--
-- 1) Nullable password hash on users. NOT tenant-scoped (users aren't
--    tenant-scoped either). Null means "no native password set" — Keycloak-SSO
--    and magic-link-only accounts stay null and must always be rejected by
--    password login, never treated as a wildcard match.
ALTER TABLE "users" ADD COLUMN "password_hash" TEXT;

-- 2) Single-use, time-limited password-reset tokens. Structurally identical to
--    magic_link_tokens (0002) but a separate table: reset is a two-step
--    request -> confirm flow, distinct from magic-link's one-step consumption.
CREATE TABLE "password_reset_tokens" (
    "id" UUID NOT NULL,
    "email" CITEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "consumed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "password_reset_tokens_token_hash_key" ON "password_reset_tokens" ("token_hash");
CREATE INDEX "password_reset_tokens_email_idx" ON "password_reset_tokens" ("email");
