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
