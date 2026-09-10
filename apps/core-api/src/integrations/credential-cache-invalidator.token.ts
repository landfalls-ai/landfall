// credential-cache-invalidator.token.ts — feature 091 (GitHub issue #308, epic #307).
//
// Senior design review S3 (2026-09-11): this file lives HERE, next to
// `config-store.token.ts`, not under `apps/core-api/src/signals/` as an earlier
// draft had it. `prisma-config-store.ts` (this directory) depends on it, and
// `integrations.module.ts`'s own header comment documents that an import FROM
// `integrations/` TO `signals/` would close a real 3-module cycle
// (SignalsModule -> TenantSignalsModule -> IntegrationsModule -> SignalsModule).
//
// THIS FILE MUST STAY INTERFACE + SYMBOL ONLY, WITH ZERO IMPORTS. That is not a
// style preference: it is what makes it safe for `prisma-config-store.ts` to
// depend on. One future re-export from here would recreate the exact cycle this
// placement exists to avoid.
export type CredentialInvalidationCallback = (
  tenantId: string,
  integrationId: string,
) => void;

/**
 * A dependency-free broadcast hub for "a tenant's (tenantId, integrationId)
 * configuration just changed" — every in-process cache fed by a `ConfigStore`
 * write (the resolved-credential cache, the Slack/PagerDuty webhook
 * signing-secret caches, …) registers a callback once; a write path calls
 * `invalidate()` once. See `credential-invalidation-hub.ts` for the
 * implementation and its header comment for why M1's original
 * `useExisting`/`@Optional()` design deadlocked Nest's bootstrap.
 */
export interface CredentialCacheInvalidator {
  /** Called once by each cache that wants to hear about a save/remove. */
  register(callback: CredentialInvalidationCallback): void;
  /**
   * Called by a `ConfigStore` write path after (or, per S1, regardless of
   * whether) its own write completed. Synchronous, no I/O — invokes every
   * registered callback, catching and logging any individual callback's own
   * failure so one broken registrant can never stop the others from running,
   * and never propagates out to the caller (FR-006).
   */
  invalidate(tenantId: string, integrationId: string): void;
}

export const CREDENTIAL_CACHE_INVALIDATOR = Symbol('CREDENTIAL_CACHE_INVALIDATOR');
