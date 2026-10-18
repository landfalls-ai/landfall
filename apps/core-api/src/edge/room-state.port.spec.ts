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
    capabilities: () => ({
      logConditionalAppend: true,
      presence: true,
      nativeTenantIsolation: true,
    }),
    append: jest.fn(async () => ({ seq: 0, version: 0 })),
    read: jest.fn(async () => []),
    head: jest.fn(async () => ({ seq: -1, version: -1, freshnessMs: 0 })),
    setPresence: jest.fn(async () => {}),
    listPresence: jest.fn(async () => []),
    ...overrides,
  };
}

function makeService(
  driver: ContextDriver,
  incidents: Partial<{ resolveTenantId: (slug: string) => Promise<string> }> = {},
  instructions: Partial<{ current: (tenantId: string) => Promise<unknown> }> = {},
  room: { gateEnabled?: boolean; agents?: Record<string, ActorRef> } = {},
): RoomStateService {
  const config = {
    redisUrl: 'redis://localhost:6379',
    vetting: { threshold: 0.6, minVoters: 2 },
  } as never;
  const incidentsSvc = {
    resolveTenantId: incidents.resolveTenantId ?? (async () => 'tenant-1'),
  } as never;
  const gate = {
    effectiveGate: jest.fn(async () => ({
      policy: 'observed-corroboration',
      gateEnabled: room.gateEnabled ?? false,
      gateEnabledAt: null,
    })),
  } as never;
  // An agent read resolves its instance to an actor through the edge service;
  // `room.agents` stands in for that lookup, keyed by instance id.
  const edge = {
    resolveAgentActor: async (_slug: string, _incidentId: string, _human: string, instance: string) => {
      const actor = room.agents?.[instance];
      if (!actor) throw new Error(`unknown agent instance ${instance}`);
      return actor;
    },
  } as never;
  // Main-Context Governance: the pull recorder and the joined-human roster are
  // constructor dependencies now; neither is exercised by what this file tests.
  const pulls = { record: jest.fn(async () => ({ recorded: false })) } as never;
  const joinedHumans = { foldRoster: () => ({ members: [], denominator: [], asOfMs: 0 }) } as never;
  // specs/20260921-101054-war-room-chat-context (FR-025): the instructions
  // document rides the frame; `instructions.current` is overridable per test.
  const instructionsSvc = { current: instructions.current ?? (async () => ({ version: 0, body: '', componentSections: {} })) } as never;
  return new RoomStateService(config, incidentsSvc, gate, driver, edge, pulls, joinedHumans, instructionsSvc);
}

describe('RoomStateService.listPresence — staleness classification (research.md R4)', () => {
  it('an entry within DEFAULT_STALE_MS is active; one past it is not', async () => {
    const now = Date.now();
    const records: PresenceRecord[] = [
      {
        humanActorId: 'fresh',
        agentInstanceId: '1',
        displayName: 'Fresh',
        kind: 'agent',
        lastActiveMs: now - 1_000,
      },
      {
        humanActorId: 'stale',
        agentInstanceId: '1',
        displayName: 'Stale',
        kind: 'agent',
        lastActiveMs: now - 60_000,
      },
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
    expect(driver.listPresence).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      incidentId: 'inc-1',
    } satisfies ContextScope);
  });
});

describe('RoomStateService.setPresence — delegates the record + a 24h TTL to the driver', () => {
  it("passes the built PresenceRecord and a generous TTL (unchanged from feature 116's own 24h hash expiry)", async () => {
    const driver = fakeDriver();
    const svc = makeService(driver);
    const actor: ActorRef = {
      humanActorId: 'h1',
      agentInstanceId: 'a1',
      displayName: 'jhonny',
      kind: 'agent',
    };

    await svc.setPresence('tenant-1', 'inc-1', actor, 12_345, 'investigating');

    expect(driver.setPresence).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', incidentId: 'inc-1' },
      expect.objectContaining({
        humanActorId: 'h1',
        agentInstanceId: 'a1',
        displayName: 'jhonny',
        doing: 'investigating',
        lastActiveMs: 12_345,
      }),
      24 * 60 * 60 * 1000,
    );
  });
});

