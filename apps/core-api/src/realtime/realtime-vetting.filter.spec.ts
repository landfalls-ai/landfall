// realtime-vetting.filter.spec.ts — feature 20260904-095747 (D1, senior review
// finding 2): an edge agent's gated finding is no longer pushed to every edge
// socket on its own append; it is evaluated through `agentVisible` like a
// claim, and a plain note is still pushed without loading the timeline.
import { RealtimeVettingFilter } from './realtime-vetting.filter';

describe('RealtimeVettingFilter — gated edge rows', () => {
  function make(timeline: Array<{ seq: number; type: string; payload: Record<string, unknown> }>) {
    const incidents = {
      getTimelineByTenant: jest.fn(async () => timeline),
      resolveSlugByTenantId: jest.fn(async () => 'acme'),
    };
    const gate = { effectiveGate: jest.fn(async () => ({ gateEnabled: true })) };
    const publisher = { bindEdgeVisibility: jest.fn() };
    const filter = new RealtimeVettingFilter(incidents as never, gate as never, publisher as never);
    return { filter, incidents };
  }

  it('does not push a gated edge.finding on its own append (no admitted claim cites it)', async () => {
    const row = { seq: 7, type: 'edge.finding', payload: { humanActorId: 'u-dana', agentInstanceId: 'a1', text: 'RDS CPU 91%', gated: true } };
    const { filter, incidents } = make([row]);
    await expect(filter.isVisibleToEdge('t1', 'i1', row as never)).resolves.toBe(false);
    expect(incidents.getTimelineByTenant).toHaveBeenCalled();
  });

  it('does not push a gated codeFinding widget row on its own append (it follows its finding)', async () => {
    const finding = { seq: 7, type: 'edge.finding', payload: { humanActorId: 'u-dana', agentInstanceId: 'a1', text: 'secret in config', gated: true } };
    const widget = { seq: 8, type: 'agent.widget.executed', payload: { widgetId: 'w-codefinding-7', type: 'codeFinding', gated: true, gatedSourceSeq: 7, data: { snippet: { lines: ['x'] }, findingSeq: 7 } } };
    const { filter } = make([finding, widget]);
    await expect(filter.isVisibleToEdge('t1', 'i1', widget as never)).resolves.toBe(false);
  });

  it('still pushes an ungated widget row (the diagnosis agent’s own)', async () => {
    const widget = { seq: 9, type: 'agent.widget.executed', payload: { widgetId: 'w-status', type: 'status', data: {} } };
    const { filter } = make([widget]);
    await expect(filter.isVisibleToEdge('t1', 'i1', widget as never)).resolves.toBe(true);
  });

  it('still pushes an ungated edge.finding (a note)', async () => {
    const row = { seq: 8, type: 'edge.finding', payload: { humanActorId: 'u-dana', agentInstanceId: 'a1', text: 'note', contributionKind: 'note' } };
    const { filter } = make([row]);
    await expect(filter.isVisibleToEdge('t1', 'i1', row as never)).resolves.toBe(true);
  });

  it('pushes the gated row once a claim citing it is admitted', async () => {
    const row = { seq: 7, type: 'edge.finding', payload: { humanActorId: 'u-dana', agentInstanceId: 'a1', text: 'RDS CPU 91%', gated: true } };
    const staged = { seq: 8, type: 'claim.staged', payload: { claimClass: 'observation', statement: 'RDS CPU 91%', provenance: [{ sourceType: 'finding', sourceSeq: 7, quote: 'RDS CPU 91%' }], humanActorId: 'u-dana', agentInstanceId: 'a1', displayName: 'Claude Code', kind: 'agent', at: '2026-09-04T10:00:00.000Z' } };
    const admitted = { seq: 9, type: 'claim.admitted', payload: { claimSeq: 8, trigger: 'human-override', humanActorId: 'u-lee', agentInstanceId: '', displayName: 'Lee', kind: 'member', at: '2026-09-04T10:01:00.000Z' } };
    const { filter } = make([row, staged, admitted]);
    await expect(filter.isVisibleToEdge('t1', 'i1', row as never)).resolves.toBe(true);
  });
});

// 2026-09-29: the resync replay is judged over the WHOLE timeline.
//
// The gateway reads only the rows after the client's `sinceSeq`. Admission is a
// fold over the whole stream, and a claim contradicting one admitted BEFORE
// that point must clear a raised bar. Judged over the slice alone, the earlier
// admission is invisible, the claim reads as admitted, and its statement was
// replayed to every edge socket that reconnected.
describe('RealtimeVettingFilter: resync replay', () => {
  const at = '2026-09-29T10:00:00.000Z';
  const person = (who: string) => ({ humanActorId: `u-${who.toLowerCase()}`, agentInstanceId: '', displayName: who, kind: 'member' });
  const timeline = [
    { seq: 0, type: 'incident.opened', payload: { title: 'Checkout errors' } },
    { seq: 1, type: 'claim.staged', payload: { claimClass: 'observation', statement: 'the primary is healthy', provenance: [], ...person('Ravi'), at } },
    { seq: 2, type: 'claim.admitted', payload: { claimSeq: 1, trigger: 'human-override', reason: 'checked the console', ...person('Lee'), at } },
    // Contradicts #1, which is admitted: the bar rises to two corroborators.
    { seq: 3, type: 'claim.staged', payload: { claimClass: 'observation', statement: 'the primary lost quorum', provenance: [], contradicts: [1], ...person('Maya'), at } },
    { seq: 4, type: 'claim.corroborated', payload: { claimSeq: 3, position: 'corroborate', ...person('Lee'), at } },
    { seq: 5, type: 'chat.message', payload: { text: 'looking', ...person('Lee') } },
  ];

  function make() {
    const incidents = { getTimeline: jest.fn(async () => timeline) };
    const gate = { effectiveGate: jest.fn(async () => ({ gateEnabled: true })) };
    const publisher = { bindEdgeVisibility: jest.fn() };
    return { filter: new RealtimeVettingFilter(incidents as never, gate as never, publisher as never), incidents };
  }

  it("does not replay a still-staged claim to a teammate's agent when the slice alone would admit it", async () => {
    const { filter, incidents } = make();
    const missed = timeline.filter((e) => e.seq > 2);

    const replay = await filter.filterReplayForViewer('acme', 'inc-1', missed, { humanActorId: 'u-dana', kind: 'agent' });

    expect(incidents.getTimeline).toHaveBeenCalledWith('acme', 'inc-1');
    expect(replay.map((e) => e.seq)).toEqual([4, 5]);
    expect(JSON.stringify(replay)).not.toContain('the primary lost quorum');
  });

  it("replays the author's own staged claim to the author's agent, marked staged", async () => {
    const { filter } = make();
    const missed = timeline.filter((e) => e.seq > 2);

    const replay = await filter.filterReplayForViewer('acme', 'inc-1', missed, { humanActorId: 'u-maya', kind: 'agent' });

    expect(replay.map((e) => e.seq)).toEqual([3, 4, 5]);
    expect(replay.find((e) => e.seq === 3)).toMatchObject({ staged: true });
  });

  it('reads nothing for an empty replay', async () => {
    const { filter, incidents } = make();
    await expect(filter.filterReplayForViewer('acme', 'inc-1', [], { humanActorId: 'u-dana', kind: 'agent' })).resolves.toEqual([]);
    expect(incidents.getTimeline).not.toHaveBeenCalled();
  });
});
