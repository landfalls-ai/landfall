// ArchitectureGraphView.test.tsx — the Graph view of the one Architecture page (specs/20261018-ui-overhaul,
// T075). String-rendered with the selection and filters as props, which is how the page drives it. The
// layout itself is `grandbo/architectureLayout.ts`, tested there; what is asserted here is what the view does
// with it: dashed versus solid, what a selection fades, what a filter hides, the empty states.
import { renderToStaticMarkup } from 'react-dom/server';
import { NO_FILTERS, PICTURE, type PictureFilters } from '../grandbo/architectureLayout';
import { ArchitectureGraphView, FIT, fitScale } from './ArchitectureGraphView';
import { PICTURE_VIEW } from './architecture.fixtures';

const noop = (): void => undefined;
const text = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

function graph(over: { picture?: typeof PICTURE_VIEW; filters?: Partial<PictureFilters>; selection?: { kind: 'element' | 'relationship'; id: string } | null } = {}): string {
  return renderToStaticMarkup(
    <ArchitectureGraphView
      slug="acme"
      picture={over.picture ?? PICTURE_VIEW}
      filters={{ ...NO_FILTERS, ...over.filters }}
      selection={over.selection ?? null}
      onSelect={noop}
      onToggleShowAll={noop}
      onClearFilters={noop}
    />,
  );
}

describe('<ArchitectureGraphView>', () => {
  it('draws every resource and dependency, each a keyboard-reachable button with a sentence for a screen reader', () => {
    const html = graph();
    for (const n of PICTURE_VIEW.nodes) expect(html).toContain(`data-node="${n.id}"`);
    for (const e of PICTURE_VIEW.edges) expect(html).toContain(`data-edge="${e.id}"`);
    expect(html.match(/role="button" tabindex="0"/g)?.length).toBe(PICTURE_VIEW.nodes.length + PICTURE_VIEW.edges.length);
    expect(html).toContain('aria-label="payments-api, service. Assumed from incidents. 2 incidents support it."');
    expect(html).toContain('aria-label="checkout-api depends on payments-db. Assumed from incidents. 1 incident supports it."');
  });

  it('draws what only incidents showed dashed and what an account or a document confirms solid', () => {
    const html = graph();
    expect(html.match(/sb-arch-node-box sb-arch-node-box--assumed/g)).toHaveLength(2); // payments-api, card-acquirer
    expect(html.match(/sb-arch-edge sb-arch-edge--assumed/g)).toHaveLength(2);
    expect(html).toContain('class="sb-arch-node-box"');
  });

  it('shows the number of incidents on a resource that has any', () => {
    expect(graph()).toContain('class="sb-arch-node-count"');
  });

  it('fades everything a selected resource does not touch, and marks the selection', () => {
    const html = graph({ selection: { kind: 'element', id: 'el-acquirer' } });
    expect(html).toContain('sb-arch-node--selected');
    // card-acquirer, payments-api (its neighbour) stay; the rest fade.
    expect(html.match(/sb-arch-dim/g)?.length).toBeGreaterThan(0);
    expect(html).toMatch(/data-node="el-acquirer"/);
    const acquirer = html.slice(html.indexOf('data-node="el-acquirer"') - 400, html.indexOf('data-node="el-acquirer"'));
    expect(acquirer).not.toContain('sb-arch-dim');
    const web = html.slice(html.indexOf('data-node="el-web"') - 400, html.indexOf('data-node="el-web"'));
    expect(web).toContain('sb-arch-dim');
  });

  it('labels the selected dependency "depends on"', () => {
    expect(graph({ selection: { kind: 'relationship', id: 'rel-checkout-db' } })).toContain('>depends on<');
    expect(graph()).not.toContain('>depends on<');
  });

  it('narrows to what the filters keep', () => {
    const byQuery = graph({ filters: { query: 'payments-db' } });
    expect(byQuery).toContain('data-node="el-db"');
    expect(byQuery).not.toContain('data-node="el-web"');
    const byType = graph({ filters: { types: new Set(['data_store' as const]) } });
    expect(byType).toContain('data-node="el-db"');
    expect(byType).not.toContain('data-node="el-checkout"');
    expect(graph({ filters: { assumedOnly: true } })).toContain('data-node="el-acquirer"');
    expect(graph({ filters: { assumedOnly: true } })).not.toContain('data-node="el-web"');
  });

  it('describes the picture and says when it is filtered', () => {
    expect(graph()).toContain('aria-label="Architecture graph: 5 resources and 4 dependencies."');
    expect(graph({ filters: { query: 'payments' } })).toContain(', filtered.');
  });

  it('says nothing matches, with a way back, when the filters keep nothing', () => {
    const html = graph({ filters: { query: 'no such resource' } });
    expect(text(html)).toContain('Nothing matches.');
    expect(text(html)).toContain('Clear filters');
    expect(html).not.toContain('data-node=');
  });

  it('says the map is empty, with one way to fill it', () => {
    const html = graph({ picture: { nodes: [], edges: [] } });
    expect(html).toContain('data-testid="architecture-empty"');
    expect(text(html)).toContain('Nothing on the map yet.');
    expect(text(html)).toContain('It fills in from documents, cloud accounts and resolved incidents.');
    expect(text(html)).toContain('Connect a cloud account');
  });

  it('keeps a crowded picture readable and says how many are shown, in one short line', () => {
    const nodes = Array.from({ length: 60 }, (_, i) => ({ ...PICTURE_VIEW.nodes[0], id: `n${i}`, key: `n${i}`, title: `resource-${i}`, incidentCount: i }));
    const html = graph({ picture: { nodes, edges: [] } });
    expect(text(html)).toContain('Showing 40 of 60, best evidenced first.');
    expect(text(html)).toContain('Show all 60');
    expect(text(graph({ picture: { nodes, edges: [] }, filters: { showAll: true } }))).toContain('Showing all 60.');
  });
});

