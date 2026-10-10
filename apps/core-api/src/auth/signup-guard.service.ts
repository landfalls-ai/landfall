import { BadRequestException, HttpException, Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { isBlockedEmailDomain, parseAiLimits, type AiLimits } from '@landfall/ai-guardrails';
import { createHash } from 'node:crypto';
import { SharedRateWindow } from '../diagnosis/shared-rate-window';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

/**
 * specs/20261010-cost-guardrails (signup protection): what runs BEFORE a registration costs anything
 * (the argon2 hash is the first expensive step). In order: a disposable address, an optional Turnstile
 * check, a per-email limit and a per-IP limit. The existing 5 per 15 minutes per IP throttle stays on
 * the route; these are the longer windows a patient bot gets under it.
 *
 * The client address is `req.ip`, which is what the throttler keys on too (AppThrottlerGuard falls
 * through to it for HTTP), so a limit here and a limit there describe the same caller.
 */
@Injectable()
export class SignupGuardService {
  private readonly logger = new Logger(SignupGuardService.name);
  private readonly limits: AiLimits;

  constructor(
    private readonly config: AppConfigService,
    private readonly window: SharedRateWindow,
  ) {
    this.limits = parseAiLimits(this.config.aiLimitEnv);
  }

  async check(args: { email: string; ip: string; turnstileToken?: unknown }, doFetch: FetchLike = fetch as unknown as FetchLike): Promise<void> {
    if (isBlockedEmailDomain(args.email, this.limits.signupBlockedEmailDomains)) {
      throw new BadRequestException('Please register with your work email address. Temporary addresses are not accepted.');
    }

    const secret = this.config.turnstileSecretKey;
    if (secret && !(await this.turnstileOk(secret, args.turnstileToken, args.ip, doFetch))) {
      throw new BadRequestException('We could not confirm you are a person. Please try again.');
    }

    const emailKey = createHash('sha256').update(args.email.trim().toLowerCase()).digest('hex').slice(0, 32);
    const emailScope = `signup:email:${emailKey}`;
    const ipScope = `signup:ip:${args.ip}`;
    // Check BOTH windows before spending EITHER (finding 5): a refusal on one used to leave a slot taken
    // in the other, so a blocked address kept using up the quota of an innocent one behind the same IP.
    // The attempt that gets this far is one that proceeds to registration, so it is the one that counts.
    // A registration that then fails for its own reasons (the address is already taken, say) still spent
    // its slot: it was an attempt, and the per-email window of 5 an hour is there to bound exactly that.
    const emailRoom = await this.window.wouldAdmit(emailScope, this.limits.signupPerEmailPerHour, HOUR_MS);
    const ipRoom = await this.window.wouldAdmit(ipScope, this.limits.signupPerIpPerDay, DAY_MS);
    if (!emailRoom || !ipRoom) {
      throw new HttpException('Too many registration attempts. Please try again later.', 429);
    }
    await this.window.tryAcquire(emailScope, this.limits.signupPerEmailPerHour, HOUR_MS);
    await this.window.tryAcquire(ipScope, this.limits.signupPerIpPerDay, DAY_MS);
  }

  /** Fails CLOSED: with a secret configured the operator asked for the check, so an unreachable verifier refuses. */
  private async turnstileOk(secret: string, token: unknown, ip: string, doFetch: FetchLike): Promise<boolean> {
    if (typeof token !== 'string' || token.length === 0 || token.length > 2048) return false;
    try {
      const res = await doFetch(SITEVERIFY, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ secret, response: token, remoteip: ip }).toString(),
      });
      if (!res.ok) return false;
      return (await res.json() as { success?: boolean }).success === true;
    } catch (e) {
      this.logger.warn(`Turnstile verification failed to run: ${(e as Error).message}`);
      return false;
    }
  }
}
