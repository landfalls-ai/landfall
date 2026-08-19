// mcp-throttle.guard.ts — a per-IDENTITY rate limiter for the remote MCP gateway
// (feature 030, FR-011/SC-007). Reuses @nestjs/throttler (Principle I) but keys
// the bucket on the authenticated subject (the token `sub`) rather than the
// client IP, so a single caller cannot exhaust capacity or probe the system —
// and one caller's burst never starves another tenant. The `sub` here is only a
// bucket key (decoded, NOT trusted for authorization — the service still fully
// verifies the token before returning any data), so an unverifiable token falls
// back to an IP bucket.
import { Inject, Injectable } from '@nestjs/common';
import {
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerRequest,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import { Reflector } from '@nestjs/core';
import { decodeJwt } from 'jose';
import { AppConfigService } from '@landfall/config';

/**
 * The `mcp` named throttler's compile-time placeholder limit (decorator
 * metadata on `McpGatewayController` is fixed at class-definition time, before
 * any injector exists — see this guard's `handleRequest` override below, which
 * is the actual, live, per-request source of truth). Kept only because
 * `@Throttle({ mcp: { limit: MCP_RATE_LIMIT, ttl: MCP_RATE_TTL_MS } })` still
 * requires SOME value; it is never read for its own sake past module import.
 */
export const MCP_RATE_LIMIT = Number(process.env.MCP_GATEWAY_RATE_LIMIT ?? 60);
export const MCP_RATE_TTL_MS = 60_000;

@Injectable()
export class McpThrottlerGuard extends ThrottlerGuard {
  /**
   * PR #1963 review round 3 (blocking finding 2b): this guard deliberately
   * does NOT inject `@InjectThrottlerOptions()` (the shared, `@Global()`
   * `THROTTLER_OPTIONS` value `app.module.ts`'s `ThrottlerModule.forRootAsync`
   * provides) and instead builds its OWN, self-contained options object here,
   * containing only the `mcp` named throttler.
   *
   * Why: `@nestjs/throttler`'s `ThrottlerModule` is decorated `@Global()`
   * (verified against the installed 6.5.0 source,
   * `throttler.module.js`), so there is exactly ONE `THROTTLER_OPTIONS`
   * value visible application-wide — a second `ThrottlerModule.forRootAsync`
   * import scoped to `McpGatewayModule` would not create an isolated,
   * module-local registration the way a non-global dynamic module would; it
   * would just be a second provider for the same global token, which Nest
   * does not merge or scope per-importer. The original fix (FR-003a) instead
   * left `mcp` registered in the ONE global `THROTTLER_OPTIONS` array
   * (`app.module.ts`) and tried to exempt these routes from the global
   * `APP_GUARD`'s enforcement of it via `@SkipThrottle({ default: true })` —
   * but `@SkipThrottle` metadata is keyed per throttler NAME
   * (`THROTTLER_SKIP + namedThrottler.name`), so skipping `default` does
   * nothing to `mcp`, and the global `APP_GUARD` (a plain `ThrottlerGuard`,
   * IP-tracked, reading the frozen `MCP_RATE_LIMIT` decorator value) kept
   * enforcing `mcp` in addition to this guard — the double-enforcement the
   * fix was supposed to remove, just relocated from `default` to `mcp`.
   *
   * The actual fix has two parts, verified against `throttler.guard.js`'s
   * `onModuleInit`/`canActivate`: (1) `app.module.ts`'s global
   * `THROTTLER_OPTIONS` no longer lists `mcp` at all, so the global
   * `APP_GUARD`'s own `this.throttlers` never contains an `mcp` entry to
   * iterate — it is a complete no-op on these routes once `default` is
   * skipped; (2) THIS guard supplies its own throttlers array directly to
   * `super()`, independent of the global registration, so its own
   * `canActivate()` loop still has `mcp` to enforce regardless of what the
   * global guard knows about. `@InjectThrottlerStorage()` is still injected
   * and forwarded — the shared Redis-backed storage is exactly what SHOULD be
   * reused (distributed counting must still work), only the per-guard
   * THROTTLER OPTIONS (which throttlers exist, and this guard's own
   * `getTracker`/`handleRequest` overrides below) are guard-local.
   *
   * `@Inject(Reflector)` is explicit (not left to bare type-based inference)
   * because it MUST be — empirically confirmed while adding this test
   * coverage: with exactly one other constructor parameter carrying an
   * explicit param decorator (`@InjectThrottlerStorage()` above) and
   * `reflector` left to resolve purely from `design:paramtypes`, Nest's DI
   * resolves it to the WRONG value entirely (the storage instance, not a
   * `Reflector`) in this codebase's actual reflect-metadata/ts-jest setup —
   * verified by a real HTTP round trip through a booted app, not just a
   * `moduleRef.get()` identity check. Explicitly decorating every
   * constructor parameter sidesteps whatever `design:paramtypes` quirk
   * causes that misalignment.
   */
  constructor(
    @InjectThrottlerStorage() storage: ThrottlerStorage,
    @Inject(Reflector) reflector: Reflector,
    private readonly config: AppConfigService,
  ) {
    super(
      { throttlers: [{ name: 'mcp', limit: MCP_RATE_LIMIT, ttl: MCP_RATE_TTL_MS }] },
      storage,
      reflector,
    );
  }

  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const headers = (req['headers'] ?? {}) as Record<string, unknown>;
    const auth = headers['authorization'];
    if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
      const token = auth.slice(7).trim();
      try {
        const sub = decodeJwt(token).sub;
        if (sub) return `mcp:${sub}`;
      } catch {
        /* not decodable — fall through to IP bucket */
      }
    }
    const ip = (req['ip'] as string | undefined) ?? 'unknown';
    return `mcp-ip:${ip}`;
  }

  /**
   * Hardening pass (issue #166, FR-003): resolve the effective limit from the
   * DI-injected, schema-validated `AppConfigService.mcpGateway.rateLimit`
   * rather than the frozen `MCP_RATE_LIMIT` module constant the `@Throttle`
   * decorator still carries as a placeholder. `requestProps.getTracker` is
   * already bound (`ThrottlerGuard.onModuleInit`), so this override does not
   * disturb `getTracker`'s own override above — the two are independent
   * (verified during the senior design review).
   */
  protected override async handleRequest(requestProps: ThrottlerRequest): Promise<boolean> {
    return super.handleRequest({
      ...requestProps,
      limit: this.config.mcpGateway.rateLimit,
    });
  }
}