describe('RoomStateService.readFrame — version/asOfSeq mapping (research.md R10)', () => {
  it("sets frame.version = asOfSeq + 1, NOT the driver's own head().version", async () => {
    const events: DriverEvent[] = [
      {
        seq: 0,
        type: 'incident.triggered',
        occurredAt: new Date().toISOString(),
        payload: { title: 'x' },
      },
      {
        seq: 1,
        type: 'edge.participant.joined',
        occurredAt: new Date().toISOString(),
        payload: {
          humanActorId: 'h1',
          agentInstanceId: 'a1',
          displayName: 'jhonny',
          kind: 'agent',
        },
      },
    ];
    const driver = fakeDriver({ read: jest.fn(async () => events) });
    const svc = makeService(driver);

    const frame = await svc.readFrame('acme', 'inc-1');
    expect(frame.asOfSeq).toBe(1);
    expect(frame.version).toBe(2); // asOfSeq + 1, not head().version passed straight through
  });
});

describe('RoomStateService.readFrame — the instructions document (20260921-101054, FR-025)', () => {
  const baseEvents = (extra: DriverEvent[] = []): DriverEvent[] => [
    { seq: 0, type: 'incident.triggered', occurredAt: new Date().toISOString(), payload: { title: 'x' } },
    ...extra,
  ];
  const doc = {
    version: 3,
    body: 'Check the CDN first.',
    componentSections: { 'el-api': 'Team Blue owns the API.', 'el-db': 'Never restart the DB.' },
  };

  it('is absent while no version was ever saved', async () => {
    const driver = fakeDriver({ read: jest.fn(async () => baseEvents()) });
    const svc = makeService(driver);
    const frame = await svc.readFrame('acme', 'inc-1');
    expect(frame.instructions).toBeUndefined();
  });

  it('carries the body and only the sections of PINNED components', async () => {
    const pinned: DriverEvent = {
      seq: 1,
      type: 'context.attached',
      actorType: 'human',
      actorId: 'h1',
      occurredAt: new Date().toISOString(),
      payload: { kind: 'component', ref: { elementId: 'el-db' }, label: 'DB' },
    } as DriverEvent;
    const driver = fakeDriver({ read: jest.fn(async () => baseEvents([pinned])) });
    const current = jest.fn(async () => doc);
    const svc = makeService(driver, {}, { current });
    const frame = await svc.readFrame('acme', 'inc-1');
    expect(current).toHaveBeenCalledWith('tenant-1');
    expect(frame.instructions).toEqual({
      version: 3,
      body: 'Check the CDN first.',
      componentSections: { 'el-db': 'Never restart the DB.' },
    });
  });

  it('drops a section again once its component is detached', async () => {
    const attached: DriverEvent = {
      seq: 1,
      type: 'context.attached',
      actorType: 'human',
      actorId: 'h1',
      occurredAt: new Date().toISOString(),
      payload: { kind: 'component', ref: { elementId: 'el-db' }, label: 'DB' },
    } as DriverEvent;
    const detached: DriverEvent = {
      seq: 2,
      type: 'context.detached',
      actorType: 'human',
      actorId: 'h1',
      occurredAt: new Date().toISOString(),
      payload: { attachedSeq: 1 },
    } as DriverEvent;
    const driver = fakeDriver({ read: jest.fn(async () => baseEvents([attached, detached])) });
    const svc = makeService(driver, {}, { current: async () => doc });
    const frame = await svc.readFrame('acme', 'inc-1');
    expect(frame.instructions).toEqual({ version: 3, body: 'Check the CDN first.', componentSections: {} });
  });

  it('a failing instructions read costs the block, never the frame', async () => {
    const driver = fakeDriver({ read: jest.fn(async () => baseEvents()) });
    const svc = makeService(driver, {}, { current: async () => { throw new Error('db down'); } });
    const frame = await svc.readFrame('acme', 'inc-1');
    expect(frame.asOfSeq).toBe(0);
    expect(frame.instructions).toBeUndefined();
  });
});

// 2026-09-13: search reaches inside a shared text file.
import { searchSnippet } from './room-state.port';
import type { FrameEvent } from '@landfall/context-frame';

