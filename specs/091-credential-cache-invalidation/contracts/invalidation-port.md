# Contract: `CredentialCacheInvalidator` hub + wiring

No HTTP endpoint changes — this is an internal, in-process contract among modules that already
exist.

**2026-09-11 REWRITE (senior design review M1, empirically verified)**: the `@Global()` +
`useExisting: TenantCredentialResolver` + `@Optional()` design below this line in every prior
revision of this file DEADLOCKS NestJS bootstrap — reproduced against this repo's real
`@nestjs/core@11.1.28` install. It closed a real provider-graph cycle (`PrismaConfigStore →
CREDENTIAL_CACHE_INVALIDATOR → TenantCredentialResolver → CONFIG_STORE → PrismaConfigStore`) that
`@Global()`'s module-level fix does nothing to prevent. This file is fully replaced with the
dependency-free hub design below (research.md R3). It also folds in M2 (Slack/PagerDuty), M3 (the
real-graph wiring test), S1 (`finally`-block invalidation), and S3 (token file location).

## The port (S3: lives next to `config-store.token.ts`, not under `signals/`)

```ts
// apps/core-api/src/integrations/credential-cache-invalidator.token.ts
//
// Zero imports, deliberately (S3): PrismaConfigStore (in this same directory) depends on this
// file, and integrations.module.ts's own header comment documents that an import FROM
// integrations/ TO signals/ would close a real 3-module cycle (SignalsModule →
// TenantSignalsModule → IntegrationsModule → SignalsModule). Keeping this file interface+Symbol
// only, with nothing to import, means it can never become the edge that recreates that cycle.
export type CredentialInvalidationCallback = (tenantId: string, integrationId: string) => void;

export interface CredentialCacheInvalidator {
  /** Called once, by each cache that wants to be told about a save/remove. */
  register(callback: CredentialInvalidationCallback): void;
  /** Called by a ConfigStore write path after (or, per S1, regardless of) its own
   * write completing. Synchronous, no I/O — invokes every registered callback,
   * catching and logging any individual callback's own failure so one broken
   * registrant cannot stop the others from running. */
  invalidate(tenantId: string, integrationId: string): void;
}

export const CREDENTIAL_CACHE_INVALIDATOR = Symbol('CREDENTIAL_CACHE_INVALIDATOR');
```

## The hub — a dependency-free `@Injectable()` (the M1 fix)

```ts
// apps/core-api/src/integrations/credential-invalidation-hub.ts
import { Injectable, Logger } from '@nestjs/common';
import type { CredentialCacheInvalidator, CredentialInvalidationCallback } from './credential-cache-invalidator.token';

/**
 * ZERO constructor parameters — this is the whole fix for M1. A provider with no
 * dependencies of its own can never sit on a construction-order cycle: whatever
 * injects it, and whatever it registers, are two edges that never have to meet
 * at a shared ordering constraint. Contrast the REJECTED design this replaces:
 * `{ provide: CREDENTIAL_CACHE_INVALIDATOR, useExisting: TenantCredentialResolver }`
 * bound the token to a class with several of its own dependencies, one of which
 * (CONFIG_STORE -> PrismaConfigStore) closed a real cycle back to the consumer.
 */
@Injectable()
export class CredentialInvalidationHub implements CredentialCacheInvalidator {
  private readonly logger = new Logger(CredentialInvalidationHub.name);
  private readonly registrants = new Set<CredentialInvalidationCallback>();

  register(callback: CredentialInvalidationCallback): void {
    this.registrants.add(callback);
  }

  invalidate(tenantId: string, integrationId: string): void {
    for (const callback of this.registrants) {
      try {
        callback(tenantId, integrationId);
      } catch (error) {
        this.logger.warn(
          `a credential-cache registrant failed to invalidate for integration "${integrationId}": ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }

  /** Test/wiring-proof seam (M3) — number of live registrants. */
  get size(): number {
    return this.registrants.size;
  }
}
```

## The `@Global()` wiring module — now with NO imports of its own

```ts
// apps/core-api/src/integrations/credential-invalidation.module.ts
import { Global, Module } from '@nestjs/common';
import { CredentialInvalidationHub } from './credential-invalidation-hub';
import { CREDENTIAL_CACHE_INVALIDATOR } from './credential-cache-invalidator.token';

