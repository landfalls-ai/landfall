// context-pull.service.spec.ts — FR-014's "changed since your last pull" rule,
// against an in-memory driver (the real idempotency semantics: a replayed key
// returns the original seq and writes nothing).
//
// The volume rule is the whole point: agents poll the delta every turn, and a
// row per poll would turn the roster into a metronome. So the tests are
// counted in ROWS, not in calls — a second read that appends nothing is the
// assertion, not a side effect.
import { GOVERNANCE_EVENT_TYPES } from '@landfall/contracts';
import { InMemoryContextDriver } from '@landfall/cxi';
import type { ActorRef } from '@landfall/edge-consolidation';
import { admittedEvent, positionEvent, stagedEvent } from '@landfall/vetting';

import { ContextPullService, PULL_RECORD_SPAN, channelFromHeaders, type PullTimelineRow, type RecordPullResult } from './context-pull.service';

const spanNames: string[] = [];
jest.mock('@landfall/observability', () => {
  const actual = jest.requireActual<typeof import('@landfall/observability')>('@landfall/observability');
  return {
    ...actual,
    withSpan: async (name: string, fn: () => Promise<unknown> | unknown) => {
      spanNames.push(name);
      return fn();
    },
    setActiveSpanAttribute: () => undefined,
  };
});

const scope = { tenantId: 't-1', incidentId: 'inc-1' };
const T = (m: number): string => new Date(Date.UTC(2026, 8, 3, 10, m, 0)).toISOString();

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana', kind: 'member' };
const danaAgent: ActorRef = {
  humanActorId: 'u-dana',
  agentInstanceId: 'inst-dana-1',
  displayName: 'Dana',
  edgeAgentLabel: 'Claude Code',
  kind: 'agent',
};
const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi', kind: 'member' };

interface Harness {
  driver: InMemoryContextDriver;
  svc: ContextPullService;
  append(type: string, payload: Record<string, unknown>, actorId?: string): Promise<number>;
  timeline(): Promise<PullTimelineRow[]>;
  pulls(): Promise<Array<{ seq: number; payload: Record<string, unknown> }>>;
  read(route: 'frame' | 'delta' | 'events', actor?: ActorRef, channel?: 'agent-session' | 'edge-companion'): Promise<RecordPullResult>;
}

async function harness(gateEnabled = true): Promise<Harness> {
  const driver = new InMemoryContextDriver('test');
  const svc = new ContextPullService(driver);
  const append = async (type: string, payload: Record<string, unknown>, actorId = 'u-dana'): Promise<number> => {
    const r = await driver.append(scope, { type, payload, actorId, actorType: 'human', occurredAt: T(1) }, `k-${type}-${Math.random()}`);
    return r.seq;
  };
  const timeline = async (): Promise<PullTimelineRow[]> => driver.read(scope);
  const pulls = async () =>
    (await timeline())
      .filter((e) => e.type === GOVERNANCE_EVENT_TYPES.pulled)
      .map((e) => ({ seq: e.seq as number, payload: e.payload ?? {} }));
  const read = async (route: 'frame' | 'delta' | 'events', actor: ActorRef = danaAgent, channel: 'agent-session' | 'edge-companion' = 'agent-session') => {
    const tl = await timeline();
    const headSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? -1)) : -1;
    return svc.record({ ...scope, actor, route, headSeq, channel, timeline: tl, gateEnabled, nowIso: T(30) });
  };
  // Every room has at least its declaration on the timeline.
  await append('incident.opened', { title: 'CloudFront 5xx' });
  return { driver, svc, append, timeline, pulls, read };
}

beforeEach(() => {
  spanNames.length = 0;
});

