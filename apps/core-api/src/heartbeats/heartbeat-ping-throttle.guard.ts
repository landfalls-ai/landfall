// heartbeat-ping-throttle.guard.ts — specs/066-tenant-heartbeats (epic #199, story #224).
// A tenant-keyed rate limiter for the ping endpoint (FR-011/SC-004), following
// `McpThrottlerGuard`'s own documented pattern: a guard-local `throttlers` array (never the
// shared, `@Global()` THROTTLER_OPTIONS) plus a `getTracker()` override.
//
// research.md S5 (real design-fork, resolved): `getTracker()` reads `request.params.slug`
// DIRECTLY — never `request.triggerOrg` (set only by `HeartbeatPingGuard`, which may not have run
// yet) — so this guard has NO dependency on `@UseGuards()` declaration order. It is declared FIRST
// on the ping route precisely so the cheap, no-DB rate check runs before the token-hash-and-lookup
// work FR-011 requires to be gated behind it.
//
// research.md S6 (double-enforcement): this guard's `throttlers` array is named `heartbeat-ping`,
// never registered in the shared global THROTTLER_OPTIONS (which lists only `default` —
// `apps/core-api/src/rate-limit/throttler-options.ts`) — so there is nothing to remove from that
// global registration. The ping route itself carries `@SkipThrottle({ default: true })` so the
// global APP_GUARD's own `default` throttler does not ALSO enforce its IP bucket on top of this
// guard's tenant-keyed one (mcp-throttle-double-enforcement.spec.ts is the regression test for
// exactly this trap on the MCP gateway's own guard).
import { Inject, Injectable } from '@nestjs/common';
import { InjectThrottlerStorage, ThrottlerGuard, type ThrottlerStorage } from '@nestjs/throttler';
import { Reflector } from '@nestjs/core';

export const HEARTBEAT_PING_RATE_LIMIT = Number(process.env.HEARTBEAT_PING_RATE_LIMIT ?? 60);
export const HEARTBEAT_PING_RATE_TTL_MS = 60_000;

@Injectable()
export class HeartbeatPingThrottleGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerStorage() storage: ThrottlerStorage,
    @Inject(Reflector) reflector: Reflector,
  ) {
    super(
      { throttlers: [{ name: 'heartbeat-ping', limit: HEARTBEAT_PING_RATE_LIMIT, ttl: HEARTBEAT_PING_RATE_TTL_MS }] },
      storage,
      reflector,
    );
  }

  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const params = (req['params'] ?? {}) as Record<string, unknown>;
    const slug = typeof params['slug'] === 'string' ? (params['slug'] as string) : 'unknown';
    return `heartbeat-ping:${slug}`;
  }
}
