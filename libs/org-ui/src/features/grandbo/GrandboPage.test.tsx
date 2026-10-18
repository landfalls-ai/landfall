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
//
// specs/20261018-ui-overhaul (T072, T073): one toolbar row, four views (the
// Architecture view moved to its own page), no in-page title, a map whose key is a
// popover, a list with one line a thought. Download and Connect sit in the "Use
// elsewhere" menu, which a string render shows closed.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { configureOrgUi, orgHost } from '../../host';
import type { GrandboEntry } from '../../api';
import { GrandboPage, SECOND_BRAIN_INFO, SECOND_BRAIN_VIEWS, SecondBrainTitleInfo, ThoughtRow, isLegacyArchitectureView, leaveLegacyArchitectureView, statusTone, viewFromQuery, viewQueryPatch, wikiHrefForThought } from './GrandboPage';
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
  it('is Map, List, Wiki, Improvements, in that order (the Architecture view is its own page now)', () => {
    expect(SECOND_BRAIN_VIEWS.map((v) => v.label)).toEqual(['Map', 'List', 'Wiki', 'Improvements']);
  });

  it('an address picks the view; anything else is the fallback', () => {
    expect(viewFromQuery('list')).toBe('list');
    expect(viewFromQuery('wiki')).toBe('wiki');
    expect(viewFromQuery('improvements')).toBe('improvements');
    expect(viewFromQuery(undefined)).toBe('map');
    expect(viewFromQuery('nonsense')).toBe('map');
    // A phone opens the list, so the fallback is the caller's to choose.
    expect(viewFromQuery(undefined, 'list')).toBe('list');
    expect(viewFromQuery('map', 'list')).toBe('map');
  });

  it('the old architecture view is told apart, so it can be sent to its page', () => {
    expect(isLegacyArchitectureView('architecture')).toBe(true);
    expect(isLegacyArchitectureView('map')).toBe(false);
    expect(isLegacyArchitectureView(undefined)).toBe(false);
    // It is not a view of this page any more.
    expect(viewFromQuery('architecture')).toBe('map');
  });
});

