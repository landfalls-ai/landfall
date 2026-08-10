# Data Model: Propagate credential invalidation to every replica

No database schema, migration, or persisted entity is introduced by this story — every "entity"
below is an in-memory or on-the-wire shape, consistent with FR-011 (no new infrastructure/store)
and the story's own framing of this as a cache-coherence signal, not incident or tenant state.

## `InvalidationMessage` (wire shape, published to Redis)

The complete payload published to and received from the `credential-cache-invalidation` Redis
pub/sub channel.

| Field | Type | Notes |
|---|---|---|
| `tenantId` | `string` | The organization whose cached credential state may be stale. Validated on receipt via the existing `assertTenantId` (`@landfall/persistence`) — must be a UUID. |
| `integrationId` | `string` | Which stored integration changed (e.g. `aws`, `datadog`, `coralogix`) — the same `integrationId` `TenantCredentialResolver.invalidate(tenantId, integrationId)` already takes. Validated on receipt against `^[A-Za-z0-9_-]{1,64}$` (mirrors `assertConnectionId`'s shape). |

Deliberately **no other field**. No credential value, secret value, access key, session token, or
free-form object can appear here — enforced structurally by the type (FR-003), and asserted by a
test that captures every published payload during scenarios using realistic secret-shaped stored
values and fails if anything beyond these two identifiers appears (SC-003).

Never persisted anywhere; never appended to any incident timeline; exists only for the duration of
one publish → deliver → process cycle (Redis pub/sub is fire-and-forget by design — there is no
Postgres table, no Prisma model, and no migration for this feature).

## Relationship to story #308's existing entities

This story adds no new entity to and does not modify the shape of:

- **Cached credential resolution** (`CacheEntry` in `tenant-credential-resolver.ts`) — the thing
  being invalidated, unchanged.
- **Cached capability listing** / **Cached connection listing** (`sourceCache` /
  `connectionsCache`) — also unchanged; both are already cleared by the existing
  `TenantCredentialResolver.invalidate(tenantId, integrationId)` method this story's receipt path
  calls, unmodified.

`InvalidationMessage` is purely an on-the-wire *pointer* to which `(tenantId, integrationId)` pair
should have its already-defined local invalidation re-run on a receiving replica — it carries no
copy of, and no reference into, any of the cached state itself.
