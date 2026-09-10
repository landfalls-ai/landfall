// slack-secrets.ts — resolves the Slack app SIGNING SECRETS for one tenant
// (Landfall Edge US8, T198/T203), with the short-lived in-process cache this
// endpoint's threat model requires.
//
// ⚠️ THE CACHE IS PART OF THE SECURITY DESIGN, NOT AN OPTIMIZATION — the same
// argument `pagerduty-secrets.ts` makes, and it applies here unchanged.
// `POST /triggers/slack/:slug` is unauthenticated until the signature has been
// checked, and the signature cannot be checked without the tenant's secret. So
// every request — including every forged one — resolves a secret before it can
// be refused. Without a cache that is an unauthenticated amplifier: one cheap
// forged POST becomes a Postgres read plus one AWS Secrets Manager call per
// configured connection.
//
// ⚠️ WHY THIS IS A SEPARATE CLASS FROM `PagerDutyWebhookSecrets` RATHER THAN A
// REFACTOR OF IT. The two differ in the two constants at the top and in
// nothing else, so a shared base is genuinely tempting. It is not taken here
// because that refactor changes a shipped, unauthenticated trust boundary whose
// own tests are the evidence for two success criteria (SC-003/SC-004 on the
// PagerDuty route) — and the reason to touch it would be tidiness, on a file
// where a subtle regression is a forged delivery accepted. Recorded as a
// deliberate duplication with a named cost, not overlooked: if a THIRD provider
// needs this shape, extract it then, with all three sets of tests to extract
// against.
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
export const SLACK_SECRET_CACHE_TTL_MS = 60_000;

/**
 * Hard bound on cached tenants. A flood cycling through thousands of slugs must
 * not be able to grow this map without limit — that would move the very denial
 * of service the cache exists to prevent from the secret store onto the heap.
 */
export const MAX_CACHED_TENANTS = 500;

/** The integration whose connections hold the signing secret. */
const INTEGRATION_ID = 'slack';
/** The secret field added to `SlackIntegrationAdapter.configSchema` (T203). */
const SECRET_KEY = 'signingSecret';

interface CacheEntry {
  secrets: string[];
  expiresAt: number;
}

@Injectable()
export class SlackWebhookSecrets {
  private readonly logger = new Logger(SlackWebhookSecrets.name);
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    @Inject(CONFIG_STORE) private readonly store: ConfigStore,
    // feature 091: additive, optional — every existing single-argument
    // construction (e.g. in specs) is unaffected; `invalidator` is `undefined`
    // wherever `CredentialInvalidationModule` isn't loaded, and `register()` is
    // simply never called.
    @Optional()
    @Inject(CREDENTIAL_CACHE_INVALIDATOR)
    invalidator?: CredentialCacheInvalidator,
  ) {
    invalidator?.register((tenantId, integrationId) => {
      if (integrationId === INTEGRATION_ID) this.invalidate(tenantId);
    });
  }

  /**
   * Every Slack signing secret configured for this tenant, across all of its
   * Slack connections.
   *
   * FAILS CLOSED, AND THE COMMON CASE IS THE EMPTY SET. An organization that
   * connected Slack for NOTIFICATIONS ONLY has a bot token and no signing
   * secret — `signingSecret` is optional in the config schema precisely so that
   * stays true — and it must refuse every interactivity delivery, exactly as a
   * wrong signature is refused. That is what keeps this route inert for every
   * tenant that has not deliberately opted into vote-from-chat.
   *
   * FAILING CLOSED IS PER-CONNECTION, NOT PER-TENANT: one connection whose
   * `secretRef` no longer resolves must not take down a tenant's OTHER, healthy
   * connections. Each is read inside its OWN try/catch. Only a failure of
   * `list()` itself — where we cannot even enumerate what exists — empties the
   * whole set.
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
          // full reads below to connections that actually have one set.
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
          this.logger.warn(
            `could not resolve the Slack signing secret for tenant ${tenantId} connection ${
              connection.connectionId
            }: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    } catch (error) {
      this.logger.warn(
        `could not list Slack connections for tenant ${tenantId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      // Nothing could be enumerated, so nothing can be trusted. The empty
      // result is cached too, for the same TTL: otherwise a store outage would
      // let a flood hammer the failing dependency once per request — the outage
      // amplifying itself.
      secrets.length = 0;
    }

    this.cache.set(tenantId, { secrets, expiresAt: now + SLACK_SECRET_CACHE_TTL_MS });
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
