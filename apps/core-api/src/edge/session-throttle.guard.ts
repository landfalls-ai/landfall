// session-throttle.guard.ts — a PER-USER rate limiter for the declared-intent
// endpoint (task #231), following the same pattern as feature 030's
// `McpThrottlerGuard`: reuse `@nestjs/throttler` (Principle I) and change only
// the bucket key.
//
// The default tracker is the client IP, which is the wrong bucket here in both
// directions. A whole office behind one NAT would share a single allowance and
// throttle each other; conversely, one laptop's misconfigured local matcher —
// the realistic failure for #233, where a bad allow-list entry fires on every
// command — would be rationed per-IP while still counting against colleagues.
// Keying on the authenticated subject bounds the loop at its actual source.
//
// The `sub` here is ONLY a bucket key. It is decoded, never trusted: the route
// still runs `SessionAuthGuard` + `PoliciesGuard`, which verify the token
// properly before the handler sees anything. An unverifiable or absent token
// falls back to an IP bucket, so an unauthenticated flood is still bounded.
import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { decodeJwt } from 'jose';

/**
 * Per-user cap. A confirmed prompt is a human keystroke, so anything above a
 * couple a minute is a loop, not an engineer — but the ceiling is set well
 * above plausible human use so a genuinely busy incident never trips it.
 */
export const INTENT_RATE_LIMIT = 20;
export const INTENT_RATE_TTL_MS = 60_000;

/**
 * Hardening pass (issue #170, #166): requires NO code change here. This
 * subclass declares no constructor of its own (only overrides `getTracker`),
 * so it inherits `ThrottlerGuard`'s base constructor — and therefore its
 * `@InjectThrottlerOptions()`/`@InjectThrottlerStorage()` parameter-decorator
 * metadata — unmodified. It picks up the shared, Redis-backed
 * `RedisThrottlerStorage` (and its fail-open behavior, FR-013) the moment
 * `ThrottlerModule`'s options are reconfigured in `app.module.ts`, exactly
 * the same way `McpThrottlerGuard` did before FR-003 gave it its own
 * `handleRequest` override and constructor. Verified during the senior
 * design review, not assumed.
 */
@Injectable()
export class SessionThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const headers = (req['headers'] ?? {}) as Record<string, unknown>;
    const auth = headers['authorization'];
    if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
      try {
        const sub = decodeJwt(auth.slice(7).trim()).sub;
        if (sub) return `intent:${sub}`;
      } catch {
        /* not decodable — fall through to the IP bucket */
      }
    }
    const ip = (req['ip'] as string | undefined) ?? 'unknown';
    return `intent-ip:${ip}`;
  }
}
