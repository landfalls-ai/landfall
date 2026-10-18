// ArchitectureMapPage.test.tsx — specs/20260825-architecture-map (epic #2027, T039/T040), rewritten for the
// one Architecture page (specs/20261018-ui-overhaul, T075, FR-029). Jest, renderToStaticMarkup, no jsdom:
// the page's queries are answered from a seeded QueryClient, and the active view is set the way a link sets
// it, through the host's query seam (`view=`). Clicks, the docked panel and the drawer are driven by the
// Playwright spec; what is asserted here is what each view prints, who sees what, and the numbers the
// overhaul is measured by (one title, no per-row Edit and Delete, no prose paragraph).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { orgHost } from '../../host';
import { ArchitectureMapPage, confidenceTone, viewFromQuery } from './ArchitectureMapPage';
import { CONFLICTS, ELEMENTS, PICTURE_VIEW, PROCESSES, RELATIONSHIPS, SOURCES } from './architecture.fixtures';

jest.mock('../../api', () => ({
  ...jest.requireActual('../../api/architectureMap'),
  ...jest.requireActual('../../api/businessProcesses'),
  getArchitecturePicture: jest.fn(),
  getArchitectureElementWhy: jest.fn(),
  getArchitectureRelationshipWhy: jest.fn(),
  getArchitectureMap: jest.fn(),
  listArchitectureSources: jest.fn(),
  getBusinessStatus: jest.fn(),
  getProcessCalibration: jest.fn(),
  listSloDefinitions: jest.fn(),
}));

interface Seed {
  elements?: typeof ELEMENTS;
  relationships?: typeof RELATIONSHIPS;
  conflicts?: typeof CONFLICTS;
  sources?: typeof SOURCES;
  /** `null` is a deployment with the feature off; `undefined` leaves the catalog unloaded. */
  processes?: typeof PROCESSES | null;
}

function page(view: string | undefined, isAdmin: boolean, seed: Seed = {}): string {
  orgHost().writeQuery({ view });
  const client = new QueryClient();
  client.setQueryData(['architecture-map', 'acme'], { elements: seed.elements ?? ELEMENTS, relationships: seed.relationships ?? RELATIONSHIPS, conflicts: seed.conflicts ?? [] });
  client.setQueryData(['architecture-picture', 'acme'], PICTURE_VIEW);
  client.setQueryData(['architecture-sources', 'acme'], seed.sources ?? SOURCES);
  if (seed.processes !== undefined) client.setQueryData(['business-processes', 'acme'], seed.processes);
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <ArchitectureMapPage slug="acme" isAdmin={isAdmin} />
    </QueryClientProvider>,
  );
  orgHost().writeQuery({ view: undefined });
  return html;
}

/** What a reader sees: tags and their attributes gone. */
const text = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

describe('confidenceTone', () => {
  it('maps established to success and everything else to neutral', () => {
    expect(confidenceTone('established')).toBe('success');
    expect(confidenceTone('unconfirmed')).toBe('neutral');
  });
});

describe('viewFromQuery', () => {
  it('reads the four views from the address', () => {
    for (const v of ['graph', 'list', 'sources', 'business'] as const) expect(viewFromQuery(v)).toBe(v);
  });
  it('opens the graph by default, and the list on a phone', () => {
    expect(viewFromQuery(undefined)).toBe('graph');
    expect(viewFromQuery(undefined, true)).toBe('list');
  });
  it('treats the retired second-brain view and anything unknown as the default', () => {
    expect(viewFromQuery('architecture')).toBe('graph');
    expect(viewFromQuery('map')).toBe('graph');
    expect(viewFromQuery('wiki', true)).toBe('list');
  });
  it('lets an explicit view beat the phone default', () => {
    expect(viewFromQuery('graph', true)).toBe('graph');
  });
});

