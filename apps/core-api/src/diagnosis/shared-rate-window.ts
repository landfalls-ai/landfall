// shared-rate-window.ts — feature 20260818-202035 (T002). A cross-instance,
// Redis-backed replacement for ChatReactionService's rolling-60s rate window,
// which the senior design review found (research.md D2) was a plain in-process
// `Map<string, number[]>` — harmless while a "reaction" was a free template
// render, but a real Constitution Principle III gap once this feature turns
// each count into a genuine, costed LLM call: under horizontal scale (multiple
// core-api replicas), each replica would independently grant its own budget,
// multiplying real spend past CHAT_REACTION_MAX_PER_MIN.
//
// Mirrors this codebase's own established Redis idiom (SloBurnRateCache,
// apps/core-api/src/slo/slo-burn-rate.cache.ts): lazy connection (so specs that
// never touch chat reactions never open a socket), best-effort/fail-open on a
// Redis error (degrading to the old per-instance behavior is strictly better
// than silently blocking every directed message because Redis had a blip), and
// an atomic Lua script so concurrent callers across replicas can never both
// observe "under budget" for the same slot (the same check-then-act race class
// PR #1928/withRunStartLock closed for full investigation runs).
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { AppConfigService } from '@landfall/config';

const WINDOW_MS = 60_000;

/** Tenant/incident-scoped so one incident's burst can never borrow another's
 * budget. `scope` is `incidentId` for the main-room window (FR-003) or
 * `${incidentId}:${humanActorId}` for a sub-investigation's own independent
 * budget (FR-009) — the caller decides which key shape to pass; this module
 * has no opinion beyond "whatever string you give it gets its own budget". */
const key = (scope: string) => `chat-reaction:rate:${scope}`;

/**
 * Atomic sliding-window-log check-and-acquire: prune entries older than
 * WINDOW_MS, then admit iff the remaining count is still under `maxPerMin`.
 * KEYS[1] = the window's sorted-set key. ARGV[1] = now (ms). ARGV[2] = window
 * size (ms). ARGV[3] = max per window. ARGV[4] = a unique member for this
 * attempt (so two calls in the same millisecond don't collide as one ZADD).
 * Returns 1 (admitted) or 0 (over budget) — the check and the write happen in
 * one Lua invocation, so no two concurrent callers can both read "under
 * budget" for what only has room for one of them.
 */
const TRY_ACQUIRE_SCRIPT = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local max = tonumber(ARGV[3])
local member = ARGV[4]
redis.call("zremrangebyscore", key, "-inf", now - windowMs)
local count = redis.call("zcard", key)
if count < max then
  redis.call("zadd", key, now, member)
  redis.call("pexpire", key, windowMs)
  return 1
else
  return 0
end
`;

@Injectable()
export class SharedRateWindow implements OnModuleDestroy {
  private readonly logger = new Logger(SharedRateWindow.name);
  private client?: Redis;

  constructor(private readonly config: AppConfigService) {}

  /** Lazy, matching SloBurnRateCache's own reasoning (docblock above) — see
   * that file for why eager construction in the constructor is the wrong
   * default here. */
  private get redis(): Redis {
    if (!this.client) {
      this.client = new Redis(this.config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2 });
      this.client.on('error', (e) => this.logger.warn(`shared rate window redis error: ${e.message}`));
    }
    return this.client;
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.client) return;
    try {
      await this.client.quit();
    } catch {
      /* shutting down anyway */
    }
  }

  /**
   * Attempt to consume one slot of `scope`'s rolling-60s budget. Returns
   * `true` if admitted (the caller should proceed with its real, costed
   * turn), `false` if `scope` is already at `maxPerMin` within the last
   * minute.
   *
   * Fail-open on a Redis error (logged, not thrown): a directed chat message
   * going unanswered because of an infrastructure blip is a worse failure
   * mode for this product than one instance briefly reverting to its own
   * local judgment, matching the existing SLO cache's identical tradeoff.
   */
  async tryAcquire(scope: string, maxPerMin: number): Promise<boolean> {
    try {
      const now = Date.now();
      const member = `${now}:${Math.random().toString(36).slice(2)}`;
      const res = await this.redis.eval(TRY_ACQUIRE_SCRIPT, 1, key(scope), now, WINDOW_MS, maxPerMin, member);
      return res === 1;
    } catch (e) {
      this.logger.warn(`rate window unavailable for ${scope}, admitting: ${e instanceof Error ? e.message : String(e)}`);
      return true;
    }
  }
}
