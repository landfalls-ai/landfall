// posthog.client.ts — the ONLY file in core-api permitted to import
// `posthog-node` (feature 102; asserted by analytics-isolation.spec.ts).
//
// Keeping the vendor SDK behind one small adapter means the emitter above it is
// testable with a fake, and swapping destinations later is one file rather than
// a search. It also makes the "never throws, never blocks" guarantee auditable
// in about forty lines instead of spread across every call site.

import { Logger } from '@nestjs/common';
import { PostHog } from 'posthog-node';

/** What the emitter needs from a destination. Deliberately tiny. */
export interface AnalyticsTransport {
  send(distinctId: string | null, event: string, props: Record<string, unknown>): void;
  shutdown(): Promise<void>;
}

/** Used whenever there is no authenticated person — a failed sign-in, most
 * importantly. Paired with `$process_person_profile: false` below so PostHog
 * does not create a "person" for it: without that flag every anonymous event in
 * the deployment would accrete onto one shared profile, which would look like a
 * single extremely busy user. */
const ANONYMOUS_DISTINCT_ID = 'anonymous';

export class PostHogTransport implements AnalyticsTransport {
  private readonly logger = new Logger(PostHogTransport.name);
  private readonly client: PostHog;

  constructor(key: string, host?: string) {
    this.client = new PostHog(key, {
      host,
      // Small batches with a short flush interval: this is a low-volume product
      // signal, not a firehose, and holding events longer only widens the window
      // in which a restart loses them.
      flushAt: 20,
      flushInterval: 10_000,
    });
    // The SDK reports transport failures through this; swallowing them here is
    // what keeps FR-006 true no matter what the network does.
    this.client.on('error', (err: unknown) => {
      this.logger.warn(`product analytics send failed (ignored): ${String(err)}`);
    });
  }

  send(distinctId: string | null, event: string, props: Record<string, unknown>): void {
    try {
      this.client.capture({
        distinctId: distinctId ?? ANONYMOUS_DISTINCT_ID,
        event,
        properties: {
          ...props,
          // No IP is recorded. The published privacy notice states this, and on
          // the server the address would be our own load balancer's anyway, so
          // it is noise as well as a claim we do not want to break.
          $ip: null,
          ...(distinctId ? {} : { $process_person_profile: false }),
        },
        disableGeoip: true,
      });
    } catch (err) {
      // capture() is fire-and-forget and should not throw, but a caller of this
      // adapter is on a request path, so "should not" is not good enough.
      this.logger.warn(`product analytics capture threw (ignored): ${String(err)}`);
    }
  }

  async shutdown(): Promise<void> {
    try {
      await this.client.shutdown();
    } catch (err) {
      this.logger.warn(`product analytics shutdown failed (ignored): ${String(err)}`);
    }
  }
}
