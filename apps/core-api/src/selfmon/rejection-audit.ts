// rejection-audit.ts — FR-009 without turning FR-009 into a DoS vector (T022).
//
// FR-009 asks that rejected attempts be RECORDED. The naive reading — one audit
// row and one log line per rejected request — hands an attacker a write
// amplifier: every forged POST becomes a hash-chained database INSERT plus a
// CloudWatch Logs line we pay to ingest.
//
// That second effect is FR-012's second-order brake (research.md Decision 9.4),
// and it is the one that is easy to miss: a forged-request flood would inflate
// log ingest and fire `landfall-*-log-ingest-daily` — THE VERY ALARM THIS
// FEATURE INGESTS. A loop that needs no legitimate alert at all, driven entirely
// by an unauthenticated attacker. So the aggregation below gates the LOG LINES
// as well as the audit rows; capping only the rows would leave the loop open.
//
// The split (research.md Decision 10):
//
//   * CHEAP rejections (missing header, malformed body, bad cert URL, stale
//     timestamp, wrong topic ARN) — AGGREGATED: at most one entry per
//     (sourceIp, reason) per minute, carrying { count, firstAt, lastAt }.
//     Probing stays visible as a PATTERN, which is what FR-009 actually wants.
//   * SIGNATURE rejections (steps 7/8) — INDIVIDUAL, always. Rare, and each one
//     means someone is attempting actual forgery. Never aggregated away.

import { Injectable, Logger } from '@nestjs/common';
import { AuditService } from '@landfall/observability';
import { errorMessage } from '../common/error-message';

/** The reason a request was rejected. Goes to the AUDIT LOG, never the response. */
export type RejectionReason =
  | 'missing_header'
  | 'malformed_body'
  | 'topic_arn_mismatch'
  | 'unsupported_signature_version'
  | 'stale_timestamp'
  | 'cert_url_rejected'
  | 'cert_fetch_failed'
  | 'signature_invalid'
  | 'unknown_message_type'
  | 'not_configured'
  | 'subscribe_url_rejected';

/** Reasons that are always audited individually — high signal, low volume. */
const HIGH_SIGNAL_REASONS: ReadonlySet<RejectionReason> = new Set([
  'cert_url_rejected',
  'cert_fetch_failed',
  'signature_invalid',
  'subscribe_url_rejected',
]);

/** One aggregation bucket. */
interface Bucket {
  count: number;
  firstAt: Date;
  lastAt: Date;
  flushedAt: number;
}

/** Aggregation window: at most one entry per (ip, reason) per minute. */
export const AGGREGATION_WINDOW_MS = 60_000;
/**
 * Hard bound on distinct buckets. A rotating-IP flood must not be able to grow
 * this map without limit — the memory exhaustion would be the same DoS the
 * aggregation exists to prevent, just moved from the database to the heap.
 */
export const MAX_BUCKETS = 1000;

@Injectable()
export class SelfMonRejectionAudit {
  private readonly logger = new Logger('SelfMonRejection');
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly audit: AuditService) {}

  /**
   * Records a rejection. Never throws and never blocks the HTTP response — an
   * audit failure must not turn a clean 401 into a 500.
   */
  async record(
    reason: RejectionReason,
    sourceIp: string,
    metadata: Record<string, unknown> = {},
  ): Promise<void> {
    try {
      if (HIGH_SIGNAL_REASONS.has(reason)) {
        await this.recordIndividual(reason, sourceIp, metadata);
        return;
      }
      await this.recordAggregated(reason, sourceIp);
    } catch (error) {
      // Deliberately a debug line, not a warn: a failing audit under a flood
      // would otherwise become its own log-volume amplifier.
      this.logger.debug(
        `failed to audit a selfmon rejection: ${
          errorMessage(error)
        }`,
      );
    }
  }

  /** Steps 7/8 — someone is attempting forgery. Always its own entry + log line. */
  private async recordIndividual(
    reason: RejectionReason,
    sourceIp: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    this.logger.warn(
      `selfmon signature rejection (${reason}) from ${sourceIp} — possible forgery attempt`,
    );
    await this.audit.record({
      // `null` matches IngestTokenGuard's established shape exactly: nothing is
      // known about a tenant at this point, and guessing one would file an
      // attacker's probe under a real customer.
      tenantId: null,
      actorType: 'system',
      actorId: 'selfmon-ingest',
      action: 'selfmon.rejected.signature',
      targetType: 'trigger',
      targetId: null,
      outcome: 'denied',
      metadata: { reason, sourceIp, ...metadata },
    });
  }

  /** Cheap rejections — one entry AND one log line per (ip, reason) per minute. */
  private async recordAggregated(
    reason: RejectionReason,
    sourceIp: string,
  ): Promise<void> {
    const key = `${sourceIp}|${reason}`;
    const now = Date.now();
    const existing = this.buckets.get(key);

    if (existing && now - existing.flushedAt < AGGREGATION_WINDOW_MS) {
      existing.count += 1;
      existing.lastAt = new Date(now);
      // Refresh recency so eviction below is LRU.
      this.buckets.delete(key);
      this.buckets.set(key, existing);
      return; // <-- no audit row, NO LOG LINE. This is the brake.
    }

    // First occurrence in this window, or the window has rolled: flush what the
    // previous window accumulated (or a count of 1 for a fresh bucket).
    const count = existing ? existing.count + 1 : 1;
    const firstAt = existing ? existing.firstAt : new Date(now);

    this.buckets.delete(key);
    this.buckets.set(key, {
      count: 0,
      firstAt: new Date(now),
      lastAt: new Date(now),
      flushedAt: now,
    });
    this.evictOldest();

    this.logger.debug(
      `selfmon rejected ${count}x (${reason}) from ${sourceIp}`,
    );
    await this.audit.record({
      tenantId: null,
      actorType: 'system',
      actorId: 'selfmon-ingest',
      action: 'selfmon.rejected',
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