describe('searchSnippet — what a query matches and what the hit shows', () => {
  const note: FrameEvent = {
    seq: 3,
    type: 'edge.finding',
    actorType: 'human',
    actorId: 'h1',
    occurredAt: 'x',
    payload: { text: 'the origin fell over', displayName: 'alice' },
  } as FrameEvent;
  const file: FrameEvent = {
    seq: 9,
    type: 'artifact.shared',
    actorType: 'human',
    actorId: 'h2',
    occurredAt: 'x',
    payload: {
      filename: 'bob-summary.md',
      displayName: 'bob',
      textExcerpt: `${'x '.repeat(200)}the sessions cache keyed by TENANT stampeded at 09:12 ${'y '.repeat(200)}`,
    },
  } as FrameEvent;
  const image: FrameEvent = {
    ...file,
    seq: 10,
    payload: { filename: 'graph.png', displayName: 'bob' },
  } as FrameEvent;

  it('a prose field still matches and is the snippet', () => {
    expect(searchSnippet(note, 'fell over')).toBe('the origin fell over');
    expect(searchSnippet(note, 'nope')).toBeNull();
  });
  it("a word that exists only inside a shared file matches, and the snippet is a window around it with the file's name in front", () => {
    const hit = searchSnippet(file, 'tenant stampeded');
    expect(hit).not.toBeNull();
    expect(hit!.startsWith('bob-summary.md: …')).toBe(true);
    expect(hit).toContain('TENANT stampeded');
    expect(hit!.length).toBeLessThan(200);
  });
  it("a pinned attachment matches by the name a person gave it, and the hit shows that name", () => {
    const pinned = {
      seq: 4,
      type: 'context.attached',
      actorType: 'human',
      actorId: 'h1',
      occurredAt: 'x',
      payload: { kind: 'link', ref: 'https://wiki.example.com/rb/checkout', label: 'Checkout failover runbook', displayName: 'alice' },
    } as FrameEvent;
    expect(searchSnippet(pinned, 'failover runbook')).toBe('Checkout failover runbook');
    expect(searchSnippet(pinned, 'nope')).toBeNull();
  });
  it('a filename matches on its own; a binary file has no words to match', () => {
    expect(searchSnippet(image, 'graph.png')).toBe('graph.png');
    expect(searchSnippet(image, 'stampeded')).toBeNull();
    expect(searchSnippet(file, 'summary.md')!.startsWith('bob-summary.md: ')).toBe(true);
  });
});

describe('RoomStateService.readDelta — a ❌ and a resolve note reach get_updates (2026-09-29)', () => {
  const finding: DriverEvent = {
    seq: 2,
    type: 'edge.finding',
    actorType: 'human',
    actorId: 'u-dana',
    payload: { humanActorId: 'u-dana', agentInstanceId: 'ag-dana', displayName: 'Dana', text: 'origin pool unhealthy on 3 hosts' },
  };
  const ruledOut = (seq: number, targetSeq: number): DriverEvent => ({
    seq,
    type: 'chat.reaction',
    actorType: 'human',
    actorId: 'u-maya',
    payload: { targetSeq, kind: 'ruled_out', displayName: 'Maya' },
  });

  it('names a ruled-out finding that is older than the cursor, and carries the resolve note', async () => {
    const events: DriverEvent[] = [
      finding,
      ruledOut(10, 2),
      {
        seq: 11,
        type: 'status.changed',
        actorType: 'human',
        actorId: 'u-dana',
        payload: { status: 'resolved', note: 'rolled back the origin deploy', displayName: 'Dana' },
      },
    ];
    const svc = makeService(fakeDriver({ read: jest.fn(async () => events) }));
    const delta = await svc.readDelta('acme', 'inc-1', 'u-ravi', undefined, 9);
    expect(delta.items.map((i) => [i.seq, i.by, i.summary])).toEqual([
      [10, 'Maya', 'Maya ruled out: origin pool unhealthy on 3 hosts'],
      [11, 'Dana', 'resolved: rolled back the origin deploy'],
    ]);
  });

  it('never names a withdrawn claim, even though the gate-off timeline still carries its row', async () => {
    const events: DriverEvent[] = [
      {
        seq: 3,
        type: 'claim.staged',
        payload: { humanActorId: 'u-dana', agentInstanceId: 'ag-dana', displayName: 'Dana', kind: 'agent', claimClass: 'causal', statement: 'withdrawn words', provenance: [], contradicts: [] },
      },
      { seq: 4, type: 'claim.withdrawn', payload: { claimSeq: 3, humanActorId: 'u-dana', agentInstanceId: 'ag-dana', kind: 'agent' } },
      ruledOut(10, 3),
    ];
    const svc = makeService(fakeDriver({ read: jest.fn(async () => events) }));
    const delta = await svc.readDelta('acme', 'inc-1', 'u-ravi', undefined, 9);
    expect(delta.items).toEqual([]);
    expect(delta.routineCount).toBe(1);
  });
});

