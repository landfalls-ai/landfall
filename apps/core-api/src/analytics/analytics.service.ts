// analytics.service.ts — the server-side emitter (feature 102).
//
// THE CONTRACT (specs/102-product-instrumentation/contracts/events.md):
//
//   never throws  · a caller may invoke it with no try/catch and no await
//   never blocks  · returns synchronously; delivery happens off the request path
//   inert         · with no salt or no key, does nothing at all
//   filters       · an unlisted property is DROPPED, not rejected
//
// The "filters, does not reject" rule is the one worth explaining. The browser
// client throws in dev on an unlisted property, which is right for a browser:
// the worst case is a broken page in development. Here the worst case is a
// failed sign-in caused by a typo in an analytics property, so this side always
// drops. Losing a property is recoverable; losing the request is not.
//
// WHY THE ALLOWLIST MATTERS MORE HERE THAN IN THE BROWSER: this code runs where
// every email address, display name and incident body in the database is within
// reach. The published privacy notice states that the analytics processor
// receives pseudonymous events only, and that sentence is true because of this
// function, not because callers are careful.

import { Injectable, Logger, Optional, OnApplicationShutdown } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import {
  SERVER_EVENT_PROPS,
  derivePseudonym,
  type AllowedServerProps,
  type ServerEventName,
} from '@landfall/product-analytics';
import { PostHogTransport, type AnalyticsTransport } from './posthog.client';

/** Values a property is allowed to hold. Anything else is dropped — an object
 * or an array is how free text would sneak past a key-name allowlist. */
type Scalar = string | number | boolean;

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

@Injectable()
export class AnalyticsService implements OnApplicationShutdown {
  private readonly logger = new Logger(AnalyticsService.name);
  private readonly transport: AnalyticsTransport | null;
  private readonly salt: string | undefined;

  // `@Optional()` on the transport: it is a test seam, not a provider. Without
  // it Nest tries to resolve a token that was never registered and the whole
  // module graph fails to compile.
  constructor(config: AppConfigService, @Optional() transport?: AnalyticsTransport) {
    this.salt = config.analyticsIdSalt;
    const { key, host } = config.productAnalytics;

    // BOTH are required. A key without a salt would emit events attributed to
    // nobody; a salt without a key has nowhere to send. Either way: silence,
    // which is the correct state for local development and CI and is why this
    // feature needs no separate flag.
    if (transport) {
      this.transport = transport; // tests inject a fake
    } else if (key && this.salt) {
      this.transport = new PostHogTransport(key, host);
      this.logger.log('product analytics enabled');
    } else {
      this.transport = null;
      this.logger.log('product analytics disabled (no key and/or no ANALYTICS_ID_SALT)');
    }
  }

  /** True when events would actually be sent. Exposed for tests and for the
   * listener's startup log, not as a branch callers should take. */
  get enabled(): boolean {
    return this.transport !== null;
  }

  /**
   * Record one event for a known person, or anonymously when `userId` is null
   * (a failed sign-in has no authenticated person and must still be counted).
   *
   * Callers are expected to invoke this bare: no `await`, no `try`.
   */
  capture<E extends ServerEventName>(
    userId: string | null,
    event: E,
    props: AllowedServerProps<E>,
  ): void {
    if (!this.transport) return;
    try {
      const distinctId = userId ? (derivePseudonym(this.salt, userId) ?? null) : null;
      this.transport.send(distinctId, event, this.clean(event, props));
    } catch (err) {
      // Belt and braces. Nothing above should throw, but this method's whole
      // value is that a caller never has to wonder.
      this.logger.warn(`product analytics capture failed (ignored): ${String(err)}`);
    }
  }

  /**
   * The chokepoint. Keeps only keys on this event's allowlist, and only scalar
   * values, and drops anything UUID-shaped.
   *
   * The UUID check is not redundant with the key allowlist: an allowlisted key
   * could legitimately hold a string, and a raw identifier is the most likely
   * thing to be passed by mistake. It is also the one value that would let an
   * analytics record be joined back to a specific person or organization.
   */
  private clean(event: ServerEventName, props: Record<string, unknown>): Record<string, Scalar> {
    const allowed = SERVER_EVENT_PROPS[event] ?? [];
    const out: Record<string, Scalar> = {};

    for (const [key, value] of Object.entries(props ?? {})) {
      if (!allowed.includes(key)) continue;
      if (value === null || value === undefined) continue;
      if (typeof value === 'object') continue; // no objects, no arrays, no free text
      if (typeof value === 'string' && UUID_RE.test(value)) continue;
      out[key] = value as Scalar;
    }
    return out;
  }

  /** Flush anything still queued. Without this a redeploy silently discards the
   * last few events, which is the undercount this feature exists to remove. */
  async onApplicationShutdown(): Promise<void> {
    await this.transport?.shutdown();
  }
}
