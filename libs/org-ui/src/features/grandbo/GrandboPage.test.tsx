// GrandboPage.test.tsx — was OrgMemoryPanel.test.tsx (feature 054), relocated
// + extended for the Grandbo epic (R6). Jest, renderToStaticMarkup, no jsdom
// (matches this app's convention). `../../api` is mocked so no test reaches
// the network: the page's queries are answered from a seeded QueryClient.
//
// Feature 20261002-second-brain-learning-cycle: the page has four views (Map,
// List, Architecture, Improvements), the list rows say how far to trust each
// thought, and a thought opens its why panel. Clicks cannot be driven here (no
// DOM), so the view and the open thought are set the way a link sets them:
// through the host's query seam. The Playwright spec drives the real clicks.
//
// Feature 20261002-second-brain-vault: a fifth view, the Wiki, and two actions
// in the toolbar (Download for Obsidian, Connect). A thought links to its wiki
// page by title.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { orgHost } from '../../host';
import type { GrandboEntry } from '../../api';
import { GrandboPage, SECOND_BRAIN_VIEWS, ThoughtRow, statusTone, viewFromQuery, wikiHrefForThought } from './GrandboPage';
import { P_POOL, POOL_PAGE, VAULT_TREE } from './wiki/vault.fixtures';
import { CANARY, ENTRIES, FROM_INCIDENT, IMPROVEMENTS, NAT, OLD_CANARY, PICTURE, POOL, POOL_DETAIL } from './learning.fixtures';

jest.mock('../../api', () => ({
  ...jest.requireActual('../../api/vault'),
  getVaultTree: jest.fn().mockResolvedValue({ generatedAt: '', org: { slug: 'acme', name: 'Acme' }, pages: [], links: [] }),
  getVaultPage: jest.fn().mockResolvedValue(undefined),
  downloadVaultArchive: jest.fn(),
  getConnectorStatus: jest.fn().mockResolvedValue('unknown'),
  listVisibleMemoryEntries: jest.fn().mockResolvedValue({ entries: [], canAdminister: false }),
  correctMemoryEntry: jest.fn(),
  deleteMemoryEntry: jest.fn(),
  createMemoryEntry: jest.fn(),
  retireMemoryEntry: jest.fn(),
  getMemoryEntryDetail: jest.fn().mockResolvedValue(undefined),
  getArchitecturePicture: jest.fn().mockResolvedValue({ nodes: [], edges: [] }),
  getArchitectureElementWhy: jest.fn(),
  getArchitectureRelationshipWhy: jest.fn(),
  listImprovements: jest.fn().mockResolvedValue([]),
  updateImprovement: jest.fn(),
}));

function page(query: Record<string, string | undefined> = {}, seed?: (client: QueryClient) => void): string {
  orgHost().writeQuery({ view: undefined, thought: undefined, page: undefined, entry: undefined, incident: undefined, ...query });
  const client = new QueryClient();
  seed?.(client);
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <GrandboPage slug="acme" />
    </QueryClientProvider>,
  );
  orgHost().writeQuery({ view: undefined, thought: undefined, page: undefined, entry: undefined, incident: undefined });
  return html;
}

const withEntries = (canAdminister = false) => (client: QueryClient): void => {
  client.setQueryData(['grandbo', 'acme'], { entries: ENTRIES, canAdminister });
};

describe('statusTone', () => {
  it('maps each status to the right badge tone', () => {
    expect(statusTone('active')).toBe('success');
    expect(statusTone('conflicted')).toBe('danger');
    expect(statusTone('downgraded')).toBe('warning');
    expect(statusTone('deleted')).toBe('neutral');
  });
});

describe('the view toggle', () => {
  it('is Map, List, Wiki, Architecture, Improvements, in that order', () => {
    expect(SECOND_BRAIN_VIEWS.map((v) => v.label)).toEqual(['Map', 'List', 'Wiki', 'Architecture', 'Improvements']);
  });

  it('an address picks the view; anything else is the map', () => {
    expect(viewFromQuery('list')).toBe('list');
    expect(viewFromQuery('wiki')).toBe('wiki');
    expect(viewFromQuery('architecture')).toBe('architecture');
    expect(viewFromQuery('improvements')).toBe('improvements');
    expect(viewFromQuery(undefined)).toBe('map');
    expect(viewFromQuery('nonsense')).toBe('map');
  });
});