describe('GrandboPage', () => {
  it('has no title of its own: the shell names the page, and the views share one toolbar row', () => {
    const html = page();
    expect(html).not.toContain('<h1');
    expect(html).not.toContain('Institutional memory');
    expect(html).not.toContain('What this organization has learned across past incidents');
    expect(html).not.toContain('class="card"');
    expect(html).toContain('aria-label="How to show the second brain"');
    // The four views, as links, the current one marked.
    const views = [...html.matchAll(/<a href="[^"]*" class="ds-tab( ds-tab--active)?"[^>]*><span class="ds-tab-label"[^>]*>([^<]*)</g)].map((m) => `${m[2]}${m[1] ? '*' : ''}`);
    expect(views).toEqual(['Map*', 'List', 'Wiki', 'Improvements']);
    expect(html).toContain('href="/?org=1&amp;slug=acme&amp;tab=grandbo&amp;view=improvements"');
    // SkeletonLines renders aria-hidden bars: the map is not drawn from stale or empty content.
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('Mind map centred');
  });

  it('the page title carries the description as an InfoTip', () => {
    const html = renderToStaticMarkup(<SecondBrainTitleInfo />);
    expect(html).toContain('aria-label="About the Company second brain"');
    expect(SECOND_BRAIN_INFO).toBe('What the organization learned from resolved incidents.');
  });

  it('with nothing learned yet says it fills in by itself', () => {
    const html = page({}, (c) => c.setQueryData(['grandbo', 'acme'], { entries: [], canAdminister: false }));
    expect(html).toContain('Nothing learned yet.');
    expect(html).toContain('This fills in by itself as incidents are resolved.');
  });

  it('the map is full width with its key behind a Legend button, and no instruction column', () => {
    const html = page({}, withEntries());
    expect(html).toContain('Mind map centred on Second brain');
    // The permanent "How to read this" panel is gone; the key is a popover, closed until asked for.
    expect(html).not.toContain('How to read this');
    expect(html).not.toContain('Click a branch to go deeper');
    expect(html).toMatch(/>Legend<\/button>/);
    // Nothing is selected, so there is no detail panel.
    expect(html).not.toContain('class="sb-panel"');
    expect(html).not.toContain('sb-layout--open');
    // Services holds three thoughts in the fixtures; one is retired.
    expect(html).toContain('aria-label="Services: 2 thoughts"');
  });

  it('a thought opened by a link shows its why panel beside the map', () => {
    const html = page({ thought: POOL.id }, (c) => {
      withEntries(true)(c);
      c.setQueryData(['grandbo-entry', 'acme', POOL.id], POOL_DETAIL);
    });
    expect(html).toContain('aria-label="The selected thought"');
    expect(html).toContain('sb-layout sb-layout--open');
    expect(html).toContain('aria-label="Close the selected thought"');
    expect(html).toContain(`<h2 class="sb-why-title">${POOL.title}</h2>`);
    expect(html).toContain('Why the brain believes this');
    expect(html).toContain(POOL_DETAIL.reasoning as string);
    expect(html).toContain(`Mind map centred on ${POOL.title}`);
    // An administrator gets the actions.
    expect(html).toContain('>Retire<');
  });

  it('the list is one line a thought: title, how far to trust it, how many incidents', () => {
    const html = page({ view: 'list' }, withEntries());
    expect(html).toMatch(/aria-current="page"[^>]*><span class="ds-tab-label"[^>]*>List</);
    expect((html.match(/data-testid="thought-row"/g) ?? []).length).toBe(6);
    expect(html).toContain('>Established<');
    expect(html).toContain('>Seedling<');
    expect(html).toContain('3 incidents');
    expect(html).toContain('added by hand');
    expect((html.match(/>contested</g) ?? []).length).toBe(1);
    // The summary and the wiki link wait inside an open row.
    expect(html).not.toContain('>Open wiki page<');
    expect(html).not.toContain('sb-row-summary');
    // A thought filed under its incident is headed by that incident's name, never its machine key or a raw id.
    expect(html).toContain('<span class="ds-label sb-group-label">ACME-44</span>');
    expect(html).not.toContain('From an incident');
    expect(html).toContain(FROM_INCIDENT.title);
    expect(html).not.toContain(FROM_INCIDENT.subjectKey);
    expect(html).not.toMatch(/sb-group-label">[^<]*[0-9a-f]{8}-[0-9a-f]{4}-/i);
    // Retired thoughts are hidden until asked for (in the filter), and the filter button shows nothing is on.
    expect(html).not.toContain(OLD_CANARY.title);
    expect(html).toMatch(/>Filter<\/button>/);
    expect(html).not.toContain('Mind map centred');
  });

  it('in the list, the thought an address names is open, with its summary, wiki link and why panel under the row', () => {
    const html = page({ view: 'list', thought: CANARY.id }, (c) => {
      withEntries()(c);
      c.setQueryData(['grandbo-entry', 'acme', CANARY.id], { entry: CANARY, reasoning: 'r', evidence: [], history: [], links: [], citations: [] });
    });
    expect(html).toContain('sb-row sb-row--open');
    expect(html).toMatch(/aria-expanded="true"><span class="sb-row-title">The canary gate only checks global 5xx<\/span>/);
    expect(html).toContain('<p class="sb-row-summary">');
    expect(html).toContain('>Open wiki page<');
    // The row above already shows the claim, so the panel does not repeat it.
    expect(html).not.toContain('sb-why-title');
  });

  it('the old Architecture view address leads to the Architecture page instead of a view', () => {
    const html = page({ view: 'architecture' }, (c) => c.setQueryData(['architecture-picture', 'acme'], PICTURE));
    expect(html).toContain('href="/?org=1&amp;slug=acme&amp;tab=architecture"');
    expect(html).toContain('Open the Architecture page');
    expect(html).not.toContain('Architecture picture:');
    expect(html).not.toContain('aria-label="How to show the second brain"');
  });

  it('keeps the open thought in the address on the map and the list, and drops it on the Wiki and Improvements', () => {
    expect(viewQueryPatch('map', 't1')).toMatchObject({ view: 'map', thought: 't1', page: undefined, entry: undefined, incident: undefined });
    expect(viewQueryPatch('list', 't1').thought).toBe('t1');
    expect(viewQueryPatch('list', null).thought).toBeUndefined();
    expect(viewQueryPatch('wiki', 't1')).toEqual({ view: 'wiki', thought: undefined });
    expect(viewQueryPatch('improvements', 't1')).toMatchObject({ view: 'improvements', thought: undefined, page: undefined });
  });

  it('the hop to the Architecture page replaces the old address, so Back does not return to it', () => {
    const base = orgHost();
    const navigate = jest.fn();
    configureOrgUi({ ...base, navigate });
    try {
      leaveLegacyArchitectureView('acme');
    } finally {
      configureOrgUi(base);
    }
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('/?org=1&slug=acme&tab=architecture', { replace: true });
  });

  it('the Improvements view is a table by priority, in the same toolbar', () => {
    const html = page({ view: 'improvements' }, (c) => c.setQueryData(['improvements', 'acme', 'open'], IMPROVEMENTS));
    expect(html).toMatch(/aria-current="page"[^>]*><span class="ds-tab-label"[^>]*>Improvements</);
    expect((html.match(/class="ds-table-row"/g) ?? []).length).toBe(4);
    expect(html).toContain('never applies a change');
  });

  it('the Wiki view shows the page its address names, with its own controls in the same toolbar', () => {
    const html = page({ view: 'wiki', page: P_POOL }, (c) => {
      withEntries(true)(c);
      c.setQueryData(['vault-tree', 'acme'], VAULT_TREE);
      c.setQueryData(['vault-page', 'acme', P_POOL], POOL_PAGE);
    });
    expect(html).toMatch(/aria-current="page"[^>]*><span class="ds-tab-label"[^>]*>Wiki</);
    expect(html).toContain('data-testid="wiki-view"');
    expect(html).toContain(`data-path="${P_POOL}"`);
    expect(html).toContain('>Why panel</button>');
    // Find a page and Links are in the page's toolbar, before the wiki's own box.
    expect(html.indexOf('Find a page')).toBeLessThan(html.indexOf('data-testid="wiki-view"'));
    expect(html).toMatch(/>Links<\/button>/);
    // Search, the maturity filter and "Add context" belong to thoughts, not to this view.
    expect(html).not.toContain('aria-label="Search the second brain"');
    expect(html).not.toContain('Add context');
    expect(html).not.toContain('Mind map centred');
  });

  it('the Wiki view does not wait for the thoughts to load', () => {
    const html = page({ view: 'wiki' }, (c) => c.setQueryData(['vault-tree', 'acme'], VAULT_TREE));
    expect(html).toContain('aria-label="Pages of the wiki"');
  });

  it('every view carries "Use elsewhere" in the toolbar, with nothing said about a download until there has been one', () => {
    for (const view of ['map', 'list', 'wiki', 'improvements'] as const) {
      const html = page({ view }, withEntries());
      expect(html).toMatch(/<button type="button" class="ds-btn ds-btn--outline ds-btn--sm sb-elsewhere" aria-haspopup="menu" aria-expanded="false" aria-label="Use elsewhere"[^>]*>Use elsewhere/);
      // The menu holds Download for Obsidian and Connect; it is closed, and so is the dialog.
      expect(html).not.toContain('vault-download-note');
      expect(html).not.toContain('role="dialog"');
    }
  });

  it('a list row links to the thought\'s wiki page by its entry id, never by its title', () => {
    expect(wikiHrefForThought('acme', POOL)).toBe(`/?org=1&slug=acme&tab=grandbo&view=wiki&entry=${POOL.id}`);
    // Two thoughts with the same title get two different addresses.
    expect(wikiHrefForThought('acme', { ...POOL, id: 'another-entry' })).not.toBe(wikiHrefForThought('acme', POOL));
    expect(wikiHrefForThought('acme', POOL)).not.toContain(encodeURIComponent(POOL.title));
    // The link is inside the open row.
    const html = page({ view: 'list', thought: POOL.id }, (c) => {
      withEntries()(c);
      c.setQueryData(['grandbo-entry', 'acme', POOL.id], POOL_DETAIL);
    });
    expect(html).toContain(`<a class="sb-link sb-row-wiki" href="${wikiHrefForThought('acme', POOL).replace(/&/g, '&amp;')}" aria-label="Open wiki page: ${POOL.title}">Open wiki page</a>`);
    expect((html.match(/>Open wiki page</g) ?? []).length).toBe(1);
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

  it('only an administrator is offered "Add context", as the toolbar\'s one primary action', () => {
    const admin = page({}, withEntries(true));
    expect(admin).toMatch(/<button type="button" class="ds-btn ds-btn--primary ds-btn--sm">Add context<\/button>/);
    expect(page({}, withEntries(false))).not.toContain('Add context');
  });

  it('carries no em dash in what a person reads', () => {
    for (const view of ['map', 'list', 'wiki', 'improvements'] as const) expect(page({ view }, withEntries(true)).replace(/alt="[^"]*"/g, '')).not.toMatch(/[–—]/);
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
