// slo-burn-rate.cache.ts — the shared, cross-instance store for the LATEST
// burn-rate result per SLO (feature 032 follow-up).
//
// WHY THIS EXISTS. The evaluator originally cached results in a per-process
// `Map`, and `GET /o/:slug/slo/:id/burn-rate` served only from that map. Under
// the platform's real topology (`deploy/helm/landfall/values.yaml` runs core-api
// with `hpa.minReplicas: 2`) pod A's cron tick populated only A's memory, so a
// request routed to pod B 404'd even though a fresh result existed — and repeated
// requests visibly flapped between 404 and a live value, and between two
// different `evaluatedAt`/`burnMultiple` readings, purely by load-balancer
// routing. The computation was stateless as claimed; SERVING it was not, which
// contradicted FR-006/SC-004 and Constitution Principle III (stateless services;
// durable/shared state lives in external stores).
//
// Redis is already a hard dependency of this app (`RedisIoAdapter` in main.ts
// uses the same `AppConfigService.redisUrl`), so this adds no new infrastructure.
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { AppConfigService } from '@landfall/config';
import type { BurnRateResult } from '@landfall/slo';

/** Keys are tenant-scoped so one tenant can never read another's result even if
 * an SLO id were guessed — the same isolation the DB layer enforces via RLS. */
const key = (tenantId: string, sloId: string) => `slo:burn-rate:${tenantId}:${sloId}`;

/** Three missed ticks (evaluator runs every 5 min). After that the entry expires
 * and the endpoint honestly reports "not evaluated recently" instead of serving
 * an arbitrarily old number as if it were current. */
export const BURN_RATE_TTL_SECONDS = 15 * 60;

/** Only one instance should do the external reads per tick. The holder releases
 * the lock explicitly as soon as its tick finishes (see `releaseTick`), so this
 * TTL only matters as a crash fallback — kept SHORTER than the cron interval
 * (5 min) so a holder that dies without releasing can never block a whole extra
 * tick, which would otherwise silently stretch the real evaluation cadence past
 * what `BURN_RATE_TTL_SECONDS` was sized around. */
export const TICK_LOCK_TTL_MS = 4 * 60 * 1000;
const TICK_LOCK_KEY = 'slo:evaluator:tick-lock';

/** Compare-and-delete: only removes the lock if it still holds the token we set,
 * so a holder can never release a lock it no longer owns (e.g. after its own TTL
 * already expired and another instance acquired it). */
const RELEASE_IF_OWNER_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

@Injectable()
export class SloBurnRateCache implements OnModuleDestroy {
  private readonly logger = new Logger(SloBurnRateCache.name);
  private client?: Redis;

  constructor(private readonly config: AppConfigService) {}

  /**
   * The connection is created on FIRST USE, not in the constructor.
   *
   * SloModule is part of AppModule, so every integration spec that boots the app
   * would otherwise instantiate a Redis client — including the many specs that
   * never touch an SLO. That leaves a handle open in each of them, and Jest exits
   * non-zero when handles outlive the test run even though every suite passed.
   * Lazily creating it means only code paths that actually read or write a
   * burn-rate ever open a socket.
   */
  private get redis(): Redis {
    if (!this.client) {
      this.client = new Redis(this.config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2 });
      this.client.on('error', (e) => this.logger.warn(`SLO cache redis error: ${e.message}`));
    }
    return this.client;
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.client) return; // never used — nothing to close
    try {
      await this.client.quit();
    } catch {
      /* shutting down anyway */
    }
  }

  async set(tenantId: string, sloId: string, result: BurnRateResult): Promise<void> {
    try {
      await this.redis.set(key(tenantId, sloId), JSON.stringify(result), 'EX', BURN_RATE_TTL_SECONDS);
    } catch (e) {
      // A failed cache write must not abort the evaluation tick — the next tick
      // recomputes the same answer anyway.
      this.logger.warn(
        `burn-rate cache write failed for ${sloId}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Best-effort read. Any failure — Redis unreachable, or a corrupt entry — is
   * reported as a MISS rather than propagating.
   *
   * This is deliberate: the endpoint's contract is "the latest result, or 404 if
   * it has not been evaluated recently". A cache that cannot be reached means
   * exactly that, and 404 is the honest answer. Letting the error propagate turned
   * an infrastructure blip into a 500 on a read-only endpoint — which is what
   * broke the integration suite when the test stack had no Redis at all.
   */
  async get(tenantId: string, sloId: string): Promise<BurnRateResult | undefined> {
    let raw: string | null;
    try {
      raw = await this.redis.get(key(tenantId, sloId));
    } catch (e) {
      this.logger.warn(
        `burn-rate cache read failed for ${sloId}, treating as miss: ${e instanceof Error ? e.message : String(e)}`,
      );
      return undefined;
    }
    if (!raw) return undefined;
    try {
      return JSON.parse(raw) as BurnRateResult;
    } catch {
      // A corrupt entry must not 500 the endpoint; treat it as a miss and let the
      // next tick overwrite it.
      this.logger.warn(`discarding unparseable cached burn-rate for ${sloId}`);
      return undefined;
    }
  }

  /**
   * Cluster-wide single-flight for the evaluator tick. Without it every replica
   * runs `evaluateAll()` every 5 minutes, multiplying reads against real external
   * provider APIs by the replica count (and by the tenant/SLO count) for results
   * that are identical by construction.
   *
   * Returns a unique token if this instance acquired the tick (pass it to
   * `releaseTick` when the tick finishes), or `null` if another instance holds
   * it. Best-effort by design: if Redis is unreachable we return a token and
   * evaluate anyway, because degrading to duplicated reads is strictly better
   * than silently never evaluating.
   */
  async acquireTick(): Promise<string | null> {
    const token = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    try {
      const res = await this.redis.set(TICK_LOCK_KEY, token, 'PX', TICK_LOCK_TTL_MS, 'NX');
      return res === 'OK' ? token : null;
    } catch (e) {
      this.logger.warn(
        `tick lock unavailable, evaluating anyway: ${e instanceof Error ? e.message : String(e)}`,
      );
      return token;
    }
  }

  /**
   * Releases a tick lock held by this instance as soon as its tick finishes, so
   * the next tick (5 min later) is never blocked waiting out the TTL. Owner-
   * checked so an instance can never release a lock it no longer holds.
   */
  async releaseTick(token: string): Promise<void> {
    try {
      await this.redis.eval(RELEASE_IF_OWNER_SCRIPT, 1, TICK_LOCK_KEY, token);
    } catch (e) {
      this.logger.warn(
        `failed to release tick lock (will expire via TTL): ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
}
