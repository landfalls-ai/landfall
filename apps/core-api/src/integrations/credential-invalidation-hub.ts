// credential-invalidation-hub.ts — feature 091 (GitHub issue #308, epic #307).
//
// THE M1 FIX. An earlier design bound `CREDENTIAL_CACHE_INVALIDATOR` to the
// existing `TenantCredentialResolver` via `{ provide: ..., useExisting:
// TenantCredentialResolver }`, with `PrismaConfigStore` receiving it through
// `@Optional()`. The senior design review reproduced, against this repo's own
// installed `@nestjs/core@11.1.28`, that this DEADLOCKS Nest's bootstrap with
// no exception and no log line: `@Global()` removes the MODULE-import edge,
// but does nothing about the PROVIDER-graph instantiation order, and that
// design closes a real cycle —
//
//   PrismaConfigStore -> CREDENTIAL_CACHE_INVALIDATOR (useExisting: TenantCredentialResolver)
//                     -> TenantCredentialResolver -> CONFIG_STORE (useClass: PrismaConfigStore)
//                     -> PrismaConfigStore  [back to the start]
//
// `@Optional()` does not rescue this: it only makes an injection resolve to
// `undefined` when the token is not FOUND. Here the token IS found — it just
// can never be CONSTRUCTED, because of the cycle above.
//
// THE FIX: this class has ZERO constructor parameters. A provider with no
// dependencies of its own cannot sit on a construction-order cycle, no matter
// what injects it or what it is injected into — there is no far side for a
// cycle to close through. `TenantCredentialResolver` is never injected WITH
// this hub and never depends on it; instead, `TenantSignalsModule`'s existing
// `useFactory` provider takes this hub as one more optional dependency and
// calls `hub.register(...)` imperatively, once, after the resolver already
// exists (tenant-signals.module.ts) — a plain method call on an
// already-constructed object, not a DI edge Nest has to order.
//
// `SlackWebhookSecrets`/`PagerDutyWebhookSecrets` (senior design review M2)
// register the same way, each filtering the broadcast to its own integration.
import { Injectable, Logger } from '@nestjs/common';
import type {
  CredentialCacheInvalidator,
  CredentialInvalidationCallback,
} from './credential-cache-invalidator.token';
import { errorMessage } from '../common/error-message';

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
        // One broken registrant must never stop the others (FR-006's same
        // failure-isolation posture, one level up: the WRITE that triggered
        // this call already succeeded/failed on its own, independent of
        // whether every registrant's own invalidation logic runs cleanly).
        this.logger.warn(
          `a credential-cache registrant failed to invalidate for integration "${integrationId}": ${
            errorMessage(error)
          }`,
        );
      }
    }
  }

  /** Test/wiring-proof seam (senior design review M3) — number of live
   * registrants. A real, compiled app graph should report this as >0 once
   * `TenantCredentialResolver` (and, once their own modules load,
   * `SlackWebhookSecrets`/`PagerDutyWebhookSecrets`) have registered. */
  get size(): number {
    return this.registrants.size;
  }
}
