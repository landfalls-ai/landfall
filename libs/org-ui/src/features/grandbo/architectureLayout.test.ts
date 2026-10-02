// architectureLayout.test.ts: what the Architecture view draws and where is
// decided here, so it is pinned here.
import type { ArchitecturePictureView, PictureEdge, PictureNode } from '../../api';
import { NO_FILTERS, PICTURE as P, byEvidence, layerNodes, layoutPicture, nodeBox, pictureType, selectPicture } from './architectureLayout';
import { PICTURE } from './learning.fixtures';

function node(id: string, over: Partial<PictureNode> = {}): PictureNode {
  return { id, key: id, type: 'service', title: id, confidence: 'established', humanCorrected: false, origins: ['aws'], assumed: false, evidenceCount: 0, incidentCount: 0, lastObservedAt: null, ...over };
}
function edge(from: string, to: string, over: Partial<PictureEdge> = {}): PictureEdge {
  return { id: `${from}>${to}`, from, to, type: 'depends_on', origins: ['aws'], assumed: false, evidenceCount: 0, incidentCount: 0, lastObservedAt: null, ...over };
}

describe('selectPicture', () => {
  it('draws everything when it fits', () => {
    const s = selectPicture(PICTURE);
    expect(s.nodes).toHaveLength(9);
    expect(s.edges).toHaveLength(7);
    expect(s).toMatchObject({ total: 9, matching: 9, hidden: 0 });
  });

  it('narrows by type', () => {
    const s = selectPicture(PICTURE, { ...NO_FILTERS, types: new Set(['data_store']) });
    expect(s.nodes.map((n) => n.title).sort()).toEqual(['Orders Archive Database', 'payments-db', 'session-cache']);
    expect(s.edges).toHaveLength(0);
  });

  it('assumed only keeps what the brain assumed, and the resources those dependencies touch', () => {
    const s = selectPicture(PICTURE, { ...NO_FILTERS, assumedOnly: true });
    // checkout-api and payments-db are known, but an assumed dependency joins them.
    expect(s.nodes.map((n) => n.title).sort()).toEqual(['canary-gate', 'card-acquirer', 'checkout-api', 'payments-api', 'payments-db', 'session-cache']);
    expect(s.edges.every((e) => e.assumed)).toBe(true);
    expect(s.edges).toHaveLength(4);
  });

  it('finds by text in the title or the key', () => {
    const s = selectPicture(PICTURE, { ...NO_FILTERS, query: ' PAYMENTS ' });
    expect(s.nodes.map((n) => n.title).sort()).toEqual(['payments-api', 'payments-db']);
  });

  it('never draws a dependency whose endpoint the picture does not hold', () => {
    const picture: ArchitecturePictureView = { nodes: [node('a')], edges: [edge('a', 'ghost')] };
    expect(selectPicture(picture).edges).toEqual([]);
  });

  it('past the cap keeps the best-evidenced resources and their neighbours, and counts the rest', () => {
    const nodes = Array.from({ length: 60 }, (_, i) => node(`n${String(i).padStart(2, '0')}`, { incidentCount: i === 7 ? 5 : 0 }));
    // n07 has the most evidence; its two neighbours have none and would otherwise be cut.
    const edges = [edge('n07', 'n58'), edge('n59', 'n07')];
    const s = selectPicture({ nodes, edges }, NO_FILTERS, 10);
    expect(s.nodes).toHaveLength(10);
    expect(s).toMatchObject({ total: 60, matching: 60, hidden: 50 });
    const ids = s.nodes.map((n) => n.id);
    expect(ids).toEqual(expect.arrayContaining(['n07', 'n58', 'n59']));
    expect(ids[0]).toBe('n07');
    expect(s.edges).toHaveLength(2);
  });

  it('show all draws everything past the cap', () => {
    const nodes = Array.from({ length: 60 }, (_, i) => node(`n${i}`));
    const s = selectPicture({ nodes, edges: [] }, { ...NO_FILTERS, showAll: true }, 10);
    expect(s.nodes).toHaveLength(60);
    expect(s.hidden).toBe(0);
  });

  it('orders by evidence: incidents, then findings, then name', () => {
    const list = [node('b', { title: 'b' }), node('a', { title: 'a' }), node('c', { title: 'c', incidentCount: 2 }), node('d', { title: 'd', evidenceCount: 3 })];
    expect([...list].sort(byEvidence).map((n) => n.id)).toEqual(['c', 'd', 'a', 'b']);
  });

  it('an unknown type draws as a component', () => {
    expect(pictureType('queue')).toBe('component');
    expect(pictureType('data_store')).toBe('data_store');
  });
});

