# Contract: `CredentialCacheInvalidator` port + wiring

No HTTP endpoint changes — this is an internal, in-process contract between two existing modules.

## The interface

```ts
// apps/core-api/src/signals/credential-cache-invalidator.port.ts
export interface CredentialCacheInvalidator {
  /** Drop every cached, per-organization resolution/listing entry that could be
   * stale as a result of a save or removal affecting this (tenantId, integrationId).
   * Synchronous, no I/O, must never throw in a way the caller cannot safely
   * catch-and-log without rolling back the write that triggered it. */
  invalidate(tenantId: string, integrationId: string): void;
}

export const CREDENTIAL_CACHE_INVALIDATOR = Symbol('CREDENTIAL_CACHE_INVALIDATOR');
```

## `TenantCredentialResolver` implements it

```ts
// apps/core-api/src/signals/tenant-credential-resolver.ts (additive method)
invalidate(tenantId: string, integrationId: string): void {
  const prefix = `${tenantId}|${integrationId}|`;
  for (const key of this.cache.keys()) {
    if (key.startsWith(prefix)) this.cache.delete(key);
  }
  this.sourceCache.delete(TenantCredentialResolver.key(tenantId, '*sources*', ''));
  this.connectionsCache.delete(TenantCredentialResolver.key(tenantId, '*connections*', ''));
}
```

## The `@Global()` wiring module

```ts
// apps/core-api/src/signals/credential-invalidation.module.ts
@Global()
@Module({
  imports: [TenantSignalsModule],
  providers: [{ provide: CREDENTIAL_CACHE_INVALIDATOR, useExisting: TenantCredentialResolver }],
  exports: [CREDENTIAL_CACHE_INVALIDATOR],
})
export class CredentialInvalidationModule {}
```

Imported once, in `apps/core-api/src/app.module.ts`, alongside the existing `IntegrationsModule`/
`SignalsModule` imports.

## The consumer

```ts
// apps/core-api/src/integrations/integrations.service.ts (constructor addition)
constructor(
  ...,
  @Optional() @Inject(CREDENTIAL_CACHE_INVALIDATOR)
  private readonly invalidator?: CredentialCacheInvalidator,
) {}
```

```ts
// after a successful store.save(...) in configure(), and after store.remove(...) in removeConnection():
try {
  this.invalidator?.invalidate(tenantId, id);
} catch (e) {
  this.logger.warn(`credential-cache invalidation failed for "${id}": ${(e as Error).message}`);
}
```

## Back-compat / isolation guarantee

- `IntegrationsModule` instantiated without `CredentialInvalidationModule` loaded (e.g. an existing
  isolated test) resolves `invalidator` to `undefined` — `configure()`/`removeConnection()` behave
  exactly as they do today, no throw, no behavior change beyond the (absent) invalidation call.
- `clearCache()` (the existing blunt, whole-cache-flush hook) is untouched and remains available for
  tests; it does **not** become a production call site — `invalidate(tenantId, integrationId)` is
  the only method any production code path calls.
- No route, request, or response shape changes anywhere in this contract — purely an internal
  wiring change.

## Failure modes

- `invalidate()` finding nothing to delete for a `(tenantId, integrationId)` with no cached state:
  silent no-op, not an error (Edge Case: revoking a never-resolved connection).
- `invalidate()` (hypothetically) throwing: caught and logged by the caller; the triggering
  `save()`/`remove()` has already completed and its result is returned to the caller unaffected
  (FR-006/SC-005).
