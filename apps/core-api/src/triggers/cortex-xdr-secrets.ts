// cortex-xdr-secrets.ts — resolves the webhook signing secrets for one
// tenant's Cortex XDR connection(s) (641-cortex-xdr-integration, research.md
// Decision 7, M4/M5). Mirrors `pagerduty-secrets.ts` exactly — same
// short-lived in-process cache for the same reason (the shared generic
// `POST /triggers/cortex-xdr/:slug` route is unauthenticated until the
// signature has been checked, and the signature cannot be checked without
// the tenant's secret, so every request — including every forged one —
// resolves a secret before it can be refused; without a cache that is an
// unauthenticated amplifier).
//
// The cache is keyed by TENANT ID, never by slug, so a renamed or deleted
// organization cannot keep serving a stale entry under a name someone else
// now holds.

import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { ConfigStore } from '@landfall/integrations';
import { CONFIG_STORE } from '../integrations/config-store.token';
import {
  CREDENTIAL_CACHE_INVALIDATOR,
  type CredentialCacheInvalidator,
} from '../integrations/credential-cache-invalidator.token';

/** How long a resolved secret set stays usable without re-reading it. */
export const SECRET_CACHE_TTL_MS = 60_000;

/** Same bound as `PagerDutyWebhookSecrets` — a flood cycling through
 * thousands of slugs must not grow this map without limit. */
export const MAX_CACHED_TENANTS = 500;

/** The integration whose connections hold the webhook secret. */
const INTEGRATION_ID = 'cortex-xdr';
/** The secret field added to `CortexXdrIntegrationAdapter.configSchema`. */
const SECRET_KEY = 'webhookSecret';

interface CacheEntry {
  secrets: string[];
  expiresAt: number;
}

@Injectable()
export class CortexXdrWebhookSecrets {
  private readonly logger = new Logger(CortexXdrWebhookSecrets.name);
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    @Inject(CONFIG_STORE) private readonly store: ConfigStore,
    @Optional()
    @Inject(CREDENTIAL_CACHE_INVALIDATOR)
    invalidator?: CredentialCacheInvalidator,
  ) {
    invalidator?.register((tenantId, integrationId) => {
      if (integrationId === INTEGRATION_ID) this.invalidate(tenantId);
    });
  }

  /**
   * Every webhook signing secret configured for this tenant, across all of
   * its Cortex XDR connections. FAILS CLOSED exactly like
   * `PagerDutyWebhookSecrets.forTenant` — a secret-store outage or a single
   * broken connection returns fewer/no secrets rather than "accept it, we
   * could not check"; see that file's own header for the full reasoning,
   * which applies here unchanged.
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
        (r) => r.integrationId === INTEGRATION_ID && r.configured && r.secretKeys.includes(SECRET_KEY),
      );
      for (const connection of connections) {
        try {
          const full = await this.store.get(tenantId, INTEGRATION_ID, connection.connectionId);
          const value = full?.secrets?.[SECRET_KEY];
          if (typeof value === 'string' && value.length > 0) {
            secrets.push(value);
          }
        } catch (error) {
          this.logger.warn(
            `could not resolve the Cortex XDR webhook secret for tenant ${tenantId} connection ${
              connection.connectionId
            }: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    } catch (error) {
      this.logger.warn(
        `could not list Cortex XDR connections for tenant ${tenantId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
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
