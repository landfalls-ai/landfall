// The topology layout is arithmetic, so it is tested as arithmetic: no React, no DOM.
// The determinism cases are the important ones — the card must draw the same picture on
// every reload and in every environment, and `depends_on` is not guaranteed acyclic.
import type { GraphData } from '@landfall/widget-catalog';
import { GRAPH_RENDER_NODES, layoutGraph, rankNodes, selectVisible } from './graphLayout';

const n = (id: string) => ({ id, label: id });
const data = (nodes: string[], edges: Array<[string, string]>, focus?: string): GraphData => ({
  nodes: nodes.map(n),
  edges: edges.map(([from, to]) => ({ from, to })),
  ...(focus ? { focus } : {}),
});

describe('rankNodes', () => {
  it('ranks downstream positive and upstream negative from the focus', () => {
    const d = data(['api', 'db', 'web'], [['api', 'db'], ['web', 'api']], 'api');
    const r = rankNodes(d.nodes, d.edges, 'api');
    expect(r.get('api')).toBe(0);
    expect(r.get('db')).toBe(1); // api depends on db
    expect(r.get('web')).toBe(-1); // web depends on api
  });

  it('terminates on a cycle, first reached winning', () => {
    const d = data(['a', 'b', 'c'], [['a', 'b'], ['b', 'c'], ['c', 'a']], 'a');
    const r = rankNodes(d.nodes, d.edges, 'a');
    expect(r.get('a')).toBe(0);
    expect([...r.keys()].sort()).toEqual(['a', 'b', 'c']);
  });

  it('leaves a node the focus cannot reach unranked, but still draws it', () => {
    // Absence is meaningful: it is what sorts an unreachable node behind everything
    // connected when the cap bites. It is still placed, in the focus's column.
    const d = data(['a', 'b', 'orphan'], [['a', 'b']], 'a');
    expect(rankNodes(d.nodes, d.edges, 'a').has('orphan')).toBe(false);
    expect(layoutGraph(d, 600, 300).nodes.map((p) => p.node.id)).toContain('orphan');
  });

  it('ranks everything flat when nothing says what is central', () => {
    const d = data(['a', 'b'], [['a', 'b']]);
    const r = rankNodes(d.nodes, d.edges, undefined);
    expect([r.get('a'), r.get('b')]).toEqual([0, 0]);
  });

  it('ignores a focus that names no node', () => {
    const d = data(['a'], []);
    expect(rankNodes(d.nodes, d.edges, 'ghost').get('a')).toBe(0);
  });
});

describe('layoutGraph determinism', () => {
  const nodes = ['api', 'db', 'cache', 'web', 'queue'];
  const edges: Array<[string, string]> = [
    ['api', 'db'],
    ['api', 'cache'],
    ['web', 'api'],
    ['api', 'queue'],
  ];

  it('is identical across runs', () => {
    const a = layoutGraph(data(nodes, edges, 'api'), 600, 300);
    const b = layoutGraph(data(nodes, edges, 'api'), 600, 300);
    expect(a).toEqual(b);
  });

  it('does not depend on the order of the input arrays', () => {
    // The payload comes off the wire; a producer reordering its own arrays must not
    // change where anything is drawn.
    const forward = layoutGraph(data(nodes, edges, 'api'), 600, 300);
    const shuffled = layoutGraph(data([...nodes].reverse(), [...edges].reverse(), 'api'), 600, 300);
    const key = (l: ReturnType<typeof layoutGraph>) =>
      l.nodes
        .map((p) => `${p.node.id}@${Math.round(p.x)},${Math.round(p.y)}`)
        .sort()
        .join('|');
    expect(key(shuffled)).toBe(key(forward));
  });

  it('places every node inside the card and draws every edge between two placed nodes', () => {
    const l = layoutGraph(data(nodes, edges, 'api'), 600, 300);
    expect(l.nodes).toHaveLength(5);
    for (const p of l.nodes) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(600);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(300);
    }
    expect(l.edges).toHaveLength(4);
  });

  it('centres a single node instead of pinning it to a corner', () => {
    const l = layoutGraph(data(['only'], []), 600, 300);
    expect(l.nodes[0]).toMatchObject({ x: 300, y: 150 });
  });

  it('drops an edge whose endpoint was capped away, never drawing a half edge', () => {
    const many = Array.from({ length: GRAPH_RENDER_NODES + 5 }, (_, i) => `n${String(i).padStart(3, '0')}`);
    const d = data(many, [['n000', 'n028']], 'n000');
    const l = layoutGraph(d, 600, 300);
    const shown = new Set(l.nodes.map((p) => p.node.id));
    for (const e of l.edges) {
      expect(shown.has(e.edge.from)).toBe(true);
      expect(shown.has(e.edge.to)).toBe(true);
    }
  });
});

describe('the render cap', () => {
  it('keeps the cap’s worth and counts the rest', () => {
    const many = Array.from({ length: 40 }, (_, i) => `n${String(i).padStart(2, '0')}`);
    const l = layoutGraph(data(many, []), 600, 300);
    expect(l.nodes).toHaveLength(GRAPH_RENDER_NODES);
    expect(l.omitted).toBe(40 - GRAPH_RENDER_NODES);
  });

  it('adds what the BUILDER already left out to what it drops itself', () => {
    // Two different truncations, one on the server and one here. The card has to state
    // the total or it understates how much of the map it is not showing.
    const many = Array.from({ length: 30 }, (_, i) => `n${String(i).padStart(2, '0')}`);
    const l = layoutGraph({ ...data(many, []), omitted: 100 }, 600, 300);
    expect(l.omitted).toBe(100 + (30 - GRAPH_RENDER_NODES));
  });

  it('never evicts the focus, even for a large better-connected disconnected cluster', () => {
    // Found by this test: an unreachable node used to be given rank 0, which tied it
    // with the focus, so a big disconnected cluster could push the focus off its own
    // card. During an incident the question is what is close to the failing thing.
    const nodes = ['focus', 'near', ...Array.from({ length: 40 }, (_, i) => `far${String(i).padStart(2, '0')}`)];
    const edges: Array<[string, string]> = [['focus', 'near']];
    for (let i = 1; i < 40; i += 1) edges.push([`far00`, `far${String(i).padStart(2, '0')}`]);
    const d = data(nodes, edges, 'focus');
    const ranks = rankNodes(d.nodes, d.edges, 'focus');
    const kept = selectVisible(d.nodes, d.edges, ranks, 3, 'focus').map((x) => x.id);
    expect(kept).toContain('focus');
    expect(kept).toContain('near');
  });
});