describe('RoomStateService — get_brief and get_updates agree on a ❌, through the real visibility filter (2026-09-29)', () => {
  const raviAgent: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: 'ag-ravi', displayName: 'Ravi', edgeAgentLabel: 'Codex', kind: 'agent' };
  const danaAgent: ActorRef = { humanActorId: 'u-dana', agentInstanceId: 'ag-dana', displayName: 'Dana', edgeAgentLabel: 'Claude Code', kind: 'agent' };
  const agents = { 'ag-ravi': raviAgent, 'ag-dana': danaAgent };
  const ruledOut = (seq: number, targetSeq: number): DriverEvent => ({
    seq,
    type: 'chat.reaction',
    actorType: 'human',
    actorId: 'u-lee',
    payload: { targetSeq, kind: 'ruled_out', displayName: 'Lee' },
  });
  const stagedCiting = (seq: number, sourceType: string, sourceSeq: number, author: Record<string, unknown>): DriverEvent => ({
    seq,
    type: 'claim.staged',
    payload: { ...author, claimClass: 'causal', statement: 'the claim that was taken back', provenance: [{ sourceType, sourceSeq, quote: 'x' }], contradicts: [] },
  });
  const withdrawn = (seq: number, claimSeq: number, author: Record<string, unknown>): DriverEvent => ({
    seq,
    type: 'claim.withdrawn',
    payload: { claimSeq, ...author },
  });
  const maya = { humanActorId: 'u-maya', agentInstanceId: '', displayName: 'Maya', kind: 'member' };
  const dana = { humanActorId: 'u-dana', agentInstanceId: 'ag-dana', displayName: 'Dana', kind: 'agent' };

  async function bothSurfaces(events: DriverEvent[], agentInstanceId: string, humanActorId: string) {
    const svc = makeService(fakeDriver({ read: jest.fn(async () => events) }), {}, {}, { gateEnabled: true, agents });
    const frame = await svc.readFrame('acme', 'inc-1', humanActorId, agentInstanceId);
    const delta = await svc.readDelta('acme', 'inc-1', humanActorId, agentInstanceId, 2);
    return {
      disproved: frame.brief.disproved.map((i) => [i.seq, i.statement, i.by]),
      named: delta.items.filter((i) => i.type === 'chat.reaction').map((i) => i.summary),
      frameText: JSON.stringify(frame.brief),
    };
  }

  it('a Beacon hypothesis cited by a withdrawn claim: both surfaces say Lee ruled it out', async () => {
    const events: DriverEvent[] = [
      { seq: 0, type: 'agent.hypothesis.raised', actorType: 'system', actorId: 'diagnosis-agent', payload: { statement: 'DB connection pool exhausted' } },
      stagedCiting(1, 'hypothesis', 0, maya),
      withdrawn(2, 1, maya),
      ruledOut(3, 0),
    ];
    const seen = await bothSurfaces(events, 'ag-ravi', 'u-ravi');
    expect(seen.disproved).toEqual([[0, 'DB connection pool exhausted', 'Lee']]);
    expect(seen.named).toEqual(['Lee ruled out: DB connection pool exhausted']);
    expect(seen.frameText).not.toContain('taken back');
  });

  it('a gated finding whose claim was withdrawn: neither surface names it to another agent, both do to its author', async () => {
    const events: DriverEvent[] = [
      {
        seq: 0,
        type: 'edge.finding',
        actorType: 'human',
        actorId: 'u-dana',
        payload: { humanActorId: 'u-dana', agentInstanceId: 'ag-dana', displayName: 'Dana', text: 'probe result on host 7', gated: true },
      },
      stagedCiting(1, 'finding', 0, dana),
      withdrawn(2, 1, dana),
      ruledOut(3, 0),
    ];
    const other = await bothSurfaces(events, 'ag-ravi', 'u-ravi');
    expect(other.disproved).toEqual([]);
    expect(other.named).toEqual([]);
    expect(other.frameText).not.toContain('probe result');

    const author = await bothSurfaces(events, 'ag-dana', 'u-dana');
    expect(author.disproved).toEqual([[0, 'probe result on host 7', 'Lee']]);
    expect(author.named).toEqual(['Lee ruled out: probe result on host 7']);
  });
});
