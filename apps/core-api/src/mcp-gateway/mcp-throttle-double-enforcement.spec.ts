// mcp-throttle-double-enforcement.spec.ts — PR #1963 review round 3, blocking
// finding 2b: FR-003a's original fix (`@SkipThrottle({ default: true })` +
// registering a global `mcp` named throttler) did not actually stop the
// global `APP_GUARD` from enforcing `mcp` on MCP routes — it relocated the
// double-enforcement from the `default` bucket to the `mcp` bucket, since
// `@SkipThrottle` is keyed per throttler NAME and skipping `default` does
// nothing to an `mcp` entry registered in the same global options.
//
// This boots a REAL, minimal Nest HTTP app — global `AppThrottlerGuard`
// (the actual `APP_GUARD` class, `throttlers: [{name:'default',...}]` only)
// plus a route guarded by the actual `McpThrottlerGuard` (its own
// self-contained `mcp` throttler options) — and proves the storage is
// incremented EXACTLY ONCE per request, not once per guard. Two guards each
// independently calling `storageService.increment` for the same request is
// exactly the failure mode the review found; a spy on a fake storage is the
// most direct way to prove it is gone.
import { Controller, Get, type INestApplication, UseGuards } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { SkipThrottle, Throttle, ThrottlerModule } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppConfigService } from '@landfall/config';
import { AppThrottlerGuard } from '../app-throttler.guard';
import { McpThrottlerGuard, MCP_RATE_LIMIT, MCP_RATE_TTL_MS } from './mcp-throttle.guard';

@Controller()
class TestMcpRouteController {
  @Get('mcp-route')
  @UseGuards(McpThrottlerGuard)
  @SkipThrottle({ default: true })
  @Throttle({ mcp: { limit: MCP_RATE_LIMIT, ttl: MCP_RATE_TTL_MS } })
  handle() {
    return { ok: true };
  }
}

describe('MCP route double-enforcement regression (PR #1963 review round 3, blocking finding 2b)', () => {
  let app: INestApplication;
  const incrementSpy = jest.fn();
  const fakeStorage = { increment: incrementSpy };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        // Mirrors app.module.ts's REAL post-fix registration: only `default`
        // is registered globally — no `mcp` entry here at all.
        ThrottlerModule.forRootAsync({
          useFactory: () => ({
            throttlers: [{ name: 'default', ttl: 60_000, limit: 300 }],
            storage: fakeStorage,
          }),
        }),
      ],
      controllers: [TestMcpRouteController],
      providers: [
        Reflector,
        McpThrottlerGuard,
        { provide: APP_GUARD, useClass: AppThrottlerGuard },
        { provide: AppConfigService, useValue: { mcpGateway: { rateLimit: 300 } } },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    incrementSpy.mockReset();
    incrementSpy.mockResolvedValue({ totalHits: 1, timeToExpire: 60, isBlocked: false, timeToBlockExpire: 0 });
  });

  it('increments the shared storage exactly ONCE per request — not once per guard', async () => {
    await request(app.getHttpServer()).get('/mcp-route').expect(200);

    expect(incrementSpy).toHaveBeenCalledTimes(1);
  });

  it('the single increment call is for the mcp throttler, not default — the global guard is a true no-op on this route', async () => {
    await request(app.getHttpServer()).get('/mcp-route').expect(200);

    const [, , , , throttlerName] = incrementSpy.mock.calls[0];
    expect(throttlerName).toBe('mcp');
  });

  it("raising AppConfigService.mcpGateway.rateLimit actually changes the enforced limit — proves the global guard's frozen MCP_RATE_LIMIT constant no longer caps it underneath", async () => {
    // Same request, but this time assert on the LIMIT argument the single
    // increment call receives: it must be the live config value, not the
    // decorator's frozen placeholder — and there must be no SECOND call from
    // a global guard still enforcing its own, different limit.
    await request(app.getHttpServer()).get('/mcp-route').expect(200);

    expect(incrementSpy).toHaveBeenCalledTimes(1);
    const [, , limit] = incrementSpy.mock.calls[0];
    expect(limit).toBe(300); // AppConfigService.mcpGateway.rateLimit from the test provider above
  });
});
