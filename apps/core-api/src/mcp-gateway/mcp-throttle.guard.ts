// mcp-throttle.guard.ts — a per-IDENTITY rate limiter for the remote MCP gateway
// (feature 030, FR-011/SC-007). Reuses @nestjs/throttler (Principle I) but keys
// the bucket on the authenticated subject (the token `sub`) rather than the
// client IP, so a single caller cannot exhaust capacity or probe the system —
// and one caller's burst never starves another tenant. The `sub` here is only a
// bucket key (decoded, NOT trusted for authorization — the service still fully
// verifies the token before returning any data), so an unverifiable token falls
// back to an IP bucket.
import { Injectable } from '@nestjs/common';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerModuleOptions,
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
   * Hardening pass (issue #166, FR-003): a subclass constructor does NOT
   * inherit `@InjectThrottlerOptions()`/`@InjectThrottlerStorage()`'s
   * parameter-decorator metadata from the base class — omitting this
   * re-application is a hard boot-time DI failure ("Nest can't resolve
   * dependencies of McpThrottlerGuard"), not a silent bug (research.md's
   * Senior Design Review Corrections §5). All three base parameters MUST be
   * forwarded to `super()` unchanged.
   */
  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storage: ThrottlerStorage,
    reflector: Reflector,
    private readonly config: AppConfigService,
  ) {
    super(options, storage, reflector);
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