@Global()
@Module({
  providers: [{ provide: CREDENTIAL_CACHE_INVALIDATOR, useClass: CredentialInvalidationHub }],
  exports: [CREDENTIAL_CACHE_INVALIDATOR],
})
export class CredentialInvalidationModule {}
```

Imported once, in `apps/core-api/src/app.module.ts`. Because the hub has no dependencies, this module
needs no `imports` array at all — unlike the rejected design, which had to import `TenantSignalsModule`
to reach `TenantCredentialResolver`.

## The registrants

**`TenantCredentialResolver`** registers itself via `TenantSignalsModule`'s existing `useFactory`
provider (unchanged in every other respect) — one more optional injected dependency, and one call
after the resolver is built:

```ts
// apps/core-api/src/signals/tenant-signals.module.ts (factory, additive)
{
  provide: TenantCredentialResolver,
  useFactory: (store, aws, githubAppAuth, config, factories, installs, vendorStatusEntitlement, vendorStatusStore, invalidator?: CredentialCacheInvalidator) => {
    const resolver = new TenantCredentialResolver(store, aws, Date.now, githubAppAuth, config.nodeEnv, factories, installs, vendorStatusEntitlement, vendorStatusStore);
    invalidator?.register((tenantId, integrationId) => resolver.invalidate(tenantId, integrationId));
    return resolver;
  },
  inject: [CONFIG_STORE, AwsIntegrationAdapter, GithubAppAuth, AppConfigService, SourcePluginFactoryRegistry, SourceInstallService, VendorStatusEntitlementService, VendorStatusReadStoreService, { token: CREDENTIAL_CACHE_INVALIDATOR, optional: true }],
}
```

`TenantCredentialResolver.invalidate(tenantId, integrationId)` itself (unchanged from the prior
revision of this contract — the resolver-internal logic was always correct; only the wiring around it
was wrong):

```ts
// apps/core-api/src/signals/tenant-credential-resolver.ts (additive method)
invalidate(tenantId: string, integrationId: string): void {
  const sources = Object.entries(this.sourceMap())
    .filter(([, integration]) => integration === integrationId)
    .map(([source]) => source);
  for (const source of sources) {
    const prefix = `${tenantId}|${source}|`;
    for (const key of this.cache.keys()) {
      if (key.startsWith(prefix)) this.cache.delete(key);
    }
  }
  this.sourceCache.delete(TenantCredentialResolver.key(tenantId, '*sources*', ''));
  this.connectionsCache.delete(TenantCredentialResolver.key(tenantId, '*connections*', ''));
}
```

**`SlackWebhookSecrets`/`PagerDutyWebhookSecrets`** (M2, research.md R7) register the same way, each
filtering the shared callback down to its own integration:

```ts
// apps/core-api/src/triggers/pagerduty-secrets.ts (constructor, additive)
constructor(
  @Inject(CONFIG_STORE) private readonly store: ConfigStore,
  @Optional() @Inject(CREDENTIAL_CACHE_INVALIDATOR) invalidator?: CredentialCacheInvalidator,
) {
  invalidator?.register((tenantId, integrationId) => {
    if (integrationId === INTEGRATION_ID) this.invalidate(tenantId);
  });
}
```

(identically shaped in `slack-secrets.ts`, `INTEGRATION_ID = 'slack'`).

## The consumer that triggers invalidation — `PrismaConfigStore`, in a `finally` (S1)

```ts
// apps/core-api/src/integrations/prisma-config-store.ts (constructor addition)
constructor(
  private readonly prisma: PrismaService,
  private readonly secrets: SecretsBackend,
  private readonly config: AppConfigService,
  @Optional() @Inject(CREDENTIAL_CACHE_INVALIDATOR)
  private readonly invalidator?: CredentialCacheInvalidator,
) {}
private readonly logger = new Logger(PrismaConfigStore.name); // did not exist before this feature
```

```ts
// save(): the existing body (secret write, stale-secret delete, row upsert — UNCHANGED, no
// reordering) is wrapped in try/finally so invalidation runs whether the write succeeded or
// threw (S1 — the secrets backend is mutated BEFORE the row write, so a row-write failure still
// means the credential already changed):
async save(tenantId: string, entry: StoredIntegrationWithSecrets): Promise<void> {
  const connectionId = entry.connectionId || DEFAULT_CONNECTION_ID;
  try {
    /* ...existing body, byte-for-byte unchanged... */
  } finally {
    try {
      this.invalidator?.invalidate(tenantId, entry.integrationId);
    } catch (error) {
      this.logger.warn(`credential-cache invalidation failed for integration "${entry.integrationId}": ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

// remove(): the early `if (!row) return;` stays OUTSIDE the try/finally — no write happened, so
// there is nothing to invalidate (an idempotent double-remove stays a true no-op, not a wasted
// hub broadcast). Once a row is found, everything after it is wrapped the same way as save():
async remove(tenantId: string, integrationId: string, connectionId: string): Promise<void> {
  const row = await withTenant(/* ... */);
  if (!row) return; // idempotent — nothing was ever written, so nothing to invalidate (S1)
  try {
    /* ...existing secret delete + row delete, unchanged... */
  } finally {
    try {
      this.invalidator?.invalidate(tenantId, integrationId);
    } catch (error) {
      this.logger.warn(`credential-cache invalidation failed for integration "${integrationId}": ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

// recordHealth(): DELIBERATELY UNCHANGED, no invalidation call. Health-check timestamp/status
// fields never appear in any of the three cached shapes (`cache`/`sourceCache`/
// `connectionsCache`), so invalidating here would be a pure no-op — recorded so a future
// reviewer does not "fix" this as an oversight (S1).
```

## Back-compat / isolation guarantee

- `PrismaConfigStore` constructed with its original 3 arguments (any existing unit test) resolves
  `invalidator` to `undefined` — `save()`/`remove()` behave exactly as before, no throw.
- `SlackWebhookSecrets`/`PagerDutyWebhookSecrets` constructed with their original single argument
  (confirmed live: `pagerduty-webhook.spec.ts`'s `new PagerDutyWebhookSecrets(s as never)`) behave
  identically — the constructor body's `invalidator?.register(...)` is a no-op on `undefined`.
- `TenantSignalsModule`'s resolver factory, run without `CredentialInvalidationModule` loaded (e.g. a
  hypothetical isolated compile of just `TenantSignalsModule`), resolves the optional inject token to
  `undefined` and skips registration — the resolver itself is unaffected either way.
- `clearCache()` (the existing blunt, whole-cache-flush hook) is untouched and remains available for
  tests; it does **not** become a production call site.
- No route, request, or response shape changes anywhere in this contract.
- `BuzzConnectionService`, `VendorStatusService`, and `AwsRoleDraftService` require **no code
  change** — they already call `store.save()`/`store.remove()` on the same `PrismaConfigStore`
  instance, which now carries the hook.

## Failure modes

- `invalidate()` finding nothing to delete (no cached state, or an integration mapping to zero
  sources — e.g. `EGRESS_FLAG_ID`): silent no-op for that registrant, not an error.
- Any one registered callback throwing: caught and logged by `CredentialInvalidationHub.invalidate()`
  itself — one broken registrant never stops the others from running, and never propagates out of
  `PrismaConfigStore.save()`/`.remove()` (FR-006/SC-005), for whichever of the five write paths
  invoked them.

## Proof the wiring is real, not just unit-tested in isolation (M3)

`apps/core-api/src/credential-invalidation-wiring.spec.ts` (new, next to `app-module-graph.spec.ts`)
compiles the REAL `AppModule` via `Test.createTestingModule({ imports: [AppModule] }).compile()` and
asserts: `CREDENTIAL_CACHE_INVALIDATOR` resolves to a real `CredentialInvalidationHub` instance, its
`size` is greater than zero (at least `TenantCredentialResolver`'s registration actually happened),
and `CONFIG_STORE` resolves to a real `PrismaConfigStore`. See research.md R8.
