// webhook-rejection-audit.ts — records refused inbound-webhook deliveries WITHOUT
// turning the record into the attack (task #237).
//
// The naive reading of "audit every rejection" hands an unauthenticated caller a
// write amplifier: each forged POST becomes a hash-chained database INSERT plus a
// log line we pay CloudWatch to ingest. Feature 040 hit exactly this and worse —
// its own log-ingest alarm is one of the alarms it consumes, so a forged flood
// could have inflated log volume until the endpoint manufactured an incident
// about itself. This class is the same brake, generalized over the source label
// so a second pager (Opsgenie, epic #189) does not need a third copy.
//
// The split:
//   * CHEAP rejections (missing/malformed header, malformed body, unknown org,
//     nothing configured) — AGGREGATED to at most one entry per
//     (sourceIp, reason) per minute, carrying a count. Probing stays visible as
//     a PATTERN, which is what auditing it is actually for.
//   * SIGNATURE rejections — INDIVIDUAL, always. Rare by construction, and each
//     one means someone had a well-formed delivery and the wrong secret.

import { Injectable, Logger } from '@nestjs/common';
import { AuditService } from '@landfall/observability';
import { errorMessage } from '../common/error-message';

/** Aggregation window: at most one entry per (ip, reason) per minute. */
export const AGGREGATION_WINDOW_MS = 60_000;

/**
 * Hard bound on distinct buckets, so a rotating-IP flood cannot grow the map
 * without limit and move the denial of service onto the heap.
 */
export const MAX_BUCKETS = 1000;

/** Reasons always audited individually — high signal, low volume. */
const HIGH_SIGNAL_REASONS: ReadonlySet<string> = new Set(['signature_invalid']);

interface Bucket {
  count: number;
  firstAt: Date;
  flushedAt: number;
}

@Injectable()
export class WebhookRejectionAudit {
  private readonly logger = new Logger('WebhookRejection');
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly audit: AuditService) {}

  /**
   * Records a rejection. Never throws and never blocks the HTTP response — an
   * audit failure must not turn a clean 401 into a 500.
   *
   * `tenantId` is `null` whenever the delivery failed to authenticate, EVEN WHEN
   * the slug resolved to a real organization. Filing an attacker's probe under a
   * real customer's tenant would let anyone who knows a slug write rows into
   * that customer's audit log.
   */
  async record(
    source: string,
    reason: string,
    sourceIp: string,
    metadata: Record<string, unknown> = {},
  ): Promise<void> {
    try {
      if (HIGH_SIGNAL_REASONS.has(reason)) {
        await this.recordIndividual(source, reason, sourceIp, metadata);
        return;
      }
      await this.recordAggregated(source, reason, sourceIp);
    } catch (error) {
      // Debug, not warn: a failing audit under a flood would otherwise become
      // its own log-volume amplifier.
      this.logger.debug(
        `failed to audit a ${source} rejection: ${
          errorMessage(error)
        }`,
      );
    }
  }

  private async recordIndividual(
    source: string,
    reason: string,
    sourceIp: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    this.logger.warn(
      `${source} signature rejection from ${sourceIp} — possible forgery attempt`,
    );
    await this.audit.record({
      tenantId: null,
      actorType: 'system',
      actorId: `${source}-ingest`,
      action: `${source}.rejected.signature`,
      targetType: 'trigger',
      targetId: null,
      outcome: 'denied',
      metadata: { reason, sourceIp, ...metadata },
    });
  }

  private async recordAggregated(
    source: string,
    reason: string,
    sourceIp: string,
  ): Promise<void> {
    const key = `${source}|${sourceIp}|${reason}`;
    const now = Date.now();
    const existing = this.buckets.get(key);

    if (existing && now - existing.flushedAt < AGGREGATION_WINDOW_MS) {
      existing.count += 1;
      // Re-insert so eviction below is LRU.
      this.buckets.delete(key);
      this.buckets.set(key, existing);
      return; // <-- no audit row, NO LOG LINE. This is the brake.
    }

    const count = existing ? existing.count + 1 : 1;
    const firstAt = existing ? existing.firstAt : new Date(now);

    this.buckets.delete(key);
    this.buckets.set(key, { count: 0, firstAt: new Date(now), flushedAt: now });
    this.evictOldest();

    this.logger.debug(`${source} rejected ${count}x (${reason}) from ${sourceIp}`);
    await this.audit.record({
      tenantId: null,
      actorType: 'system',
      actorId: `${source}-ingest`,
      action: `${source}.rejected`,
      targetType: 'trigger',
      targetId: null,
      outcome: 'denied',
      metadata: {
        reason,
        sourceIp,
        count,
        firstAt: firstAt.toISOString(),
        lastAt: new Date(now).toISOString(),
      },
    });
  }

  private evictOldest(): void {
    while (this.buckets.size > MAX_BUCKETS) {
      const oldest = this.buckets.keys().next();
      if (oldest.done) {
        return;
      }
      this.buckets.delete(oldest.value);
    }
  }

  /** Test seam: the number of live aggregation buckets. */
  get bucketCount(): number {
    return this.buckets.size;
  }
}
