-- Feature 046 (FR-021): an organization may configure MORE THAN ONE connection
-- for the same provider -- several AWS accounts, and by the same rule several
-- Datadog or Slack connections. Two places enforced one-per-provider; this is
-- the first of them. (The second is `secretRef()`, which gains a connection
-- discriminator in the same change -- see specs/046 data-model.md §2.)
--
-- Additive and backfilling in place. Existing rows take `connection_id =
-- 'default'`, whose computed secret path is BYTE-IDENTICAL to the legacy one,
-- so no secret is renamed, no secret is orphaned, and no administrator re-enters
-- an API key (FR-025/SC-012). NO CREDENTIAL COLUMN IS ADDED -- credential values
-- stay in the SecretsBackend and never touch Postgres (FR-032/SC-016).

ALTER TABLE "integration_configs"
  ADD COLUMN "connection_id" TEXT NOT NULL DEFAULT 'default';

-- Human-meaningful name for a connection ("AWS - production"). FR-022: labels
-- are FOR HUMANS and are never used as an identifier in the resolution path.
ALTER TABLE "integration_configs" ADD COLUMN "label" TEXT;

-- A connection id becomes a path segment in a secret-manager entry name, so it
-- is constrained here as well as in application code -- defence in depth against
-- a path-escaping id ever reaching the secret store.
ALTER TABLE "integration_configs"
  ADD CONSTRAINT "integration_configs_connection_id_check"
  CHECK ("connection_id" ~ '^[A-Za-z0-9_-]{1,64}$');

DROP INDEX "integration_configs_tenant_id_integration_id_key";

CREATE UNIQUE INDEX "integration_configs_tenant_id_integration_id_connection_id_key"
  ON "integration_configs"("tenant_id", "integration_id", "connection_id");