describe('<ArchitectureMapPage> chrome (FR-029)', () => {
  it('has line tabs for Graph, List and Sources, the active one selected, and no Business without the feature', () => {
    const html = page(undefined, true, { processes: null });
    for (const label of ['Graph', 'List', 'Sources']) expect(html).toContain(`>${label}</span>`);
    expect(html).not.toContain('>Business</span>');
    expect(html).toMatch(/aria-selected="true"[^>]*data-tab-index="0"[^>]*>(?:(?!<\/button>).)*Graph/s);
    expect(html).toContain('aria-label="Architecture views"');
  });

  it('adds the Business tab when the catalog exists', () => {
    expect(page(undefined, true, { processes: PROCESSES })).toContain('>Business</span>');
  });

  it('prints no title, eyebrow or description of its own: the shell names the page', () => {
    const html = page(undefined, true);
    expect(html).not.toContain('<h1');
    expect(text(html)).not.toContain('What the investigation already knows');
    expect(text(html)).not.toContain('Every service, dependency, and data store');
    expect(text(html)).not.toContain('correctable by hand');
  });

  it('puts the description in an InfoTip beside the toolbar', () => {
    const html = page(undefined, false);
    expect(html).toContain('aria-label="About the architecture"');
    // The bubble itself is closed in a string render; the page prints no sentence for it.
    expect(text(html)).not.toContain('Services and dependencies from documents');
  });

  it('shows the toolbar: Find, Types and Legend over the graph, one primary Add for an administrator only', () => {
    const admin = page('graph', true);
    expect(admin).toContain('aria-label="Find in the architecture"');
    expect(admin).toContain('>Types</button>');
    expect(admin).toContain('>Legend</button>');
    expect(admin).toContain('aria-label="Architecture tools"');
    expect(admin).toMatch(/ds-btn ds-btn--primary ds-btn--sm"[^>]*>Add /);
    const member = page('graph', false);
    expect(member).toContain('>Legend</button>');
    expect(member).not.toContain('ds-btn--primary');
    expect(member).not.toContain('title="Add"');
  });

  it('is a labelled group in the ordinary tab order, not a toolbar that promises arrow keys it does not have', () => {
    const html = page('graph', true);
    expect(html).toContain('role="group" aria-label="Architecture tools"');
    expect(html).not.toContain('role="toolbar"');
    // No roving tabindex: nothing in the row is taken out of the tab order.
    const toolbar = html.slice(html.indexOf('aria-label="Architecture tools"'), html.indexOf('aria-label="Architecture tools"') + 1500);
    expect(toolbar).not.toContain('tabindex="-1"');
  });

  it('has no Legend over the list, and no toolbar over the business view', () => {
    expect(page('list', true)).not.toContain('>Legend</button>');
    expect(page('business', true, { processes: PROCESSES })).not.toContain('aria-label="Architecture tools"');
  });

  it('never prints a per-row Edit or Delete, a mono provenance line, or a confidence chip on a row', () => {
    for (const view of ['graph', 'list', 'sources']) {
      const html = page(view, true);
      expect(html).not.toMatch(/>Edit</);
      expect(html).not.toMatch(/>Delete</);
      expect(html).not.toContain('ds-mono');
      expect(text(html)).not.toContain('from:');
    }
  });
});

describe('<ArchitectureMapPage> Graph view', () => {
  it('draws the picture: a box per resource, dashed for assumed ones, and an arrow marker', () => {
    const html = page('graph', true);
    expect(html).toContain('data-testid="architecture-graph"');
    for (const e of ELEMENTS) expect(html).toContain(`data-node="${e.id}"`);
    expect(html).toContain('sb-arch-node-box--assumed');
    expect(html).toContain('sb-arch-edge--assumed');
    expect(html).toContain('<marker');
  });

  it('says so, with a way forward, when the picture is empty', () => {
    const client = new QueryClient();
    client.setQueryData(['architecture-map', 'acme'], { elements: [], relationships: [], conflicts: [] });
    client.setQueryData(['architecture-picture', 'acme'], { nodes: [], edges: [] });
    client.setQueryData(['architecture-sources', 'acme'], []);
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <ArchitectureMapPage slug="acme" isAdmin />
      </QueryClientProvider>,
    );
    expect(html).toContain('data-testid="architecture-empty"');
    expect(text(html)).toContain('Nothing on the map yet.');
    expect(text(html)).toContain('Connect a cloud account');
  });
});

describe('<ArchitectureMapPage> List view', () => {
  it('lists elements and relationships as tables with Name, Type, Status and Last seen', () => {
    const html = page('list', true);
    expect(html).toContain('data-testid="architecture-list"');
    expect(html).toContain('aria-label="Architecture elements"');
    expect(html).toContain('aria-label="Architecture relationships"');
    for (const header of ['Name', 'Type', 'Status', 'Last seen']) expect(html).toContain(`>${header}</th>`);
    for (const e of ELEMENTS) expect(text(html)).toContain(e.title);
    expect(text(html)).toContain('checkout-api depends on payments-api');
    expect(text(html)).toContain('Elements (5)');
    expect(text(html)).toContain('Relationships (4)');
  });

  it('keeps the first column a row button so a keyboard reaches the panel', () => {
    expect(page('list', false)).toContain('class="ds-table-rowbtn"');
  });

  it('flags what nothing has re-observed in half a year, and says when a person corrected it', () => {
    const html = page('list', false);
    expect(text(html)).toMatch(/(months?|years?) ago, stale/);
    expect(text(html)).toContain('Confirmed, corrected');
  });
});

