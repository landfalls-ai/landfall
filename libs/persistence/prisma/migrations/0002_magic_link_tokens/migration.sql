-- Migration 0002: app-level magic-link tokens for native onboarding auth.
-- NOT tenant-scoped (issued pre-organization, keyed by email) — no RLS policy.

CREATE TABLE "magic_link_tokens" (
    "id" UUID NOT NULL,
    "email" CITEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "consumed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "magic_link_tokens_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "magic_link_tokens_token_hash_key" ON "magic_link_tokens" ("token_hash");
CREATE INDEX "magic_link_tokens_email_idx" ON "magic_link_tokens" ("email");
