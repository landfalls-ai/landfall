# Data Model: Invalidate the resolved-credential cache on save and on remove

No migration, no new Prisma model, no new database table, no change to any persisted row shape.
Every entity below is in-process, transient state — the whole feature is about correctly clearing
it, not storing anything new.

## `CredentialCacheInvalidator` (new port interface)

A minimal contract, defined once so `IntegrationsService` can depend on an abstraction rather than
the concrete `TenantCredentialResolver` class (avoiding the module cycle — see research.md R3).

| Member | Type | Notes |
|---|---|---|
| `invalidate(tenantId, integrationId)` | `(string, string) => void` | Synchronous — no I/O, no promise. Called after a successful `save()`/`remove()`. |

## `CREDENTIAL_CACHE_INVALIDATOR` (new DI token)

An injection token (a `Symbol` or `InjectionToken`, matching the existing convention of
`CONFIG_STORE` in `apps/core-api/src/integrations/config-store.token.ts`) that resolves to a
`CredentialCacheInvalidator`. Bound to the existing `TenantCredentialResolver` instance via
`useExisting` in the new `@Global()` module (research.md R3) — no new class implements the
interface; `TenantCredentialResolver` gains one new public method that satisfies it.

## Existing entities this feature reads and clears, unchanged in shape

- **`TenantCredentialResolver.cache`** (existing `Map<string, CacheEntry>`): keyed
  `` `${tenantId}|${integrationId}|${connectionId}|${accountId}` ``. This feature adds no new key
  shape — `invalidate()` performs a prefix match on the existing key format and deletes matching
  entries; it does not change what a key looks like or what a `CacheEntry` holds.
- **`TenantCredentialResolver.sourceCache`** (existing `Map`): one entry per tenant, keyed by a
  fixed sentinel. `invalidate()` deletes the tenant's single entry unconditionally (any integration
  change could affect which sources resolve).
- **`TenantCredentialResolver.connectionsCache`** (existing `Map`, added by feature 079 — verified
  live during research, R1): one entry per tenant, keyed by a fixed sentinel. `invalidate()` deletes
  the tenant's single entry unconditionally, for the same reason as `sourceCache`.

## Validation / invariants (traced to FRs and edge cases)

- `invalidate(tenantId, integrationId)` called with a `(tenantId, integrationId)` pair that has
  nothing cached is a no-op — no error, no side effect beyond a (missing) delete (Edge Case: a
  revocation of a never-resolved connection).
- `invalidate()` never touches a `cache`/`sourceCache`/`connectionsCache` entry belonging to a
  different `tenantId` (FR-003/SC-003) — enforced by the prefix always beginning with the exact
  `tenantId` string, never a substring or pattern that could cross a tenant boundary (e.g. tenant
  id `"acme"` must not match a stored key for tenant id `"acme-2"` — the prefix match includes the
  trailing `|` separator specifically to prevent this class of collision).
- `invalidate()` throwing (in principle; it performs no I/O today) must never propagate out of
  `IntegrationsService.configure()`/`.removeConnection()` and must never cause the underlying
  `store.save()`/`store.remove()` — both already completed by the time `invalidate()` runs — to be
  treated as failed (FR-006/SC-005).
- `CREDENTIAL_CACHE_TTL_MS` is untouched — its value, its meaning, and every existing consumer of it
  are unchanged (FR-007).
