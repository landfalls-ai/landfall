-- 0075_email_verification: specs/20261010-cost-guardrails (tasks C1).
--
-- Email verification for accounts that register with a password. Until now `users.email_verified` was
-- set true only by SCIM and tenant-IdP sign-in, so a password signup was never verified and nothing sent
-- a verification email. This adds the token the email carries.
--
-- Structurally the same as password_reset_tokens (0013): a single-use, time-limited, hashed token. It
-- is global, like users: there is no tenant on an account, so no RLS, and landfall_app already holds
-- table-level grants through the default privileges of 0006.
--
-- Only the SHA-256 hash of the token is stored, never the token. A row is consumed (consumed_at set),
-- never deleted, so a replayed link is distinguishable from an unknown one in the audit trail.

CREATE TABLE "email_verification_tokens" (
  "id"          UUID NOT NULL,
  "user_id"     UUID NOT NULL,
  "email"       CITEXT NOT NULL,
  "token_hash"  TEXT NOT NULL,
  "expires_at"  TIMESTAMPTZ(6) NOT NULL,
  "consumed_at" TIMESTAMPTZ(6),
  "created_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "email_verification_tokens_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "email_verification_tokens_token_hash_key" ON "email_verification_tokens"("token_hash");
CREATE INDEX "email_verification_tokens_user_id_idx" ON "email_verification_tokens"("user_id");

ALTER TABLE "email_verification_tokens" ADD CONSTRAINT "email_verification_tokens_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON "email_verification_tokens" TO "landfall_app";
