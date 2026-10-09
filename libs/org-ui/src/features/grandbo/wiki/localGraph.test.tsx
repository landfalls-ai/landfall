// localGraph.test.tsx: where the local graph puts a page's neighbours, and
// what it draws (feature 20261002-second-brain-vault).
import { renderToStaticMarkup } from 'react-dom/server';
import type { VaultTreePage } from '../../../api';
import { GRAPH, GRAPH_CAP, layoutLocalGraph } from './localGraph';
import { WikiLocalGraph } from './WikiLocalGraph';
import { neighboursOf, type WikiNeighbour } from './vaultModel';
import { P_CHECKOUT, P_POOL, VAULT_TREE } from './vault.fixtures';
import { POOL } from '../learning.fixtures';

const many = (n: number): WikiNeighbour[] =>
  Array.from({ length: n }, (_, i): WikiNeighbour => {
    const kind = i % 3 === 0 ? 'lesson' : i % 3 === 1 ? 'incident' : 'resource';
    const page: VaultTreePage = { path: `${kind}s/Page ${i}.md`, title: `Page number ${i} with a long title`, kind, folder: `${kind}s`, summary: '' };
    return { page, direction: 'out' };
  });

describe('layoutLocalGraph', () => {
  it('stands the neighbours in two columns, one row each, kinds kept together', () => {
    const layout = layoutLocalGraph(POOL.title, neighboursOf(VAULT_TREE, P_POOL));
    expect(layout.nodes).toHaveLength(8);
    expect(layout.hidden).toBe(0);
    const right = layout.nodes.filter((n) => n.side === 'right');
    const left = layout.nodes.filter((n) => n.side === 'left');
    expect(right).toHaveLength(4);
    expect(left).toHaveLength(4);
    expect(right.every((n) => n.x > 0)).toBe(true);
    expect(left.every((n) => n.x < 0)).toBe(true);
    // No two labels on a side share a row.
    for (const side of [right, left]) {
      const ys = side.map((n) => n.y);
      for (let i = 1; i < ys.length; i++) expect(ys[i]! - ys[i - 1]!).toBeGreaterThanOrEqual(GRAPH.row - 0.5);
    }
    expect(layout.kinds).toEqual(['lesson', 'resource', 'incident', 'improvement', 'other']);
    expect(right.map((n) => n.kind)).toEqual(['lesson', 'lesson', 'resource', 'incident']);
    // Everything is inside the drawing, and the centre's name sits under the last row.
    const [, top, , height] = layout.viewBox.split(' ').map(Number) as [number, number, number, number];
    for (const n of layout.nodes) {
      expect(n.y).toBeGreaterThan(top);
      expect(n.y + GRAPH.row / 2).toBeLessThan(layout.captionY);
    }
    expect(layout.captionY).toBeLessThan(top + height);
  });

  it('shortens a long title to fit beside its node and under the centre', () => {
    const layout = layoutLocalGraph(POOL.title, neighboursOf(VAULT_TREE, P_POOL));
    expect(layout.centreLabel.length).toBeLessThanOrEqual(GRAPH.centreChars);
    expect(layout.nodes.every((n) => n.label.length <= GRAPH.labelChars)).toBe(true);
    expect(layout.nodes.find((n) => n.page.path === P_CHECKOUT)?.label).toBe('checkout-api');
  });

  it('draws at most 24 neighbours and counts the rest', () => {
    const layout = layoutLocalGraph('index', many(31));
    expect(layout.nodes).toHaveLength(GRAPH_CAP);
    expect(layout.hidden).toBe(7);
    expect(layout.nodes.filter((n) => n.side === 'right')).toHaveLength(12);
    const few = layoutLocalGraph('x', many(1));
    expect(few.nodes).toHaveLength(1);
    expect(few.nodes[0]!.side).toBe('right');
    expect(few.height).toBeGreaterThanOrEqual(100);
  });
});

describe('<WikiLocalGraph>', () => {
  const render = (neighbours: readonly WikiNeighbour[], title = POOL.title): string =>
    renderToStaticMarkup(<WikiLocalGraph title={title} neighbours={neighbours} hrefFor={(p) => `/wiki?page=${encodeURIComponent(p)}`} onOpen={() => undefined} />);

  it('each neighbour is a link that says what it is and which way the link runs', () => {
    const html = render(neighboursOf(VAULT_TREE, P_POOL));
    expect(html).toContain(`aria-label="Local graph: ${POOL.title} and 8 linked pages"`);
    expect((html.match(/<a class="wk-graph-node/g) ?? []).length).toBe(8);
    expect(html).toContain(`<a class="wk-graph-node wk-graph-node--resource" href="/wiki?page=${encodeURIComponent(P_CHECKOUT)}" data-wiki-path="${P_CHECKOUT}" aria-label="checkout-api. Resource. Each links to the other.">`);
    expect(html).toContain('aria-label="Refuse to start checkout-api with a pool size of zero. Improvement. It links to this page."');
    expect(html).toContain('<title>checkout-api (resource)</title>');
  });

  it('the legend names this page and only the kinds that are drawn', () => {
    const html = render(neighboursOf(VAULT_TREE, P_POOL));
    const legend = html.slice(html.indexOf('wk-graph-legend'));
    expect(legend).toContain('This page');
    for (const label of ['Lesson', 'Resource', 'Incident', 'Improvement', 'Other page']) expect(legend).toContain(label);
    const onlyLessons = render(many(31).filter((n) => n.page.kind === 'lesson'));
    expect(onlyLessons.slice(onlyLessons.indexOf('wk-graph-legend'))).not.toContain('Incident');
  });

  it('past 24 neighbours says how many more there are', () => {
    const html = render(many(31), 'index');
    expect((html.match(/<a class="wk-graph-node/g) ?? []).length).toBe(24);
    expect(html).toContain('and 7 more. The lists above name every linked page.');
    expect(render(many(24), 'index')).not.toContain('wiki-graph-more');
  });

  it('a page nothing links to says so instead of drawing an empty graph', () => {
    const html = render([]);
    expect(html).toBe('<p class="sb-note">No other page links to or from this one yet.</p>');
  });
});
