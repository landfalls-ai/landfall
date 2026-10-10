// shared-rate-window.ts — feature 20260818-202035 (T002). A cross-instance,
// Redis-backed replacement for ChatReactionService's rolling-60s rate window,
// which the senior design review found (research.md D2) was a plain in-process
// `Map<string, number[]>` — harmless while a "reaction" was a free template
// render, but a real Constitution Principle III gap once this feature turns
// each count into a genuine, costed LLM call: under horizontal scale (multiple
// core-api replicas), each replica would independently grant its own budget,
// multiplying real spend past CHAT_REACTION_MAX_PER_MIN.
//
// Best-effort/fail-open on a Redis error (degrading to admission is strictly
// better than silently blocking every directed message because Redis had a
// blip), and an atomic Lua script so concurrent callers across replicas can
// never both observe "under budget" for the same slot (the same check-then-act
// race class PR #1928/withRunStartLock closed for full investigation runs).
//
// Pluggable-core T045: on the process's shared `REDIS_CLIENT`, and on the RAW
// client rather than the `DistributedLock` port — `TRY_ACQUIRE_SCRIPT` (now
// exported by `kv/redis-lock.ts`) is a sliding-window-log ADMISSION check that
// admits up to N callers per minute, not a mutex; a lock is its `max = 1`,
// hold-until-released special case and cannot express it. Under
// `KV_STORE=memory` there is no client: every call admits, logged once, the
// same answer a Redis outage gets — never a hidden per-process budget.
//
// 20260825-architecture-auto-mapping (senior design review S1, research R6/R15): this class
// is reused, not duplicated, for the architecture-mapping per-connection provider-call budget
// (FR-017) — a second caller that needed the identical cross-replica admission-counter shape.
// `windowMs` was added as an additive, defaulted third parameter so `ChatReactionService`'s
// existing 60-second call site is byte-identical in behavior; a caller needing a different
// window (this feature's own pass-duration window, `MAPPING_PASS_LOCK_TTL_MS`) passes it
// explicitly. The Redis key prefix was generalized from the single hardcoded
// `chat-reaction:rate:` to a neutral `rate-window:` shared by every caller — each caller's own
// `scope` string (already required to be globally distinguishing, per this class's own
// contract) keeps different callers' budgets from ever colliding.
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS_CLIENT } from '@landfall/kv';
import { TRY_ACQUIRE_SCRIPT } from '../kv/redis-lock';
import { errorMessage } from '../common/error-message';

const DEFAULT_WINDOW_MS = 60_000;

/** Every caller's own scope, so one caller's burst can never borrow another's budget. `scope`
 * is `incidentId` for ChatReactionService's main-room window (FR-003), `${incidentId}:
 * ${humanActorId}` for its sub-investigation window (FR-009), or
 * `architecture-mapping:${tenantId}:${provider}:${connectionId}` for this feature's own
 * per-connection budget (research R15) — the caller decides which key shape to pass; this
 * module has no opinion beyond "whatever string you give it gets its own budget". */
const key = (scope: string) => `rate-window:${scope}`;

@Injectable()
export class SharedRateWindow {
  private readonly logger = new Logger(SharedRateWindow.name);
  private warnedNoClient = false;

  constructor(@Inject(REDIS_CLIENT) private readonly client: Redis | null) {}

  /**
   * Attempt to consume one slot of `scope`'s rolling budget within `windowMs` (default 60s,
   * `ChatReactionService`'s original window). Returns `true` if admitted (the caller should
   * proceed with its real, costed turn/call), `false` if `scope` is already at `max` within
   * the window.
   *
   * Fail-open on a Redis error (logged, not thrown): a directed chat message going unanswered,
   * or a mapping pass's read stopping, because of an infrastructure blip is a worse failure
   * mode for this product than one instance briefly reverting to its own local judgment,
   * matching the existing SLO cache's identical tradeoff.
   */
  /**
   * Whether `tryAcquire(scope, max, windowMs)` would admit right now, WITHOUT taking a slot. For a caller
   * that must check several windows and spend none of them unless all admit (registration limits). Not
   * atomic with a later `tryAcquire`: under a race both windows may briefly admit one extra caller, which
   * is acceptable for an abuse limit. Fail-open exactly like `tryAcquire`.
   */
  async wouldAdmit(scope: string, max: number, windowMs: number = DEFAULT_WINDOW_MS): Promise<boolean> {
    if (!this.client) return true;
    try {
      await this.client.zremrangebyscore(key(scope), '-inf', Date.now() - windowMs);
      return (await this.client.zcard(key(scope))) < max;
    } catch (e) {
      this.logger.warn(`rate window unavailable for ${scope}, admitting: ${errorMessage(e)}`);
      return true;
    }
  }

  async tryAcquire(scope: string, max: number, windowMs: number = DEFAULT_WINDOW_MS): Promise<boolean> {
    if (!this.client) {
      if (!this.warnedNoClient) {
        this.warnedNoClient = true;
        this.logger.warn('no shared Redis client (KV_STORE=memory): the rate window admits every call');
      }
      return true;
    }
    try {
      const now = Date.now();
      const member = `${now}:${Math.random().toString(36).slice(2)}`;
      const res = await this.client.eval(TRY_ACQUIRE_SCRIPT, 1, key(scope), now, windowMs, max, member);
      return res === 1;
    } catch (e) {
      this.logger.warn(`rate window unavailable for ${scope}, admitting: ${errorMessage(e)}`);
      return true;
    }
  }
}
