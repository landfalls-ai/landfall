# Data Model: Scheduled Credential Re-Verification Sweep

## No new Prisma model, no schema-level migration to `integration_configs`

This feature reads and writes fields that already exist on `IntegrationConfig` (feature 041/046):

- `lastHealthStatus: 'connected' | 'failed' | null`
- `lastHealthCheckAt: DateTime | null`

Both are already written by the existing `PrismaConfigStore.recordHealth()` (`apps/core-api/src/integrations/prisma-config-store.ts:216-229`), which this feature calls again from a new caller. No column changes.

## One new database object: a `SECURITY DEFINER` tenant-discovery function

A new migration adds a single SQL function, following migration `0012_slo_tenant_discovery`'s exact shape:

```sql
CREATE OR REPLACE FUNCTION "landfall_list_configured_integration_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM integration_configs WHERE configured = true;
$$;

GRANT EXECUTE ON FUNCTION "landfall_list_configured_integration_tenant_ids"() TO "landfall_app";
```

This is the only durable schema change. It exposes `tenant_id` values only — never a row, never a credential, never a health status — so it carries no new information-disclosure surface beyond "this tenant has at least one configured connection," which is already visible to anyone with admin access to that tenant's own integrations page.

## In-memory / Redis-only state (not persisted to Postgres)

### `IntegrationSweepLock` (Redis)

A single Redis key (e.g. `integrations:health-sweep:tick-lock`), holding an opaque per-attempt token, with a TTL shorter than the sweep interval. Not a Prisma-modeled entity — it is transient coordination state, structurally identical in shape to `SloBurnRateCache`'s existing `slo:evaluator:tick-lock` key (`apps/core-api/src/slo/slo-burn-rate.cache.ts:38`). Acquired at the start of a sweep tick, released as soon as that tick's work finishes (or expires via TTL on crash).

### Sweep Run (conceptual only)

Not a stored entity. A "sweep run" is fully described by: which tick fired (implicit, from the cron schedule), which replica acquired the lock (the lease's own token), and the set of `recordHealth` writes it produced — each of which is already visible via the connection's own `lastHealthCheckAt`. No separate run-log table is introduced; if a future story needs sweep-run history/observability, that is a new, explicitly separate concern (structured logging already emits one line per tick, per the existing precedents' `this.logger.log(...)` convention).

## Entities touched, summarized

| Entity | Change |
|---|---|
| `IntegrationConfig` (existing Prisma model) | No schema change. Existing `lastHealthStatus`/`lastHealthCheckAt` fields gain a second, scheduled writer via the existing `recordHealth()` method — same shape as a manual re-check's write. |
| `landfall_list_configured_integration_tenant_ids()` (new SQL function) | New. Tenant-id-only enumeration for the sweep's cross-tenant loop, mirroring `landfall_list_slo_tenant_ids()`. |
| Redis lease key (new, not a Prisma entity) | New. Cross-replica single-flight coordination, mirroring `SloBurnRateCache`'s existing tick lock. |
