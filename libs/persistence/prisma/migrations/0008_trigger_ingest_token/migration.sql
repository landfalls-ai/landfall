-- Feature 002 / T006: per-organization trigger ingest token.
-- Automated incident triggers (Datadog webhook / CloudWatch-alarm SNS) authenticate
-- with a per-tenant ingest token. Only the SHA-256 hash of the token is persisted
-- here; the raw token is returned to the admin exactly once at (re)issue time and
-- never stored. NULL = automated triggers disabled for the org. Mirrors
-- `scim_token_hash` (migration 0005).
ALTER TABLE "organizations" ADD COLUMN "trigger_ingest_token_hash" TEXT;
