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
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS_CLIENT } from '@landfall/kv';
import { TRY_ACQUIRE_SCRIPT } from '../kv/redis-lock';

const WINDOW_MS = 60_000;

/** Tenant/incident-scoped so one incident's burst can never borrow another's
 * budget. `scope` is `incidentId` for the main-room window (FR-003) or
 * `${incidentId}:${humanActorId}` for a sub-investigation's own independent
 * budget (FR-009) — the caller decides which key shape to pass; this module
 * has no opinion beyond "whatever string you give it gets its own budget". */
const key = (scope: string) => `chat-reaction:rate:${scope}`;

@Injectable()
export class SharedRateWindow {
  private readonly logger = new Logger(SharedRateWindow.name);
  private warnedNoClient = false;

  constructor(@Inject(REDIS_CLIENT) private readonly client: Redis | null) {}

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
    if (!this.client) {
      if (!this.warnedNoClient) {
        this.warnedNoClient = true;
        this.logger.warn('no shared Redis client (KV_STORE=memory): the chat-reaction rate window admits every call');
      }
      return true;
    }
    try {
      const now = Date.now();
      const member = `${now}:${Math.random().toString(36).slice(2)}`;
      const res = await this.client.eval(TRY_ACQUIRE_SCRIPT, 1, key(scope), now, WINDOW_MS, maxPerMin, member);
      return res === 1;
    } catch (e) {
      this.logger.warn(`rate window unavailable for ${scope}, admitting: ${e instanceof Error ? e.message : String(e)}`);
      return true;
    }
  }
}