describe('fitScale: the graph fills its box (operator, 2026-10-20)', () => {
  const drawing = { width: 640, height: 360 };

  it('grows a small graph to fill a large box, up to the cap', () => {
    expect(fitScale({ width: 1300, height: 900 }, drawing)).toBe(FIT.maxScale);
    // Room for 1.2x across and 1.5x down: the narrower side decides.
    expect(fitScale({ width: 640 * 1.2 + 2 * FIT.inset, height: 360 * 1.5 + 2 * FIT.inset }, drawing)).toBeCloseTo(1.2);
  });

  it('shrinks a large graph to the box, never under the scale where labels stay readable', () => {
    expect(fitScale({ width: 640 * 0.9 + 2 * FIT.inset, height: 900 }, drawing)).toBeCloseTo(0.9);
    expect(fitScale({ width: 300, height: 200 }, drawing)).toBe(PICTURE.minScale);
  });

  it('puts the zoom on top of the fitted scale, within its bounds', () => {
    expect(fitScale({ width: 1300, height: 900 }, drawing, 1.25)).toBeCloseTo(FIT.maxScale * 1.25);
    expect(fitScale({ width: 1300, height: 900 }, drawing, 10)).toBeCloseTo(FIT.maxScale * FIT.maxZoom);
    expect(fitScale({ width: 1300, height: 900 }, drawing, 0.01)).toBeCloseTo(FIT.maxScale * FIT.minZoom);
  });

  it('offers Zoom out, Fit and Zoom in beside the drawing, with Fit disabled at the fitted size', () => {
    const html = graph();
    expect(html).toContain('role="group" aria-label="Zoom"');
    expect(html).toContain('aria-label="Zoom out"');
    expect(html).toContain('aria-label="Zoom in"');
    expect(html).toMatch(/aria-label="Fit the graph to the window" disabled=""/);
  });
});
