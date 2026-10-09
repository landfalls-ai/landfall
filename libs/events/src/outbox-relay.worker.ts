// outbox-relay.worker.ts — drives the transactional outbox → NATS relay.
//
// `OutboxService.enqueue` writes events atomically with the domain write, but a
// relay must actually publish the pending rows to NATS. This worker ticks that
// relay on a short interval so committed incident events reach NATS consumers
// (e.g. the feature-026 chat-reactive agent). Publish-then-mark = at-least-once;
// consumers are idempotent. Dependency-free (setInterval, unref'd so it never
// keeps the process alive on its own).
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { OutboxService } from './outbox.service';

const RELAY_INTERVAL_MS = 1000;

@Injectable()
export class OutboxRelayWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRelayWorker.name);
  private timer?: ReturnType<typeof setInterval>;
  private inFlight?: Promise<void>;

  constructor(
    private readonly config: AppConfigService,
    private readonly outbox: OutboxService,
  ) {}

  onModuleInit(): void {
    // 20260825-service-extraction-roadmap US4: role-gated — unset
    // BACKGROUND_ROLES = legacy (every importing process ticks, as before);
    // 'none' = the background-worker owns the relay (spec FR-010/FR-011).
    if (!this.config.runsBackgroundRole('relay')) {
      this.logger.log('outbox relay left to the background-worker (BACKGROUND_ROLES)');
      return;
    }
    this.timer = setInterval(() => void this.tick(), RELAY_INTERVAL_MS);
    this.timer.unref?.();
    this.logger.log(`outbox relay running every ${RELAY_INTERVAL_MS}ms`);
  }

  /**
   * Stops the timer and waits for a pass already under way. Prisma is
   * destroyed after this module, so the pass can still mark what it
   * published. NATS drains concurrently (same module): a publish refused
   * mid-drain stops that tenant's batch, and the unpublished rows go out on
   * the next boot, once, since only published rows were marked.
   */
  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.inFlight;
  }

  /** One relay pass; re-entrancy-guarded so slow passes don't overlap. */
  private tick(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.outbox
      .relayPendingEvents()
      .then(() => undefined)
      .catch((err: unknown) => {
        this.logger.warn(`outbox relay pass failed: ${(err as Error).message}`);
      })
      .finally(() => {
        this.inFlight = undefined;
      });
    return this.inFlight;
  }
}