describe('layerNodes', () => {
  it('puts a resource left of what it depends on, by the longest chain', () => {
    const ranks = layerNodes(['a', 'b', 'c', 'd'], [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
      { from: 'a', to: 'c' },
      { from: 'd', to: 'c' },
    ]);
    expect(Object.fromEntries(ranks)).toEqual({ a: 0, b: 1, c: 2, d: 0 });
  });

  it('terminates on a cycle and gives every node a layer', () => {
    const ranks = layerNodes(['a', 'b', 'c'], [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
      { from: 'c', to: 'a' },
    ]);
    expect(ranks.size).toBe(3);
    expect(ranks.get('a')).toBe(0);
    expect(ranks.get('b')).toBe(1);
    expect(ranks.get('c')).toBe(2);
  });

  it('does not depend on the order it is given', () => {
    const edges = [
      { from: 'x', to: 'y' },
      { from: 'y', to: 'z' },
    ];
    expect(Object.fromEntries(layerNodes(['z', 'x', 'y'], [...edges].reverse()))).toEqual(Object.fromEntries(layerNodes(['x', 'y', 'z'], edges)));
  });
});

describe('layoutPicture', () => {
  const selected = selectPicture(PICTURE);
  const layout = layoutPicture(selected.nodes, selected.edges);
  const at = (title: string) => layout.nodes.find((p) => p.node.title === title)!;

  it('places every resource and every dependency', () => {
    expect(layout.nodes).toHaveLength(9);
    expect(layout.edges).toHaveLength(7);
  });

  it('reads left to right: a resource sits left of what it depends on', () => {
    expect(at('web-frontend').x).toBeLessThan(at('checkout-api').x);
    expect(at('checkout-api').x).toBeLessThan(at('payments-api').x);
    expect(at('checkout-api').x).toBeLessThan(at('payments-db').x);
    expect(at('payments-api').x).toBeLessThan(at('card-acquirer').x);
    expect(at('canary-gate').x).toBeLessThan(at('checkout-api').x);
  });

  it('keeps a resource with no dependency in a grid underneath', () => {
    const loose = at('Orders Archive Database');
    expect(loose.connected).toBe(false);
    expect(layout.looseTop).not.toBeNull();
    for (const p of layout.nodes.filter((n) => n.connected)) expect(p.y).toBeLessThan(loose.y);
  });

  it('no two boxes overlap, and every box is inside the picture', () => {
    for (const a of layout.nodes) {
      expect(a.x - a.width / 2).toBeGreaterThanOrEqual(0);
      expect(a.x + a.width / 2).toBeLessThanOrEqual(layout.width);
      expect(a.y - a.height / 2).toBeGreaterThanOrEqual(0);
      expect(a.y + a.height / 2).toBeLessThanOrEqual(layout.height);
      for (const b of layout.nodes) {
        if (a === b) continue;
        const apart = Math.abs(a.x - b.x) >= (a.width + b.width) / 2 || Math.abs(a.y - b.y) >= (a.height + b.height) / 2;
        expect(apart).toBe(true);
      }
    }
  });

  it('is the same picture whatever order the server sends', () => {
    const again = layoutPicture([...selected.nodes].reverse(), [...selected.edges].reverse());
    const flat = (l: typeof layout) => l.nodes.map((p) => `${p.node.id}@${p.x},${p.y}`).sort();
    expect(flat(again)).toEqual(flat(layout));
    expect(again.edges.map((e) => e.path)).toEqual(layout.edges.map((e) => e.path));
  });

  it('wraps a tall layer into columns instead of one long strip', () => {
    const nodes = [node('hub'), ...Array.from({ length: 20 }, (_, i) => node(`leaf${String(i).padStart(2, '0')}`))];
    const edges = nodes.slice(1).map((n) => edge('hub', n.id));
    const l = layoutPicture(nodes, edges);
    const columns = new Set(l.nodes.map((p) => p.x));
    expect(columns.size).toBe(1 + Math.ceil(20 / P.maxRows));
    expect(l.height).toBeLessThanOrEqual(P.padY * 2 + P.maxRows * (P.nodeHeight + P.rowGap));
  });

  it('a cycle still draws, with the back edge looping round', () => {
    const l = layoutPicture([node('a'), node('b')], [edge('a', 'b'), edge('b', 'a')]);
    expect(l.nodes).toHaveLength(2);
    expect(l.edges).toHaveLength(2);
    for (const e of l.edges) expect(e.path).toMatch(/^M[\d.]+ [\d.]+ C/);
  });

  it('only unconnected resources: a grid, and no heading for it', () => {
    const l = layoutPicture([node('a'), node('b'), node('c')], []);
    expect(l.looseTop).toBeNull();
    expect(l.nodes.every((p) => !p.connected)).toBe(true);
    expect(l.height).toBe(P.padY * 2 + P.nodeHeight);
  });

  it('sizes a box to its name, and shortens only a name past about 28 characters', () => {
    // The names a real organization had: drawn in full, in boxes wide enough for them.
    const full = nodeBox(node('a', { title: 'Checkout API Service' }));
    expect(full.text).toBe('Checkout API Service');
    expect(nodeBox(node('b', { title: 'Payments Database (Postgres)' })).text).toBe('Payments Database (Postgres)');
    // A short name keeps the minimum box; a longer one gets a wider box.
    expect(nodeBox(node('c', { title: 'api' })).width).toBe(P.minNodeWidth);
    expect(full.width).toBeGreaterThan(P.minNodeWidth);
    expect(full.width).toBeGreaterThanOrEqual(P.labelLeft + 'Checkout API Service'.length * P.charWidth + P.labelRight);
    // The incident count gets its own room, so it never sits on the name.
    expect(nodeBox(node('d', { title: 'Checkout API Service', incidentCount: 2 })).width).toBe(full.width + P.countRoom);
    // Past the maximum the name is shortened and the box stops growing.
    const long = nodeBox(node('e', { title: 'a-very-long-resource-name-that-will-not-fit-in-any-box', incidentCount: 2 }));
    expect(long.text).toHaveLength(P.maxChars);
    expect(long.text.endsWith('…')).toBe(true);
    expect(long.width).toBe(nodeBox(node('f', { title: 'x'.repeat(200), incidentCount: 2 })).width);
  });

  it('gives every box in a column the width of its longest name', () => {
    const nodes = [node('hub', { title: 'hub' }), node('a', { title: 'cache' }), node('b', { title: 'Payments Database (Postgres)' })];
    const l = layoutPicture(nodes, [edge('hub', 'a'), edge('hub', 'b')]);
    const width = (id: string): number => l.nodes.find((p) => p.node.id === id)!.width;
    expect(width('a')).toBe(width('b'));
    expect(width('a')).toBe(nodeBox(nodes[2]).width);
    expect(width('hub')).toBe(P.minNodeWidth);
    expect(l.nodes.find((p) => p.node.id === 'b')!.text).toBe('Payments Database (Postgres)');
  });
});
