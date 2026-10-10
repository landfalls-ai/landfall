-- 0076_platform_settings: specs/20261010-cost-guardrails (review M3 of PR #2354).
--
-- Platform wide settings an OPERATOR changes at runtime, without a deploy and without restarting a
-- container. The first and only use is the AI kill switch: a row with key 'ai_enabled' and value 'false'
-- stops every model call within seconds. The environment variable AI_ENABLED stays the BOOT DEFAULT (what
-- applies when there is no row), so a restart behaves as it always did.
--
-- Why a database row rather than the environment: an environment value reaches a container only through
-- the SSM parameter, a re-rendered .env and a service restart, and on this deployment a restart of all
-- services at once has wedged the instance before (docs/runbooks/ai-guardrails.md). An emergency stop must
-- not depend on that.
--
-- Global, like users: no tenant, so no RLS. The application role may only READ it. The default privileges of
-- 0006 grant every later table to landfall_app in full, so INSERT, UPDATE and DELETE are revoked explicitly:
-- nothing the application does, and so nothing a tenant can reach, can flip the switch. An operator, as the
-- database owner, writes it with SQL.

CREATE TABLE "platform_settings" (
  "key"        TEXT NOT NULL,
  "value"      TEXT NOT NULL,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_by" TEXT,

  CONSTRAINT "platform_settings_pkey" PRIMARY KEY ("key")
);

GRANT SELECT ON "platform_settings" TO "landfall_app";
REVOKE INSERT, UPDATE, DELETE ON "platform_settings" FROM "landfall_app";
