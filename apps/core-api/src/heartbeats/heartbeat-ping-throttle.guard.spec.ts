// heartbeat-ping-throttle.guard.spec.ts — specs/066-tenant-heartbeats (epic #199, story #224),
// research.md S5. The tracker key must be derivable from the raw request alone, with NO
// dependency on `request.triggerOrg` (set only by HeartbeatPingGuard, which may run AFTER this
// guard) — this is the exact design-fork the senior design review flagged and this feature
// resolves by construction.
import { HeartbeatPingThrottleGuard } from './heartbeat-ping-throttle.guard';

function makeGuard(): HeartbeatPingThrottleGuard {
  const storage = {} as never;
  const reflector = {} as never;
  return new HeartbeatPingThrottleGuard(storage, reflector);
}

describe('HeartbeatPingThrottleGuard.getTracker', () => {
  it('derives the tracker key from request.params.slug alone', async () => {
    const guard = makeGuard() as unknown as { getTracker(req: Record<string, unknown>): Promise<string> };
    const key = await guard.getTracker({ params: { slug: 'acme', name: 'nightly-backup' } });
    expect(key).toBe('heartbeat-ping:acme');
  });

  it('does NOT depend on request.triggerOrg being set — same key with or without it', async () => {
    const guard = makeGuard() as unknown as { getTracker(req: Record<string, unknown>): Promise<string> };
    const withoutTriggerOrg = await guard.getTracker({ params: { slug: 'acme' } });
    const withTriggerOrg = await guard.getTracker({ params: { slug: 'acme' }, triggerOrg: { id: 't1', slug: 'acme' } });
    expect(withoutTriggerOrg).toBe(withTriggerOrg);
  });

  it('falls back to an "unknown" bucket when params.slug is absent, rather than throwing', async () => {
    const guard = makeGuard() as unknown as { getTracker(req: Record<string, unknown>): Promise<string> };
    const key = await guard.getTracker({});
    expect(key).toBe('heartbeat-ping:unknown');
  });

  it('two different tenants get two different buckets', async () => {
    const guard = makeGuard() as unknown as { getTracker(req: Record<string, unknown>): Promise<string> };
    const a = await guard.getTracker({ params: { slug: 'tenant-a' } });
    const b = await guard.getTracker({ params: { slug: 'tenant-b' } });
    expect(a).not.toBe(b);
  });
});
