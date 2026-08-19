// mcp-throttle.guard.spec.ts — hardening pass (issue #166, FR-003).
//
// Three things this test exists specifically to catch: (1) a subclass
// constructor does NOT inherit @InjectThrottlerStorage()'s parameter-decorator
// metadata from the base ThrottlerGuard class — omitting the re-application
// is a hard boot-time DI failure, not a silent bug, so this constructs the
// guard through Nest's real DI container (Test.createTestingModule), not
// `new McpThrottlerGuard(...)` directly, specifically so a missing decorator
// would surface the same way it would in production; (2) handleRequest MUST
// resolve `limit` from AppConfigService.mcpGateway.rateLimit, live, not the
// frozen MCP_RATE_LIMIT module constant; (3) since PR #1963 review round 3
// (blocking finding 2b), the guard's throttlers array is now self-contained
// — built directly in its own constructor, NOT sourced from
// @InjectThrottlerOptions() / the shared @Global() THROTTLER_OPTIONS value —
// so it works correctly regardless of what (if anything) is registered
// globally. See mcp-throttle-double-enforcement.spec.ts for the direct
// regression test against the double-enforcement bug this fixed.
import { Test } from '@nestjs/testing';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { McpThrottlerGuard } from './mcp-throttle.guard';
import { AppConfigService } from '@landfall/config';

describe('McpThrottlerGuard', () => {
  function makeConfig(rateLimit: number): AppConfigService {
    return {
      mcpGateway: { rateLimit },
    } as unknown as AppConfigService;
  }

  it('resolves through Nest DI without error (constructor decorator re-application is correct)', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }])],
      providers: [
        McpThrottlerGuard,
        { provide: AppConfigService, useValue: makeConfig(60) },
      ],
    }).compile();

    // This resolution itself is the regression test: if the constructor's
    // @InjectThrottlerOptions()/@InjectThrottlerStorage() re-application were
    // ever dropped, Nest would throw here with an unresolved-dependency error
    // ("Nest can't resolve dependencies of McpThrottlerGuard (?, ?, ...)").
    const guard = moduleRef.get(McpThrottlerGuard);
    expect(guard).toBeInstanceOf(McpThrottlerGuard);
    expect(guard).toBeInstanceOf(ThrottlerGuard);
  });

  it("handleRequest resolves the limit from AppConfigService.mcpGateway.rateLimit, not a frozen constant", async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }])],
      providers: [
        McpThrottlerGuard,
        { provide: AppConfigService, useValue: makeConfig(7) },
      ],
    }).compile();
    const guard = moduleRef.get(McpThrottlerGuard);

    // Spy on the base class's handleRequest to inspect what limit this
    // override actually forwards, without needing a full ExecutionContext.
    const baseHandleRequest = jest
      .spyOn(
        ThrottlerGuard.prototype as unknown as { handleRequest: (...args: unknown[]) => Promise<boolean> },
        'handleRequest',
      )
      .mockResolvedValue(true);

    const fakeRequestProps = {
      context: {} as never,
      limit: 999, // the decorator's own placeholder — MUST be overridden
      ttl: 60_000,
      throttler: { name: 'mcp' } as never,
      blockDuration: 0,
      getTracker: jest.fn(),
      generateKey: jest.fn(),
    };

    // @ts-expect-error — calling the protected method directly for the test.
    await guard.handleRequest(fakeRequestProps);

    expect(baseHandleRequest).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 7 }),
    );
    baseHandleRequest.mockRestore();
  });
});
