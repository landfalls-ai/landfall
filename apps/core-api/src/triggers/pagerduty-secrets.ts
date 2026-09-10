// pagerduty-secrets.ts — resolves the webhook signing secrets for one tenant
// (task #237), with the short-lived in-process cache the endpoint's threat model
// requires.
//
// WHY A CACHE IS PART OF THE SECURITY DESIGN, NOT AN OPTIMIZATION:
// `POST /triggers/pagerduty/:slug` is unauthenticated until the signature has
// been checked, and the signature cannot be checked without the tenant's secret.
// So every request — including every forged one — has to resolve a secret before
// it can be refused. Without a cache that is an unauthenticated amplifier: one
// cheap forged POST becomes a Postgres read plus one AWS Secrets Manager call
// per configured connection (feature 041). The 60-second TTL is the same window
// feature 046 chose for tenant cloud credentials, and for the same reason.
//
// The cache is keyed by TENANT ID, never by slug, so a renamed or deleted
// organization cannot keep serving a stale entry under a name someone else now
// holds.

import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { ConfigStore } from '@landfall/integrations';
import { CONFIG_STORE } from '../integrations/config-store.token';
// feature 091 (GitHub issue #308, epic #307, senior design review M2): this
// cache is fed by the identical ConfigStore.save()/.remove() writes the
// credential-resolver cache is, and shares the same defect (a revoked/rotated
// signing secret kept authenticating inbound webhooks for up to 60s). Register
// with the same dependency-free hub, filtered to this integration.
import {
  CREDENTIAL_CACHE_INVALIDATOR,
  type CredentialCacheInvalidator,
} from '../integrations/credential-cache-invalidator.token';

/** How long a resolved secret set stays usable without re-reading it. */
export const SECRET_CACHE_TTL_MS = 60_000;

/**
 * Hard bound on cached tenants. A flood cycling through thousands of slugs must
 * not be able to grow this map without limit — that would move the very denial
 * of service the cache exists to prevent from the secret store onto the heap.
 */
export const MAX_CACHED_TENANTS = 500;

/** The integration whose connections hold the webhook secret. */
const INTEGRATION_ID = 'pagerduty';
/** The secret field added to `PagerDutyIntegrationAdapter.configSchema`. */
const SECRET_KEY = 'webhookSecret';

interface CacheEntry {
  secrets: string[];
  expiresAt: number;
}

@Injectable()
export class PagerDutyWebhookSecrets {
  private readonly logger = new Logger(PagerDutyWebhookSecrets.name);
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    @Inject(CONFIG_STORE) private readonly store: ConfigStore,
    // feature 091: additive, optional — every existing single-argument
    // construction (e.g. `pagerduty-webhook.spec.ts`) is unaffected;
    // `invalidator` is `undefined` wherever `CredentialInvalidationModule`
    // isn't loaded, and `register()` is simply never called.
    @Optional()
    @Inject(CREDENTIAL_CACHE_INVALIDATOR)
    invalidator?: CredentialCacheInvalidator,
  ) {
    invalidator?.register((tenantId, integrationId) => {
      if (integrationId === INTEGRATION_ID) this.invalidate(tenantId);
    });
  }

  /**
   * Every webhook signing secret configured for this tenant, across all of its
   * PagerDuty connections (feature 046 allows several).
   *
   * FAILS CLOSED. A secret-store outage returns an EMPTY list, which the caller
   * turns into the same uniform rejection as a bad signature — never into
   * "accept it, we could not check". That is the deliberate trade: during a
   * Secrets Manager outage Landfall drops pages rather than accepting forged
   * ones, and the rejection is audited so the cause is visible.
   *
   * FAILING CLOSED IS PER-CONNECTION, NOT PER-TENANT. One connection whose
   * `secretRef` no longer resolves (a rotated or deleted Secrets Manager entry —
   * a narrow, realistic failure, not an outage) must not take down a tenant's
   * OTHER, healthy connections: that would reject correctly-signed deliveries
   * for as long as the broken connection stayed broken, which is exactly the
   * "PagerDuty retries and eventually disables the subscription" outcome this
   * file exists to avoid. So each connection is read inside its OWN try/catch
   * and a failing one contributes nothing while the rest still resolve. Only a
   * failure of `list()` itself — where we cannot even enumerate what exists —
   * empties the whole set.
   */
  async forTenant(tenantId: string): Promise<string[]> {
    const now = Date.now();
    const cached = this.cache.get(tenantId);
    if (cached && cached.expiresAt > now) {
      return cached.secrets;
    }

    const secrets: string[] = [];
    try {
      const rows = await this.store.list(tenantId);
      const connections = rows.filter(
        (r) =>
          r.integrationId === INTEGRATION_ID &&
          r.configured &&
          // `secretKeys` carries NAMES only, never values — so this narrows the
          // full reads below to connections that actually have a secret set.
          r.secretKeys.includes(SECRET_KEY),
      );
      for (const connection of connections) {
        try {
          const full = await this.store.get(tenantId, INTEGRATION_ID, connection.connectionId);
          const value = full?.secrets?.[SECRET_KEY];
          if (typeof value === 'string' && value.length > 0) {
            secrets.push(value);
          }
        } catch (error) {
          // This ONE connection is unusable. Deliveries signed with its secret
          // will be refused — correct, we cannot verify them — but every other
          // connection this tenant configured keeps working.
          this.logger.warn(
            `could not resolve the PagerDuty webhook secret for tenant ${tenantId} connection ${
              connection.connectionId
            }: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    } catch (error) {
      this.logger.warn(
        `could not list PagerDuty connections for tenant ${tenantId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      // Nothing could be enumerated, so nothing can be trusted. The empty result
      // is cached too, for the same TTL: otherwise a store outage would remove
      // the cache entirely and let a flood hammer the failing dependency once
      // per request — the outage amplifying itself.
      secrets.length = 0;
    }

    this.cache.set(tenantId, { secrets, expiresAt: now + SECRET_CACHE_TTL_MS });
    this.evict(now);
    return secrets;
  }

  /** Drops a tenant's entry so a rotated secret takes effect immediately. */
  invalidate(tenantId: string): void {
    this.cache.delete(tenantId);
  }

  private evict(now: number): void {
    for (const [key, entry] of this.cache) {
      if (entry.expiresAt <= now) {
        this.cache.delete(key);
      }
    }
    while (this.cache.size > MAX_CACHED_TENANTS) {
      const oldest = this.cache.keys().next();
      if (oldest.done) {
        return;
      }
      this.cache.delete(oldest.value);
    }
  }

  /** Test seam: number of live cache entries. */
  get size(): number {
    return this.cache.size;
  }
}
