-- Feature 041 (GitHub issue #120): durable per-tenant integration configuration.
-- Replaces the dev-only InMemoryConfigStore. NON-SECRET config + health history
-- only -- secret VALUES go to the external secret manager (SecretsBackend port),
-- never a column here. Tenant-scoped + RLS, identical in shape to
-- `slo_definitions` (0011) and `incidents` (0001_init).

CREATE TABLE "integration_configs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "integration_id" TEXT NOT NULL,
    "configured" BOOLEAN NOT NULL DEFAULT true,
    "non_secrets" JSONB NOT NULL,
    "secret_keys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "secret_ref" TEXT,
    "configured_at" TIMESTAMPTZ(6) NOT NULL,
    "last_health_check_at" TIMESTAMPTZ(6),
    "last_health_status" TEXT,

    CONSTRAINT "integration_configs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "integration_configs_tenant_id_integration_id_key"
  ON "integration_configs"("tenant_id", "integration_id");
CREATE INDEX "integration_configs_tenant_id_idx" ON "integration_configs"("tenant_id");

ALTER TABLE "integration_configs" ADD CONSTRAINT "integration_configs_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "integration_configs"
  ADD CONSTRAINT "integration_configs_last_health_status_check"
  CHECK ("last_health_status" IS NULL OR "last_health_status" IN ('connected', 'failed'));

-- Row-level security: identical shape to every other tenant table.
ALTER TABLE "integration_configs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "integration_configs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "integration_configs"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
