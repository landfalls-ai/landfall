// A contributor cannot vouch for a dependency on Landfall's behalf (PR #2266 review).
import { contributionEvent } from '../src/events';

const ACTOR = { humanActorId: 'u1', agentInstanceId: 'agent-1', displayName: 'a teammate agent' };
const AT = '2026-09-21T00:00:00Z';

const graphBody = (trust: string) => ({
  widgetType: 'graph',
  title: 'Topology',
  data: {
    nodes: [
      { id: 'a', label: 'a', trust },
      { id: 'b', label: 'b' },
    ],
    edges: [{ from: 'a', to: 'b', trust }],
  },
});
const build = (body: Record<string, unknown>) => contributionEvent(ACTOR, AT, 'widget', body);

describe('edge-contributed graph trust', () => {
  it('demotes a contributor-asserted "confirmed" to "inferred"', () => {
    const ev = build(graphBody('confirmed'));
    const data = (ev.payload as { data: { nodes: Array<{ trust?: string }>; edges: Array<{ trust?: string }> } }).data;
    expect(data.nodes[0].trust).toBe('inferred');
    expect(data.edges[0].trust).toBe('inferred');
  });

  it('demotes "established" too, and leaves a node that claimed nothing alone', () => {
    const ev = build(graphBody('established'));
    const data = (ev.payload as { data: { nodes: Array<{ trust?: string }> } }).data;
    expect(data.nodes[0].trust).toBe('inferred');
    expect(data.nodes[1].trust).toBeUndefined();
  });

  it('leaves every other widget type untouched', () => {
    const ev = build({ widgetType: 'table', title: 't', data: { columns: [], rows: [{ trust: 'confirmed' }] } });
    const data = (ev.payload as { data: { rows: Array<{ trust?: string }> } }).data;
    expect(data.rows[0].trust).toBe('confirmed');
  });
});
