# Data Model: Record Health at Configure Time

## No new entity, no new field, no migration

This feature reads and writes fields that already exist on `IntegrationConfig` (feature 041/046):

- `lastHealthStatus: 'connected' | 'failed' | null`
- `lastHealthCheckAt: DateTime | null`

Both are already written by the existing `PrismaConfigStore.recordHealth()` (`apps/core-api/src/integrations/prisma-config-store.ts:216-229`). This feature adds a second, conditional call site for that same method, inside `IntegrationsService.configure()`, immediately after a successful save. No column, index, or table changes.

## Entities touched, summarized

| Entity | Change |
|---|---|
| `IntegrationConfig` (existing Prisma model) | No schema change. Existing `lastHealthStatus`/`lastHealthCheckAt` fields are now also populated at the moment of a verified `configure()` call, in addition to the existing manual-recheck path (and, from sibling story #325, the scheduled sweep). |

## Control flow (not a data model change, included for clarity)

```
configure(slug, id, config, options)
  ├─ validate config, resolve connectionId, resolve tenantId
  ├─ single-connection-provider cap check (unchanged)
  ├─ if VERIFY_BEFORE_SAVE.has(id):
  │     check = registry.runHealthCheck(id, config, {tenantId})
  │     if check.status !== 'connected': throw (unchanged — nothing written, story ends here)
  ├─ store.save(tenantId, {...})                         # unchanged
  ├─ NEW: if VERIFY_BEFORE_SAVE.has(id):
  │     store.recordHealth(tenantId, id, connectionId, check.status, check.checkedAt)
  └─ return {...}                                          # unchanged response shape
```