describe('ContextPullService.record — one row per main-context change (FR-014)', () => {
  it('the first read appends one governance.pulled with the human as row actor and the agent in the payload', async () => {
    const h = await harness();
    const r = await h.read('frame', danaAgent, 'edge-companion');
    expect(r).toEqual({ recorded: true, seq: 1 });

    const rows = await h.pulls();
    expect(rows).toHaveLength(1);
    const row = (await h.timeline()).find((e) => e.seq === 1)!;
    expect(row.type).toBe('governance.pulled');
    expect((row as { actorId?: string }).actorId).toBe('u-dana');
    expect(row.payload).toEqual({
      humanActorId: 'u-dana',
      agentInstanceId: 'inst-dana-1',
      displayName: 'Dana',
      edgeAgentLabel: 'Claude Code',
      kind: 'agent',
      channel: 'edge-companion',
      route: 'frame',
      throughSeq: 0,
      at: T(30),
    });
  });

  it('a second read with no transition in between appends nothing', async () => {
    const h = await harness();
    await h.read('frame');
    // Chatter that is NOT a main-context change — a chat message, a query.
    await h.append('chat.message', { text: 'looking at the origin now' }, 'u-ravi');
    const second = await h.read('delta');
    expect(second).toEqual({ recorded: false, deduped: true, reason: 'deduped' });
    expect(await h.pulls()).toHaveLength(1);
  });

  it('a read after a transition appends exactly once, with throughSeq at the head it served', async () => {
    const h = await harness();
    await h.read('frame');
    const claimSeq = await h.append(...asPair(stagedEvent({ claimClass: 'observation', statement: 'origin pool unhealthy', actor: dana }, T(5))));
    await h.append(...asPair(positionEvent({ claimSeq, position: 'corroborate', actor: ravi }, T(6))), 'u-ravi');
    const admittedSeq = await h.append(...asPair(admittedEvent({ claimSeq, trigger: 'bar-met', actor: ravi }, T(7))), 'u-ravi');

    const r = await h.read('delta');
    expect(r.recorded).toBe(true);
    const rows = await h.pulls();
    expect(rows).toHaveLength(2);
    expect(rows[1]!.payload['throughSeq']).toBe(admittedSeq);
    expect(rows[1]!.payload['route']).toBe('delta');

    // …and the read after THAT is deduped again.
    expect((await h.read('delta')).deduped).toBe(true);
    expect(await h.pulls()).toHaveLength(2);
  });

  it('two concurrent reads after one transition append ONE row — same idempotency key, same seq', async () => {
    const h = await harness();
    await h.read('frame');
    const claimSeq = await h.append(...asPair(stagedEvent({ claimClass: 'observation', statement: 'origin pool unhealthy', actor: dana }, T(5))));
    await h.append(...asPair(admittedEvent({ claimSeq, trigger: 'bar-met', actor: ravi }, T(7))), 'u-ravi');

    // Both reads fold the SAME timeline (neither has seen the other's row),
    // exactly as two racing HTTP requests would.
    const tl = await h.timeline();
    const headSeq = Math.max(...tl.map((e) => e.seq ?? -1));
    const [a, b] = await Promise.all([
      h.svc.record({ ...scope, actor: danaAgent, route: 'delta', headSeq, channel: 'agent-session', timeline: tl, gateEnabled: true }),
      h.svc.record({ ...scope, actor: danaAgent, route: 'events', headSeq, channel: 'edge-companion', timeline: tl, gateEnabled: true }),
    ]);
    expect(a.recorded).toBe(true);
    expect(b.recorded).toBe(true);
    expect(a.seq).toBe(b.seq);
    expect(await h.pulls()).toHaveLength(2);
  });

  it('pulls are per (human, agent) pair — a second agent gets its own first row', async () => {
    const h = await harness();
    await h.read('frame');
    const raviAgent: ActorRef = { ...ravi, agentInstanceId: 'inst-ravi-1', kind: 'agent' };
    const r = await h.read('frame', raviAgent);
    expect(r.recorded).toBe(true);
    expect(await h.pulls()).toHaveLength(2);
  });

  it('with the gate OFF, a staged claim is itself a main-context change', async () => {
    const h = await harness(false);
    await h.read('frame');
    await h.append(...asPair(stagedEvent({ claimClass: 'observation', statement: 'origin pool unhealthy', actor: dana }, T(5))));
    expect((await h.read('delta')).recorded).toBe(true);
    expect(await h.pulls()).toHaveLength(2);
  });
});

describe('ContextPullService.record — refusals and failure containment', () => {
  it('refuses a non-agent actor: a human read is never a pull (FR-014)', async () => {
    const h = await harness();
    expect(await h.read('frame', dana)).toEqual({ recorded: false, reason: 'not-an-agent' });
    expect(await h.read('events', { ...dana, kind: 'guest' })).toEqual({ recorded: false, reason: 'not-an-agent' });
    // An `agent` kind with no instance id is equally not a verified grant.
    expect(await h.read('frame', { ...dana, kind: 'agent' })).toEqual({ recorded: false, reason: 'not-an-agent' });
    expect(await h.pulls()).toHaveLength(0);
  });

  it('records nothing for an empty timeline (no head to have received)', async () => {
    const driver = new InMemoryContextDriver('test');
    const svc = new ContextPullService(driver);
    const r = await svc.record({ ...scope, actor: danaAgent, route: 'frame', headSeq: -1, channel: 'agent-session', timeline: [], gateEnabled: true });
    expect(r).toEqual({ recorded: false, reason: 'no-head' });
  });

  it('a driver failure never escapes — the read must not fail because its bookkeeping did', async () => {
    const driver = new InMemoryContextDriver('test');
    driver.append = jest.fn(async () => {
      throw new Error('boom');
    });
    const svc = new ContextPullService(driver);
    const tl: PullTimelineRow[] = [{ seq: 0, type: 'incident.opened', payload: {} }];
    await expect(
      svc.record({ ...scope, actor: danaAgent, route: 'frame', headSeq: 0, channel: 'agent-session', timeline: tl, gateEnabled: true }),
    ).resolves.toEqual({ recorded: false, reason: 'append-failed' });
  });

  it('runs under the governance.pull.record span (T014b)', async () => {
    const h = await harness();
    await h.read('frame');
    expect(spanNames).toContain(PULL_RECORD_SPAN);
  });
});

describe('channelFromHeaders — labeling only', () => {
  it('reads the companion header, case-insensitively, else agent-session', () => {
    expect(channelFromHeaders({ 'x-landfall-client': 'edge-companion' })).toBe('edge-companion');
    expect(channelFromHeaders({ 'x-landfall-client': 'Edge-Companion' })).toBe('edge-companion');
    expect(channelFromHeaders({ 'x-landfall-client': ['edge-companion'] })).toBe('edge-companion');
    expect(channelFromHeaders({ 'x-landfall-client': 'something-else' })).toBe('agent-session');
    expect(channelFromHeaders({})).toBe('agent-session');
    expect(channelFromHeaders(undefined)).toBe('agent-session');
  });
});

/** `stagedEvent`-style builders return `{type, payload}`; the harness appends a
 * (type, payload) pair. */
function asPair(built: { type: string; payload: Record<string, unknown> }): [string, Record<string, unknown>] {
  return [built.type, built.payload];
}
