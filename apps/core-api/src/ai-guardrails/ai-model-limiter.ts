// ai-model-limiter.ts: a fair share of the shared Bedrock requests-per-minute quota.
//
// Bedrock's per-minute request quota (about 10 for Haiku 4.5 on 2026-10-04, see model.mjs) is the only
// hard ceiling on the whole account, and every organization draws on it. Without a share, one
// organization looping on investigations starves every other organization's, which is a service
// problem as much as a cost one.
//
// Two rolling one-minute windows, both on the shared Redis client through SharedRateWindow (so the
// count is right across replicas):
//
//   ai:org:<tenant>   at most `bedrockOrgRpmMax` requests a minute for one organization
//   ai:global         at most `bedrockRpmBudget` requests a minute for everyone together
//
// The organization window is taken first. If the global window is then full, the organization's slot
// is spent for nothing; that is the safer way round, because taking the global slot first and failing
// on the organization window would leak the SHARED budget to a caller that was never going to use it.
//
// A caller does not fail on the first full window: it waits a short while for one to free up, because
// a minute-long window frees a slot every few seconds at these rates, and a refusal here ends an
// investigation. After `bedrockRpmMaxWaitMs` it gives up and returns the text a person will read.
//
// Fail-open, like SharedRateWindow itself: if Redis is unavailable every call is admitted. The daily
// caps, which are what bound cost, are counted in Postgres and do not depend on Redis.
import { Injectable } from '@nestjs/common';
import type { AiLimits } from '@landfall/ai-guardrails';
import { SharedRateWindow } from '../diagnosis/shared-rate-window';

const WINDOW_MS = 60_000;
const POLL_MS = 1_000;

const ORG_BUSY =
  'This organization is sending a lot of requests to the model right now, so this one was held back. Try again in a minute.';
const SHARED_BUSY =
  'The shared AI capacity is fully used right now, so this request was held back. Try again in a minute.';

export type Sleep = (ms: number) => Promise<void>;
const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

@Injectable()
export class AiModelLimiter {
  constructor(private readonly window: SharedRateWindow) {}

  /**
   * Waits for a slot. Resolves null when one was taken, or the message to refuse with.
   *
   * Two phases, in this order, because the order is the fix for a leak: the ORGANIZATION slot is taken
   * once, and only then is the GLOBAL window polled. The first draft retried both in one loop, so while
   * the shared window was full every poll took (and never gave back) another organization slot; a busy
   * shared quota used up the organization's whole share in a few seconds and then reported the
   * organization as the busy one, with the leak lasting a full window. Taking the organization slot first
   * still means a refusal at the global window spends one organization slot for nothing, which is the
   * safer way round: the shared budget must never leak to a caller that was not going to use it.
   *
   * A limit is always at least 1 (the config parser rejects 0 for every cap), so neither window is ever
   * "off".
   *
   * A FULL WINDOW IS BACKPRESSURE, NOT A STOP (review M2 of PR #2354). A rolling one minute window frees a
   * slot within a minute, and an investigation has a run deadline of two minutes, so a run that makes more
   * calls than the window allows should be slowed to the window's pace, not ended. `deadlineAt` is the
   * moment the caller's run will be abandoned anyway: the wait lasts until then, and only a wait that
   * would pass it is a hard stop (a slot that frees after the run is gone is no use to it). With no
   * deadline (a caller with no run timeout) the wait is capped by `bedrockRpmMaxWaitMs`, whose default is
   * longer than one window so a single full window is always waited out.
   */
  async acquire(
    tenantId: string,
    limits: Pick<AiLimits, 'bedrockRpmBudget' | 'bedrockOrgRpmMax' | 'bedrockRpmMaxWaitMs'>,
    sleep: Sleep = realSleep,
    now: () => number = Date.now,
    deadlineAt?: number,
  ): Promise<string | null> {
    const deadline = deadlineAt ?? now() + limits.bedrockRpmMaxWaitMs;
    const pause = () => sleep(Math.max(1, Math.min(POLL_MS, deadline - now())));

    while (!(await this.window.tryAcquire(`ai:org:${tenantId}`, limits.bedrockOrgRpmMax, WINDOW_MS))) {
      if (now() >= deadline) return ORG_BUSY;
      await pause();
    }
    while (!(await this.window.tryAcquire('ai:global', limits.bedrockRpmBudget, WINDOW_MS))) {
      if (now() >= deadline) return SHARED_BUSY;
      await pause();
    }
    return null;
  }
}