describe('<ArchitectureMapPage> Sources view', () => {
  it('lists the documents as a table with Name, Domain, Status and Uploaded', () => {
    const html = page('sources', true);
    for (const header of ['Name', 'Domain', 'Status', 'Uploaded']) expect(html).toContain(`>${header}</th>`);
    expect(text(html)).toContain('topology-2026.pdf');
    expect(text(html)).toContain('AWS account acme-prod');
    expect(text(html)).toContain('Dana Ops');
  });

  it('gives an administrator one primary Upload document and a row menu, and a member neither', () => {
    const admin = page('sources', true);
    expect(admin.match(/Upload document/g)).toHaveLength(1);
    expect(admin).toContain('aria-label="Actions for topology-2026.pdf"');
    const member = page('sources', false);
    expect(member).not.toContain('Upload document');
    expect(member).not.toContain('Actions for');
  });

  it('explains an empty list in a title, a sentence and one button', () => {
    const html = page('sources', true, { sources: [] });
    expect(text(html)).toContain('No documents yet.');
    expect(text(html)).toContain('Upload a diagram, a README or an infra doc to fill the map.');
    expect(page('sources', false, { sources: [] })).not.toContain('Upload document');
  });
});

describe('<ArchitectureMapPage> open conflicts', () => {
  it('keeps the banner with Keep existing and Accept incoming, naming a dependency as "A depends on B"', () => {
    const html = page('graph', true, { conflicts: CONFLICTS });
    expect(html).toContain('data-testid="architecture-conflicts"');
    expect(text(html)).toContain('2 open conflicts need a decision.');
    expect(html.match(/Keep existing/g)).toHaveLength(2);
    expect(html.match(/Accept incoming/g)).toHaveLength(2);
    expect(text(html)).toContain('payments-api');
    expect(text(html)).toContain('checkout-api depends on payments-db');
    expect(text(html)).toContain('A newer document no longer mentions this. Keep it, or accept that it is gone.');
  });

  it('never prints a raw id for a conflict whose target is gone', () => {
    const gone = [{ ...CONFLICTS[0], targetId: '7f0d404c-e65e-4de7-82b4-3808f99e2709', existingSnapshot: {}, incomingSnapshot: {} }];
    const html = page('list', true, { conflicts: gone });
    expect(html).not.toContain('7f0d404c');
    expect(text(html)).toContain('An element');
  });

  it('names a conflict whose target is gone from its snapshots: existing title, then incoming title, then the key', () => {
    const goneId = '7f0d404c-e65e-4de7-82b4-3808f99e2709';
    const gone = (existingSnapshot: Record<string, unknown>, incomingSnapshot: Record<string, unknown>) => ({
      ...CONFLICTS[0],
      targetId: goneId,
      existingSnapshot,
      incomingSnapshot,
    });
    const label = (c: ReturnType<typeof gone>): string => {
      const html = page('list', true, { conflicts: [c] });
      expect(html).not.toContain('7f0d404c');
      return text(html);
    };
    expect(label(gone({ title: 'search-index', elementKey: 'service:search' }, { title: 'search-v2' }))).toContain('search-index');
    expect(label(gone({}, { title: 'search-v2', elementKey: 'service:search' }))).toContain('search-v2');
    const byKey = label(gone({}, { elementKey: 'service:search' }));
    expect(byKey).toContain('service:search');
    expect(byKey).not.toContain('An element');
  });

  it('names a dependency that is not in the live list from the element ids its snapshot carries', () => {
    const gone = [{
      ...CONFLICTS[1],
      targetId: 'rel-gone',
      existingSnapshot: { fromElementId: 'el-checkout', toElementId: 'el-db' },
      incomingSnapshot: { absent: true as const },
    }];
    expect(text(page('graph', true, { conflicts: gone }))).toContain('checkout-api depends on payments-db');
  });

  it('shows three and offers the rest', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ ...CONFLICTS[0], id: `c${i}` }));
    const html = page('graph', true, { conflicts: many });
    expect(html.match(/Keep existing/g)).toHaveLength(3);
    expect(text(html)).toContain('Show all 8');
    expect(text(html)).toContain('8 open conflicts need a decision.');
  });

  it('is shown over the graph and the list, not over sources or business', () => {
    expect(page('sources', true, { conflicts: CONFLICTS })).not.toContain('architecture-conflicts');
    expect(page('list', true, { conflicts: CONFLICTS })).toContain('architecture-conflicts');
  });
});

describe('<ArchitectureMapPage> Business view', () => {
  it('shows the catalog as a table when the feature is on', () => {
    const html = page('business', true, { processes: PROCESSES });
    expect(text(html)).toContain('Business processes (2)');
    expect(html).toContain('aria-label="Business processes"');
    expect(html).toContain('role="tabpanel"');
  });

  it('falls back to the default view when the feature is off', () => {
    const html = page('business', true, { processes: null });
    expect(html).toContain('data-view="graph"');
    expect(html).not.toContain('Business processes (');
  });
});

describe('<ArchitectureMapPage> loading', () => {
  it('shows the lists as skeletons before the first fetch settles, and no admin affordance past the loading gate', () => {
    orgHost().writeQuery({ view: 'list' });
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <ArchitectureMapPage slug="acme" isAdmin={false} />
      </QueryClientProvider>,
    );
    orgHost().writeQuery({ view: undefined });
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('data-testid="architecture-list"');
    expect(html).not.toContain('Upload document');
  });
});