describe('GrandboPage', () => {
  it('names the page and shows the five views at once, with a skeleton while thoughts load', () => {
    const html = page();
    expect(html).toContain('<h1 style="margin-top:6px">Company second brain</h1>');
    expect(html).toContain('aria-label="How to show the second brain"');
    expect(html).toMatch(/aria-pressed="true">Map<\/button><button type="button" aria-pressed="false">List<\/button><button type="button" aria-pressed="false">Wiki<\/button><button type="button" aria-pressed="false">Architecture<\/button><button type="button" aria-pressed="false">Improvements<\/button>/);
    // SkeletonLines renders aria-hidden bars: the map is not drawn from stale or empty content.
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('Mind map centred');
  });

  it('with nothing learned yet says it fills in by itself', () => {
    const html = page({}, (c) => c.setQueryData(['grandbo', 'acme'], { entries: [], canAdminister: false }));
    expect(html).toContain('Nothing learned yet. This fills in by itself as incidents are resolved.');
  });

  it('the map leaves retired thoughts off and says how many', () => {
    const html = page({}, withEntries());
    expect(html).toContain('Mind map centred on Second brain');
    expect(html).toContain('1 retired thought is left off the map; the list can show it.');
    // Services holds three thoughts in the fixtures; one is retired.
    expect(html).toContain('aria-label="Services: 2 thoughts"');
  });

  it('a thought opened by a link shows its why panel beside the map', () => {
    const html = page({ thought: POOL.id }, (c) => {
      withEntries(true)(c);
      c.setQueryData(['grandbo-entry', 'acme', POOL.id], POOL_DETAIL);
    });
    expect(html).toContain('aria-label="The selected thought"');
    expect(html).toContain(`<h2 class="sb-why-title">${POOL.title}</h2>`);
    expect(html).toContain('Why the brain believes this');
    expect(html).toContain(POOL_DETAIL.reasoning as string);
    expect(html).toContain(`Mind map centred on ${POOL.title}`);
    // An administrator gets the actions.
    expect(html).toContain('>Retire<');
  });

  it('the list shows each thought with its maturity, lens, incident count and contested mark', () => {
    const html = page({ view: 'list' }, withEntries());
    expect(html).toMatch(/aria-pressed="true">List</);
    expect((html.match(/data-testid="thought-row"/g) ?? []).length).toBe(6);
    expect(html).toContain('>Established<');
    expect(html).toContain('>Seedling<');
    expect(html).toContain('>Stability<');
    expect(html).toContain('3 incidents');
    expect(html).toContain('added by hand');
    expect((html.match(/>contested</g) ?? []).length).toBe(1);
    // A thought filed under its incident is headed by that incident's name, never its machine key.
    expect(html).toContain('>From an incident: ACME-44</span>');
    expect(html).toContain(FROM_INCIDENT.title);
    expect(html).not.toContain(FROM_INCIDENT.subjectKey);
    expect(html).not.toMatch(/sb-group-label">[^<]*[0-9a-f]{8}-[0-9a-f]{4}-/i);
    // Retired thoughts are hidden until asked for, and the switch says how many there are.
    expect(html).not.toContain(OLD_CANARY.title);
    expect(html).toMatch(/aria-pressed="false">Show retired<span class="sb-chip-count">1<\/span>/);
    expect(html).not.toContain('Mind map centred');
  });

  it('in the list, the thought an address names is open, with its why panel under the row', () => {
    const html = page({ view: 'list', thought: CANARY.id }, (c) => {
      withEntries()(c);
      c.setQueryData(['grandbo-entry', 'acme', CANARY.id], { entry: CANARY, reasoning: 'r', evidence: [], history: [], links: [], citations: [] });
    });
    expect(html).toContain('sb-row sb-row--open');
    expect(html).toMatch(/aria-expanded="true"><b>The canary gate only checks global 5xx<\/b>/);
    // The row above already shows the claim, so the panel does not repeat it.
    expect(html).not.toContain('sb-why-title');
  });

  it('the Architecture view draws the picture', () => {
    const html = page({ view: 'architecture' }, (c) => c.setQueryData(['architecture-picture', 'acme'], PICTURE));
    expect(html).toMatch(/aria-pressed="true">Architecture</);
    expect(html).toContain('Architecture picture: 9 resources and 7 dependencies.');
    // Search and maturity chips belong to thoughts, not to this view.
    expect(html).not.toContain('aria-label="Search the second brain"');
  });

  it('the Improvements view lists what the reviews recommend', () => {
    const html = page({ view: 'improvements' }, (c) => c.setQueryData(['improvements', 'acme', 'open'], IMPROVEMENTS));
    expect(html).toMatch(/aria-pressed="true">Improvements</);
    expect((html.match(/data-testid="improvement"/g) ?? []).length).toBe(4);
    expect(html).toContain('never applies a change');
  });

  it('the Wiki view shows the page its address names, without the thoughts toolbar', () => {
    const html = page({ view: 'wiki', page: P_POOL }, (c) => {
      withEntries(true)(c);
      c.setQueryData(['vault-tree', 'acme'], VAULT_TREE);
      c.setQueryData(['vault-page', 'acme', P_POOL], POOL_PAGE);
    });
    expect(html).toMatch(/aria-pressed="true">Wiki</);
    expect(html).toContain('data-testid="wiki-view"');
    expect(html).toContain(`data-path="${P_POOL}"`);
    expect(html).toContain('>Why panel</button>');
    // Search, maturity chips and "Add context" belong to thoughts, not to this view.
    expect(html).not.toContain('aria-label="Search the second brain"');
    expect(html).not.toContain('Add context');
    expect(html).not.toContain('Mind map centred');
  });

  it('the Wiki view does not wait for the thoughts to load', () => {
    const html = page({ view: 'wiki' }, (c) => c.setQueryData(['vault-tree', 'acme'], VAULT_TREE));
    expect(html).toContain('aria-label="Pages of the wiki"');
  });

  it('every view carries Download for Obsidian and Connect in the toolbar', () => {
    for (const view of ['map', 'list', 'wiki', 'architecture', 'improvements'] as const) {
      const html = page({ view }, withEntries());
      expect(html).toMatch(/<div class="sb-vault-actions"><button type="button" class="ds-btn ds-btn--outline ds-btn--sm"[^>]*>Download for Obsidian<\/button><button type="button" class="ds-btn ds-btn--outline ds-btn--sm" aria-haspopup="dialog"[^>]*>Connect<\/button><\/div>/);
      // Nothing is said about a download until there has been one, and the dialog is closed.
      expect(html).not.toContain('vault-download-note');
      expect(html).not.toContain('role="dialog"');
    }
  });

  it('a list row links to the thought\'s wiki page by its entry id, never by its title', () => {
    const html = page({ view: 'list' }, withEntries());
    expect(wikiHrefForThought('acme', POOL)).toBe(`/?org=1&slug=acme&tab=grandbo&view=wiki&entry=${POOL.id}`);
    // Two thoughts with the same title get two different addresses.
    expect(wikiHrefForThought('acme', { ...POOL, id: 'another-entry' })).not.toBe(wikiHrefForThought('acme', POOL));
    expect(wikiHrefForThought('acme', POOL)).not.toContain(encodeURIComponent(POOL.title));
    expect(html).toContain(`<a class="sb-link sb-row-wiki" href="${wikiHrefForThought('acme', POOL).replace(/&/g, '&amp;')}" aria-label="Open wiki page: ${POOL.title}">Open wiki page</a>`);
    expect((html.match(/>Open wiki page</g) ?? []).length).toBe(6);
  });

  it('beside the map the why panel carries the link; under a list row it does not repeat it', () => {
    const map = page({ thought: POOL.id }, (c) => {
      withEntries()(c);
      c.setQueryData(['grandbo-entry', 'acme', POOL.id], POOL_DETAIL);
    });
    expect(map).toContain(`<a class="sb-link sb-why-wiki" href="${wikiHrefForThought('acme', POOL).replace(/&/g, '&amp;')}">Open wiki page</a>`);
    const list = page({ view: 'list', thought: POOL.id }, (c) => {
      withEntries()(c);
      c.setQueryData(['grandbo-entry', 'acme', POOL.id], POOL_DETAIL);
    });
    expect(list).not.toContain('sb-why-wiki');
  });

  it('only an administrator is offered "Add context"', () => {
    expect(page({}, withEntries(true))).toContain('Add context');
    expect(page({}, withEntries(false))).not.toContain('Add context');
  });

  it('carries no em dash in what a person reads', () => {
    for (const view of ['map', 'list', 'wiki'] as const) expect(page({ view }, withEntries(true)).replace(/alt="[^"]*"/g, '')).not.toMatch(/[\u2013\u2014]/);
  });
});

describe('<ThoughtRow>', () => {
  it('a hand-added fact with no learning fields reads as a seedling fact', () => {
    // What a server that predates self-learning sends: the entry and none of the learning fields.
    const bare: GrandboEntry = {
      id: NAT.id,
      subjectType: NAT.subjectType,
      subjectKey: NAT.subjectKey,
      tags: NAT.tags,
      title: NAT.title,
      summary: NAT.summary,
      confidence: NAT.confidence,
      status: NAT.status,
      revision: NAT.revision,
      sourceIncidents: [],
      createdByName: NAT.createdByName,
      createdAt: NAT.createdAt,
      updatedAt: NAT.updatedAt,
    };
    const html = renderToStaticMarkup(<ThoughtRow entry={bare} expanded={false} onToggle={() => undefined} />);
    expect(html).toContain('>Seedling<');
    expect(html).toContain('added by hand');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('>contested<');
  });

  it('a legacy conflicted thought still shows that status', () => {
    const html = renderToStaticMarkup(<ThoughtRow entry={{ ...POOL, status: 'conflicted' }} expanded={false} onToggle={() => undefined} />);
    expect(html).toContain('>conflicted<');
  });
});
