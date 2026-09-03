// room-state.port.spec.ts — feature 116/117. Presence Redis mechanics moved
// to postgres-context-driver.ts (feature 117) — see that file's own
// .spec.ts for fail-as-miss/corrupt-entry/write-shape coverage. This file now
// tests what RoomStateService ITSELF still owns: staleness classification
// (active/away from a driver-returned PresenceRecord.lastActiveMs — research.md
// R4/architecture doc §5, "ranking stays in core-api, never in a driver"),
// correct delegation to the injected ContextDriver, and the ContextFrame
// version/asOfSeq mapping (research.md R10 — NOT the same as the driver's
// own head().version).
import { RoomStateService } from './room-state.port';
import type { ActorRef } from '@landfall/edge-consolidation';
import type { ContextDriver, ContextScope, DriverEvent, PresenceRecord } from '@landfall/cxi';

function fakeDriver(overrides: Partial<ContextDriver> = {}): ContextDriver {
  return {
    name: 'fake',
    capabilities: () => ({ logConditionalAppend: true, presence: true, nativeTenantIsolation: true }),
    append: jest.fn(async () => ({ seq: 0, version: 0 })),
    read: jest.fn(async () => []),
    head: jest.fn(async () => ({ seq: -1, version: -1, freshnessMs: 0 })),
    setPresence: jest.fn(async () => {}),
    listPresence: jest.fn(async () => []),
    ...overrides,
  };
}

function makeService(driver: ContextDriver, incidents: Partial<{ resolveTenantId: (slug: string) => Promise<string> }> = {}): RoomStateService {
  const config = { redisUrl: 'redis://localhost:6379', vetting: { threshold: 0.6, minVoters: 2 } } as never;
  const incidentsSvc = { resolveTenantId: incidents.resolveTenantId ?? (async () => 'tenant-1') } as never;
  const gate = { effectiveGate: jest.fn(async () => ({ policy: 'observed-corroboration', gateEnabled: false, gateEnabledAt: null })) } as never;
  const edge = {} as never;
  // Main-Context Governance: the pull recorder and the joined-human roster are
  // constructor dependencies now; neither is exercised by what this file tests.
  const pulls = { record: jest.fn(async () => ({ recorded: false })) } as never;
  const joinedHumans = { foldRoster: () => ({ members: [], denominator: [], asOfMs: 0 }) } as never;
  return new RoomStateService(config, incidentsSvc, gate, driver, edge, pulls, joinedHumans);
}

describe('RoomStateService.listPresence — staleness classification (research.md R4)', () => {
  it('an entry within DEFAULT_STALE_MS is active; one past it is not', async () => {
    const now = Date.now();
    const records: PresenceRecord[] = [
      { humanActorId: 'fresh', agentInstanceId: '1', displayName: 'Fresh', kind: 'agent', lastActiveMs: now - 1_000 },
      { humanActorId: 'stale', agentInstanceId: '1', displayName: 'Stale', kind: 'agent', lastActiveMs: now - 60_000 },
    ];
    const driver = fakeDriver({ listPresence: jest.fn(async () => records) });
    const svc = makeService(driver);

    const result = await svc.listPresence('tenant-1', 'inc-1', now);
    expect(result.find((p) => p.humanActorId === 'fresh')?.active).toBe(true);
    expect(result.find((p) => p.humanActorId === 'stale')?.active).toBe(false);
  });

  it('delegates to the driver with the correct ContextScope', async () => {
    const driver = fakeDriver();
    const svc = makeService(driver);
    await svc.listPresence('tenant-1', 'inc-1', Date.now());
    expect(driver.listPresence).toHaveBeenCalledWith({ tenantId: 'tenant-1', incidentId: 'inc-1' } satisfies ContextScope);
  });
});

describe('RoomStateService.setPresence — delegates the record + a 24h TTL to the driver', () => {
  it('passes the built PresenceRecord and a generous TTL (unchanged from feature 116\'s own 24h hash expiry)', async () => {
    const driver = fakeDriver();
    const svc = makeService(driver);
    const actor: ActorRef = { humanActorId: 'h1', agentInstanceId: 'a1', displayName: 'jhonny', kind: 'agent' };

    await svc.setPresence('tenant-1', 'inc-1', actor, 12_345, 'investigating');

    expect(driver.setPresence).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', incidentId: 'inc-1' },
      expect.objectContaining({ humanActorId: 'h1', agentInstanceId: 'a1', displayName: 'jhonny', doing: 'investigating', lastActiveMs: 12_345 }),
      24 * 60 * 60 * 1000,
    );
  });
});

describe('RoomStateService.readFrame — version/asOfSeq mapping (research.md R10)', () => {
  it('sets frame.version = asOfSeq + 1, NOT the driver\'s own head().version', async () => {
    const events: DriverEvent[] = [
      { seq: 0, type: 'incident.triggered', occurredAt: new Date().toISOString(), payload: { title: 'x' } },
      { seq: 1, type: 'edge.participant.joined', occurredAt: new Date().toISOString(), payload: { humanActorId: 'h1', agentInstanceId: 'a1', displayName: 'jhonny', kind: 'agent' } },
    ];
    const driver = fakeDriver({ read: jest.fn(async () => events) });
    const svc = makeService(driver);

    const frame = await svc.readFrame('acme', 'inc-1');
    expect(frame.asOfSeq).toBe(1);
    expect(frame.version).toBe(2); // asOfSeq + 1, not head().version passed straight through
  });
});
