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
   * Waits for a slot. Resolves null when one was taken, or the message to refuse with. A limit of 0
   * turns that window off rather than blocking everything, because 0 for a rate is far more likely a
   * mistake than a request to brick the product (use AI_ENABLED for that).
   */
  async acquire(tenantId: string, limits: Pick<AiLimits, 'bedrockRpmBudget' | 'bedrockOrgRpmMax' | 'bedrockRpmMaxWaitMs'>, sleep: Sleep = realSleep, now: () => number = Date.now): Promise<string | null> {
    const deadline = now() + limits.bedrockRpmMaxWaitMs;
    for (;;) {
      const orgOk = limits.bedrockOrgRpmMax === 0 || (await this.window.tryAcquire(`ai:org:${tenantId}`, limits.bedrockOrgRpmMax, WINDOW_MS));
      if (orgOk) {
        const globalOk = limits.bedrockRpmBudget === 0 || (await this.window.tryAcquire('ai:global', limits.bedrockRpmBudget, WINDOW_MS));
        if (globalOk) return null;
        if (now() >= deadline) return SHARED_BUSY;
      } else if (now() >= deadline) {
        return ORG_BUSY;
      }
      await sleep(Math.max(1, Math.min(POLL_MS, deadline - now())));
    }
  }
}
