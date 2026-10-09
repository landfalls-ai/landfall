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
// Pluggable-core T045: a plain get/set-with-TTL plus a single-flight lock, so
// this consumes the `KeyValueStore` and `DistributedLock` ports rather than a
// private ioredis client. The port's Redis implementations are fail-open in
// exactly the shape this file already had — a failed read is a MISS, a failed
// write is logged and the next tick recomputes — with one documented
// difference in the tick lock: on a Redis outage `tryAcquire` resolves `null`
// (skip the tick) where the private client used to "evaluate anyway". That
// costs nothing in practice: during the same outage `set` cannot store the
// result either, so the endpoint would have answered 404 regardless.
import { Inject, Injectable, Logger } from '@nestjs/common';
import { DISTRIBUTED_LOCK, KV_STORE, type DistributedLock, type KeyValueStore, type LockHandle } from '@landfall/kv';
import type { BurnRateResult } from '@landfall/slo';
import { errorMessage } from '../common/error-message';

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

@Injectable()
export class SloBurnRateCache {
  private readonly logger = new Logger(SloBurnRateCache.name);

  constructor(
    @Inject(KV_STORE) private readonly kv: KeyValueStore,
    @Inject(DISTRIBUTED_LOCK) private readonly lock: DistributedLock,
  ) {}

  async set(tenantId: string, sloId: string, result: BurnRateResult): Promise<void> {
    try {
      await this.kv.set(key(tenantId, sloId), JSON.stringify(result), BURN_RATE_TTL_SECONDS * 1000);
    } catch (e) {
      // A failed cache write must not abort the evaluation tick — the next tick
      // recomputes the same answer anyway. (The port's Redis implementation
      // already resolves on a backend error; this guards any implementation.)
      this.logger.warn(
        `burn-rate cache write failed for ${sloId}: ${errorMessage(e)}`,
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
      raw = await this.kv.get(key(tenantId, sloId));
    } catch (e) {
      this.logger.warn(
        `burn-rate cache read failed for ${sloId}, treating as miss: ${errorMessage(e)}`,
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
   * Returns a lock handle if this instance acquired the tick (pass it to
   * `releaseTick` when the tick finishes), or `null` if another instance holds
   * it — or the lock backend is unavailable (see the header for why that is
   * harmless here).
   */
  acquireTick(): Promise<LockHandle | null> {
    return this.lock.tryAcquire(TICK_LOCK_KEY, TICK_LOCK_TTL_MS);
  }

  /**
   * Releases a tick lock held by this instance as soon as its tick finishes, so
   * the next tick (5 min later) is never blocked waiting out the TTL. Owner-
   * checked by the port so an instance can never release a lock it no longer holds.
   */
  releaseTick(handle: LockHandle): Promise<void> {
    return this.lock.release(handle);
  }
}
