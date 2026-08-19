// app-throttler.guard.spec.ts — PR #1963 review round 3, blocking finding 2a.
//
// Default ThrottlerGuard.getTracker(req) is `req.ip`. For a WS execution
// context, `req` (from ThrottlerGuard.getRequestResponse -> switchToHttp()
// .getRequest() -> ExecutionContextHost's args[0]) is the raw Socket.IO
// client, which has no `.ip` — the base tracker resolves to `undefined` for
// EVERY WS caller, merging every tenant's realtime traffic onto one shared
// bucket. Backed by shared Redis (this feature's own change), that collision
// went from "scoped to one replica's memory" to "one budget for the whole
// fleet, across every tenant" — a cluster-wide cross-tenant isolation bug.
import { AppThrottlerGuard } from './app-throttler.guard';

describe('AppThrottlerGuard', () => {
  let guard: AppThrottlerGuard;

  beforeEach(() => {
    // Constructed directly (not through DI) since getTracker's own logic
    // needs no injected dependency — matches this repo's convention of
    // testing a guard's pure decision logic in isolation where possible
    // (see McpThrottlerGuard's own getTracker, tested the same way
    // elsewhere in this codebase's history).
    guard = new AppThrottlerGuard(
      { throttlers: [{ ttl: 60_000, limit: 300 }] },
      { increment: jest.fn() },
      { getAllAndOverride: jest.fn() } as never,
    );
  });

  function getTracker(req: Record<string, unknown>): Promise<string> {
    // @ts-expect-error — calling the protected method directly for the test.
    return guard.getTracker(req);
  }

  it('keys an authenticated WS client on tenant + subject — not a single shared bucket', async () => {
    const wsClient = {
      id: 'socket-abc',
      handshake: { address: '10.0.0.1' },
      data: { sub: 'user-1', slug: 'acme' },
    };

    const tracker = await getTracker(wsClient);

    expect(tracker).toBe('ws:acme:user-1');
  });

  it('gives two different tenants two different buckets — the exact collision this fix closes', async () => {
    const clientA = { id: 'sock-a', handshake: {}, data: { sub: 'user-1', slug: 'org-a' } };
    const clientB = { id: 'sock-b', handshake: {}, data: { sub: 'user-2', slug: 'org-b' } };

    const trackerA = await getTracker(clientA);
    const trackerB = await getTracker(clientB);

    expect(trackerA).not.toBe(trackerB);
  });

  it('gives two different sockets of the SAME tenant/user two different buckets from the base req.ip fallback only when unauthenticated — but the same bucket when authenticated (identity, not connection, is the isolation unit)', async () => {
    const clientA = { id: 'sock-a', handshake: {}, data: { sub: 'user-1', slug: 'org-a' } };
    const clientB = { id: 'sock-b', handshake: {}, data: { sub: 'user-1', slug: 'org-a' } };

    const trackerA = await getTracker(clientA);
    const trackerB = await getTracker(clientB);

    expect(trackerA).toBe(trackerB);
  });

  it('falls back to a per-CONNECTION bucket for a WS client that somehow lacks authenticated state, rather than a single global bucket', async () => {
    const unauthedClient = { id: 'sock-c', handshake: { address: '10.0.0.2' } };

    const tracker = await getTracker(unauthedClient);

    expect(tracker).toBe('ws:conn:sock-c');
  });

  it('two unauthenticated WS clients still get two different per-connection buckets', async () => {
    const clientA = { id: 'sock-d', handshake: {} };
    const clientB = { id: 'sock-e', handshake: {} };

    const trackerA = await getTracker(clientA);
    const trackerB = await getTracker(clientB);

    expect(trackerA).not.toBe(trackerB);
  });

  it('behaves exactly like the base class for a real HTTP request — unaffected, still keyed on req.ip', async () => {
    const httpReq = { ip: '203.0.113.9', headers: {} };

    const tracker = await getTracker(httpReq);

    expect(tracker).toBe('203.0.113.9');
  });

  it("falls back to 'unknown' rather than undefined for an HTTP request with no ip (defensive, matches this codebase's other guards' fallback convention)", async () => {
    const httpReq = { headers: {} };

    const tracker = await getTracker(httpReq);

    expect(tracker).toBe('unknown');
  });
});
