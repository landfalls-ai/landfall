// WikiView.test.tsx: the Wiki view of the Company second brain (feature
// 20261002-second-brain-vault, User Story 3). Jest, renderToStaticMarkup, no
// DOM, like every test in this lib. `../../../api` keeps its real types and
// error class and its three reads are mocked, so no test reaches the network:
// the queries are answered from a seeded QueryClient. Clicks and keys are
// driven by the Playwright spec; here the address is set the way a link sets
// it, through the host's query seam.
//
// specs/20261018-ui-overhaul (T073): one search ("Find a page"), tree titles on one
// line with a tooltip, the links and the local graph folded behind a "Links"
// toggle, no card around the page. Tooltips and InfoTips render closed here.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { VaultPageNotFoundError, type VaultPage, type VaultTree } from '../../../api';
import { orgHost } from '../../../host';
import { PropertiesTable, WikiPageView, fileNote, propertyLabel, readableDate } from './WikiPageView';
import { WikiRail } from './WikiRail';
import { SwitcherList, WikiSwitcher } from './WikiSwitcher';
import { MaturityMark, WikiTree } from './WikiTree';
import { WikiView, wikiHref } from './WikiView';
import { trapTarget } from './Dialog';
import { buildWikiTree, createResolver, switcherResults } from './vaultModel';
import {
  BASE_PAGE,
  BASE_RAW,
  CANVAS_PAGE,
  EMPTY_VAULT_TREE,
  INC_41_PAGE,
  NOT_FOUND_BODY,
  P_BASE,
  P_CANVAS,
  P_CHECKOUT,
  P_INC_41,
  P_INDEX,
  P_POOL,
  P_START,
  POOL_OLD_PATH,
  POOL_PAGE,
  POOL_REDIRECTED,
  START_PAGE,
  VAULT_PAGES,
  VAULT_TREE,
  fixturePage,
} from './vault.fixtures';
import { INC_41, INC_44, POOL } from '../learning.fixtures';

jest.mock('../../../api', () => ({
  ...jest.requireActual('../../../api/vault'),
  getVaultTree: jest.fn().mockResolvedValue({ generatedAt: '', org: { slug: 'acme', name: 'Acme' }, pages: [], links: [] }),
  getVaultPage: jest.fn().mockResolvedValue(undefined),
}));

const resolve = createResolver(VAULT_PAGES);
const hrefFor = (path: string, fragment?: string): string => wikiHref('acme', path, fragment);
/** The same address as it appears in rendered markup. */
const H = (path: string, fragment?: string): string => hrefFor(path, fragment).replace(/&/g, '&amp;');
const ctx = { resolve, hrefFor, onOpen: () => undefined };
const enc = (path: string): string => encodeURIComponent(path);

interface Seed {
  tree?: VaultTree;
  pages?: Record<string, VaultPage>;
  errors?: Record<string, unknown>;
  /** What another view asked for by id, the way its link puts it in the address. */
  query?: { entry?: string; incident?: string };
}

function view(address: string | undefined, seed: Seed = {}, props: { initialSwitcher?: boolean; initialLinks?: boolean } = {}): string {
  orgHost().writeQuery({ view: 'wiki', page: address, entry: seed.query?.entry, incident: seed.query?.incident });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } });
  if (seed.tree) client.setQueryData(['vault-tree', 'acme'], seed.tree);
  for (const [path, page] of Object.entries(seed.pages ?? {})) client.setQueryData(['vault-page', 'acme', path], page);
  for (const [path, error] of Object.entries(seed.errors ?? {})) {
    const key = ['vault-page', 'acme', path];
    client.getQueryCache().build(client, { queryKey: key }).setState({ status: 'error', error: error as Error, fetchStatus: 'idle', data: undefined });
  }
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <WikiView slug="acme" onOpenWhy={() => undefined} onOpenArchitecture={() => undefined} {...props} />
    </QueryClientProvider>,
  );
  orgHost().writeQuery({ view: undefined, page: undefined, entry: undefined, incident: undefined });
  return html;
}

describe('<WikiTree>', () => {
  const tree = (current: string | null = P_POOL, open: string[] = ['lessons']): string =>
    renderToStaticMarkup(
      <WikiTree id="t" model={buildWikiTree(VAULT_PAGES, '')} currentPath={current} openFolders={new Set(open)} onToggleFolder={() => undefined} hrefFor={hrefFor} onOpen={() => undefined} />,
    );

  it('lists the top-level pages first and each folder with its count', () => {
    const html = tree();
    const order = ['Start here', 'index', 'log', 'health', 'AGENTS'].map((t) => html.indexOf(`<span class="wk-tree-title">${t}</span>`));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    for (const [label, count] of [['Lessons', 4], ['Resources', 2], ['Incidents', 2], ['Improvements', 2], ['Notes', 1], ['Views', 3], ['Maps', 1], ['Skills', 5]] as const) {
      expect(html).toContain(`<span class="wk-folder-name">${label}</span><span class="wk-folder-count" aria-label="${count} ${count === 1 ? 'page' : 'pages'}">${count}</span>`);
    }
  });

  it('an open folder shows its pages, a closed one does not, and the current page is marked', () => {
    const html = tree();
    expect(html).toMatch(/aria-expanded="true" aria-controls="t-lessons"/);
    expect(html).toMatch(/<button type="button" class="wk-folder-head" aria-expanded="false"><span class="wk-folder-caret" aria-hidden="true"><\/span><span class="wk-folder-name">Resources/);
    expect(html).not.toContain('>payments-db<');
    expect(html).toContain(`class="wk-tree-page wk-tree-page--current" href="${H(P_POOL)}" aria-current="page"`);
    expect((html.match(/aria-current="page"/g) ?? []).length).toBe(1);
  });

  it('a lesson row carries a small mark for its maturity', () => {
    const html = tree();
    expect(html).toContain('<span class="wk-mark wk-mark--established" role="img" aria-label="Established"');
    expect(html).toContain('aria-label="Growing"');
    expect(html).toContain('aria-label="Seedling"');
    expect(html).toContain('wk-tree-page--retired');
    expect(renderToStaticMarkup(<MaturityMark maturity="nonsense" />)).toBe('');
    expect(renderToStaticMarkup(<MaturityMark />)).toBe('');
    // Only lessons carry one.
    expect((tree(P_POOL, ['lessons', 'resources', 'incidents']).match(/wk-mark /g) ?? []).length).toBe(4);
  });

  it('has no filter box: "Find a page" is the one search', () => {
    const html = tree();
    expect(html).not.toContain('type="search"');
    expect(html).not.toContain('Filter pages');
    expect(html).not.toContain('wk-tree-filter');
  });

  it('keeps each title on one line, the whole title in a tooltip rather than a native title', () => {
    const html = tree();
    expect(html).not.toMatch(/<a [^>]*title=/);
    expect(html).toContain('<span class="wk-tree-title">');
    // The row is the tooltip's trigger.
    expect(html).toMatch(/<a [^>]*data-wiki-path="[^"]*" data-state="closed"/);
  });

  it('every row is a real link to its page', () => {
    const html = tree();
    expect(html).toContain(`href="${H(P_START)}"`);
    expect(hrefFor(P_START)).toBe(`/?org=1&slug=acme&tab=grandbo&view=wiki&page=${enc(P_START)}`);
    expect(hrefFor(P_INC_41, '^ev-18')).toBe(`/?org=1&slug=acme&tab=grandbo&view=wiki&page=${enc(`${P_INC_41}#^ev-18`)}`);
  });
});

describe('<WikiPageView>', () => {
  const pageHtml = (page: VaultPage, over: Partial<Parameters<typeof WikiPageView>[0]> = {}): string =>
    renderToStaticMarkup(<WikiPageView slug="acme" path={page.path} page={page} ctx={ctx} onOpenWhy={() => undefined} onOpenArchitecture={() => undefined} {...over} />);

  it('shows the title, the kind and the path, then the properties, then the body', () => {
    const html = pageHtml(POOL_PAGE);
    expect(html).toContain('<span class="ds-label wk-page-kind">Lesson</span>');
    expect(html).toContain(`<h2 class="wk-title" tabindex="-1">${POOL.title}</h2>`);
    expect(html).toContain(`<span class="wk-page-path">${P_POOL}</span>`);
    expect(html.indexOf('wiki-properties')).toBeLessThan(html.indexOf('wiki-body'));
    // The title is drawn once: the body's own first heading repeats it and is dropped.
    expect((html.match(new RegExp(`>${POOL.title}<`, 'g')) ?? []).length).toBe(1);
    expect(html).toContain('<h3 id="wk-h-evidence" class="wk-h">Evidence</h3>');
  });

  it('properties: a wiki link is a link, a list is chips, a checkbox is yes or no, a date is readable', () => {
    const html = renderToStaticMarkup(<PropertiesTable properties={POOL_PAGE.properties} ctx={{ ...ctx, currentPath: P_POOL }} />);
    expect(html).toContain('<caption class="wk-props-caption">Properties</caption>');
    expect(html).toContain(`<th scope="row" title="resource">Resource</th><td><a class="wk-link" href="${H(P_CHECKOUT)}" data-wiki-path="${P_CHECKOUT}">checkout-api</a></td>`);
    expect(html).toContain(`<th scope="row" title="incidents">Incidents</th><td><ul class="wk-chips"><li class="wk-chip"><a class="wk-link" href="${H(P_INC_41)}"`);
    expect(html).toContain('<li class="wk-chip">lesson/stability</li><li class="wk-chip">maturity/established</li>');
    expect(html).toContain('<th scope="row" title="contested">Contested</th><td>No</td>');
    expect(html).toContain('<th scope="row" title="incident_count">Incident count</th><td>3</td>');
    expect(html).toMatch(/<th scope="row" title="last_confirmed">Last confirmed<\/th><td><time dateTime="2026-09-28">[^<]*28[^<]*2026<\/time><\/td>/);
    expect(html).toContain('<a class="sb-link" href="https://app.landfalls.ai/?org=1&amp;slug=acme&amp;tab=grandbo&amp;view=list" target="_blank" rel="noopener noreferrer">Open in Landfall</a>');
    // The title is the heading already, and an internal id is never shown.
    expect(html).not.toContain('title="title"');
    expect(renderToStaticMarkup(<PropertiesTable properties={{ title: 'x', landfall_id: '019fb74a-aaaa-7f40-92ca-d30af26ff701' }} ctx={{ ...ctx, currentPath: P_POOL }} />)).toBe('');
    expect(renderToStaticMarkup(<PropertiesTable properties={{ used_by: [], assumed: true }} ctx={{ ...ctx, currentPath: P_POOL }} />)).toContain('<span class="wk-prop-none">None</span>');
  });

  it('a property value is text: markup and schemes in it are never live', () => {
    const html = renderToStaticMarkup(
      <PropertiesTable
        properties={{ owner: '<img src=x onerror=alert(1)>', tracker: 'javascript:alert(1)', lesson: '[[javascript:alert(1)|click]]', tags: ['<script>x</script>'] }}
        ctx={{ ...ctx, currentPath: P_POOL }}
      />,
    );
    expect(html).not.toMatch(/<img|<script|href="javascript/i);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('<td>javascript:alert(1)</td>');
    expect(html).toContain('wk-link--missing');
  });

  it('readable dates do not slip a day with the time zone, and labels read as words', () => {
    expect(readableDate('2026-09-12', 'en-GB')).toBe('12 Sept 2026');
    expect(readableDate('2026-01-01', 'en-US')).toBe('Jan 1, 2026');
    expect(readableDate('not a date')).toBeNull();
    expect(readableDate('2026-13-45')).toBeNull();
    expect(propertyLabel('last_confirmed')).toBe('Last confirmed');
    expect(propertyLabel('landfall_url')).toBe('Landfall URL');
  });

  it('a lesson page offers its why panel; an incident page links to the incident', () => {
    expect(pageHtml(POOL_PAGE)).toMatch(/<button type="button" class="ds-btn ds-btn--outline ds-btn--sm"[^>]*>Why panel<\/button>/);
    expect(pageHtml(POOL_PAGE, { onOpenWhy: undefined })).not.toContain('Why panel');
    const incident = pageHtml(INC_41_PAGE);
    expect(incident).not.toContain('Why panel');
    expect(incident).toContain(`href="/?warroom=1&amp;slug=acme&amp;incident=${INC_41_PAGE.incidentId}"`);
    expect(incident).toContain('>Open the incident</a>');
    expect(pageHtml(START_PAGE)).not.toContain('sb-actions');
  });

  it('the evidence block the address names is the marked target', () => {
    const html = pageHtml(INC_41_PAGE, { fragment: '^ev-18' });
    expect(html).toContain('<blockquote class="wk-quote wk-callout wk-callout--quote" id="wk-b-ev-18" data-target="true">');
    expect(html).not.toContain('^ev-18');
  });

  it('a page opened from an earlier title says so, quietly', () => {
    const html = pageHtml(POOL_REDIRECTED, { path: POOL_OLD_PATH });
    expect(html).toContain('<p class="wk-redirect" data-testid="wiki-redirect">Opened from an earlier title: A pool of zero crash-loops checkout</p>');
    expect(pageHtml(POOL_PAGE)).not.toContain('wiki-redirect');
  });

  it('a path that is not there says "No such page" and offers the nearest matches', () => {
    const html = renderToStaticMarkup(<WikiPageView slug="acme" path="lessons/A pool.md" error={new VaultPageNotFoundError(NOT_FOUND_BODY.message, NOT_FOUND_BODY.nearest)} ctx={ctx} />);
    expect(html).toContain('data-state="missing"');
    expect(html).toContain('<h2 class="wk-title" tabindex="-1">No such page</h2>');
    expect(html).toContain('<span class="wk-page-path">lessons/A pool.md</span>');
    expect(html).toContain(`<a class="sb-link" href="${H(P_POOL)}" data-wiki-path="${P_POOL}">${POOL.title}</a>`);
    expect(html).toContain('>checkout-api</a>');
    // With nothing near, it still says so.
    const bare = renderToStaticMarkup(<WikiPageView slug="acme" path="x.md" error={new VaultPageNotFoundError('No such page', [])} ctx={ctx} />);
    expect(bare).toContain('No such page');
    expect(bare).not.toContain('The nearest pages');
  });

  it('any other failure is a humanized notice, and loading is a skeleton', () => {
    const failed = renderToStaticMarkup(<WikiPageView slug="acme" path={P_POOL} error={new Error('forbidden')} ctx={ctx} />);
    expect(failed).toContain('data-state="failed"');
    expect(failed).toContain('You do not have access to this.');
    const loading = renderToStaticMarkup(<WikiPageView slug="acme" path={P_POOL} isLoading ctx={ctx} />);
    expect(loading).toContain('aria-busy="true"');
    expect(loading).not.toContain('wk-title');
  });

  it('a file that is not Markdown says what it is for in Obsidian and shows its text', () => {
    const base = pageHtml(BASE_PAGE);
    expect(base).toContain('<span class="ds-label wk-page-kind">Table view</span>');
    expect(base).toContain('This file is a table view for Obsidian.');
    expect(base).toContain(`<pre class="wk-raw"><code>${BASE_RAW.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')}</code></pre>`);
    expect(base).not.toContain('wiki-properties');
    const canvas = pageHtml(CANVAS_PAGE);
    expect(canvas).toContain('This file is a canvas for Obsidian');
    expect(canvas).toContain('>Open the Architecture page</a>');
    expect(canvas).toContain('href="/?org=1&amp;slug=acme&amp;tab=architecture"');
    expect(canvas).toContain('The Architecture page shows the same picture.');
    expect(canvas).toContain('&quot;fromNode&quot;: &quot;checkout-api&quot;');
    expect(fileNote('.obsidian/types.json').note).toContain('the type of each property');
    expect(fileNote('x.bin').name).toBe('File');
    // Raw text is text, whatever it holds.
    expect(pageHtml({ ...BASE_PAGE, raw: '<script>alert(1)</script>' })).toContain('<code>&lt;script&gt;alert(1)&lt;/script&gt;</code>');
  });
});

describe('<WikiRail>', () => {
  const rail = (page: VaultPage | undefined, tree: Pick<VaultTree, 'pages' | 'links'> = VAULT_TREE, isLoading = false): string =>
    renderToStaticMarkup(<WikiRail tree={tree} path={page?.path ?? P_POOL} title={page?.title ?? POOL.title} page={page} isLoading={isLoading} resolve={resolve} hrefFor={hrefFor} onOpen={() => undefined} />);

  it('"Linked from" lists each page that links here with the line that carries the link', () => {
    const html = rail(POOL_PAGE);
    const linked = html.slice(html.indexOf('aria-label="Linked from"'), html.indexOf('aria-label="Links to"'));
    expect((linked.match(/<li>/g) ?? []).length).toBe(7);
    expect(linked).toContain(`<a class="sb-link" href="${H(P_INDEX)}" data-wiki-path="${P_INDEX}">index</a><span class="wk-rail-context">${POOL.title}: ${POOL.summary}</span>`);
    expect(linked).toContain('<span class="wk-rail-context">[2026-09-28] refined | A connection pool of zero crash-loops checkout-api</span>');
    expect(linked).toContain('<span class="wk-rail-context">Refined A connection pool of zero crash-loops checkout-api</span>');
    // The context is one plain line: no Markdown marks, no wiki-link brackets.
    expect(linked).not.toMatch(/\[\[|\*\*/);
  });

  it('"Links to" lists what the page links to, with each one\'s kind', () => {
    const html = rail(POOL_PAGE);
    const out = html.slice(html.indexOf('aria-label="Links to"'), html.indexOf('aria-label="Local graph"'));
    expect((out.match(/<li>/g) ?? []).length).toBe(5);
    expect(out).toContain(`data-wiki-path="${P_CHECKOUT}">checkout-api</a><span class="wk-rail-kind">Resource</span>`);
    expect(out).toContain('<span class="wk-rail-kind">Incident</span>');
  });

  it('draws the local graph from the tree, before the page itself has arrived', () => {
    const html = rail(undefined, VAULT_TREE, true);
    expect(html).toContain('data-testid="wiki-graph"');
    expect((html.match(/<a class="wk-graph-node/g) ?? []).length).toBe(8);
    expect(html).not.toContain('No page links here yet.');
  });

  it('a page with no links says so in each section', () => {
    const html = rail(BASE_PAGE);
    expect(html).toContain('No page links here yet.');
    expect(html).toContain('This page links to no other page.');
    expect(html).toContain('No other page links to or from this one yet.');
  });

  it('a hostile backlink context is one line of text', () => {
    const html = rail({ ...POOL_PAGE, backlinks: [{ path: P_INDEX, title: 'index', context: '- <img src=x onerror=alert(1)> [x](javascript:alert(1)) [[javascript:alert(1)]]' }] });
    expect(html).not.toMatch(/<img|href="javascript/i);
    expect(html).toContain('<span class="wk-rail-context">&lt;img src=x onerror=alert(1)&gt; x javascript:alert(1)</span>');
  });
});

describe('the quick switcher', () => {
  const list = (query: string, active = 0): string => renderToStaticMarkup(<SwitcherList results={switcherResults(VAULT_TREE, query)} active={active} query={query} listId="sw" />);

  it('with nothing typed lists where to start and the lessons that changed most recently', () => {
    const html = list('');
    expect(html).toContain('Where to start, and the lessons that changed most recently');
    const rows = [...html.matchAll(/data-wiki-path="([^"]+)"/g)].map((m) => m[1]);
    expect(rows.slice(0, 4)).toEqual([P_START, P_INDEX, 'health.md', P_POOL]);
    expect(html).toContain('<li id="sw-o0" role="option" aria-selected="true" class="wk-switcher-row wk-switcher-row--active"');
    expect((html.match(/aria-selected="true"/g) ?? []).length).toBe(1);
  });

  it('a query filters by title and path, each row with its path and kind', () => {
    const html = list('checkout', 1);
    expect(html).not.toContain('Where to start');
    expect(html).toContain('<span class="wk-switcher-path">resources/checkout-api.md</span><span>Resource</span>');
    expect(html).toContain('<li id="sw-o1" role="option" aria-selected="true"');
    expect(html).toContain('role="listbox" id="sw"');
    expect(list('zzz')).toContain('No page matches. Try part of a title or a folder name.');
  });

  it('the palette is a labelled modal dialog around a combobox', () => {
    const html = renderToStaticMarkup(<WikiSwitcher tree={VAULT_TREE} onOpen={() => undefined} onClose={() => undefined} initialQuery="pool" />);
    expect(html).toMatch(/<div class="ds-modal wk-switcher" role="dialog" aria-modal="true" aria-labelledby="(wk-switcher-title-[^"]+)" tabindex="-1"><h2 class="wk-switcher-heading" id="\1">Find a page<\/h2>/);
    expect(html).toMatch(/role="combobox" aria-expanded="true" aria-controls="(wk-switcher-list-[^"]+)" aria-activedescendant="\1-o0" aria-autocomplete="list"/);
    expect(html).toContain('value="pool"');
    expect(html).toContain('Arrow keys to move. Enter to open. Escape to close.');
  });

  it('Tab stays inside a dialog: past the last control it goes to the first, and back', () => {
    expect(trapTarget(3, 2, false)).toBe(0);
    expect(trapTarget(3, 0, true)).toBe(2);
    expect(trapTarget(3, 1, false)).toBeNull();
    expect(trapTarget(3, -1, false)).toBe(0);
    expect(trapTarget(3, -1, true)).toBe(2);
    expect(trapTarget(0, -1, false)).toBeNull();
  });
});

describe('<WikiView>', () => {
  it('opens Start here when the address names no page', () => {
    const html = view(undefined, { tree: VAULT_TREE, pages: { [P_START]: START_PAGE } });
    expect(html).toContain('data-testid="wiki-view"');
    expect(html).toContain(`data-path="${P_START}"`);
    expect(html).toContain('<h2 class="wk-title" tabindex="-1">Start here</h2>');
    expect(html).toContain(`class="wk-tree-page wk-tree-page--current" href="${H(P_START)}" aria-current="page"`);
    // Its bare-name links resolve.
    expect(html).toContain(`data-wiki-path="${P_INDEX}">index</a> lists every page.`);
  });

  it('the page the address names is shown, with its folder open and its search in the toolbar', () => {
    const html = view(P_POOL, { tree: VAULT_TREE, pages: { [P_POOL]: POOL_PAGE } });
    expect(html).toContain(`data-path="${P_POOL}"`);
    expect(html).toContain('aria-label="Pages of the wiki"');
    expect(html).toMatch(/>Find a page<kbd>(Ctrl|Cmd) K<\/kbd><\/button>/);
    // The small print about the copy is an InfoTip, not a line.
    expect(html).toContain('aria-label="About this copy of the wiki"');
    expect(html).not.toContain('The wiki is written by the learning pass');
    // The address also opens the folder the page is in.
    expect(view(P_CHECKOUT, { tree: VAULT_TREE, pages: { [P_CHECKOUT]: fixturePage(P_CHECKOUT) as VaultPage } })).toContain('>payments-db</span>');
  });

  it('what links to and from the page, and its graph, fold behind a Links toggle', () => {
    const closed = view(P_POOL, { tree: VAULT_TREE, pages: { [P_POOL]: POOL_PAGE } });
    expect(closed).toMatch(/aria-pressed="false"[^>]*>Links<\/button>/);
    expect(closed).not.toContain('aria-label="Links of this page"');
    expect(closed).not.toContain('Local graph');
    expect(closed).not.toContain('wk-cols--links');
    const open = view(P_POOL, { tree: VAULT_TREE, pages: { [P_POOL]: POOL_PAGE } }, { initialLinks: true });
    expect(open).toMatch(/aria-pressed="true"[^>]*>Links<\/button>/);
    expect(open).toContain('wk-cols wk-cols--links');
    expect(open).toContain('aria-label="Links of this page"');
    expect(open).toContain(`aria-label="Local graph: ${POOL.title} and 8 linked pages"`);
  });

  it('the page is not a card, and its text is the user\'s content', () => {
    const html = view(P_POOL, { tree: VAULT_TREE, pages: { [P_POOL]: POOL_PAGE } });
    expect(html).toContain('data-testid="wiki-body" data-content="user"');
  });

  it('draws its controls in the page toolbar when given one, outside its own box, and in its own row when not', () => {
    const seed = { tree: VAULT_TREE, pages: { [P_POOL]: POOL_PAGE } };
    orgHost().writeQuery({ view: 'wiki', page: P_POOL });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } });
    client.setQueryData(['vault-tree', 'acme'], seed.tree);
    client.setQueryData(['vault-page', 'acme', P_POOL], POOL_PAGE);
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <WikiView slug="acme" toolbar={(controls) => <div className="the-toolbar">{controls}</div>} />
      </QueryClientProvider>,
    );
    orgHost().writeQuery({ view: undefined, page: undefined });
    expect(html).toContain('<div class="the-toolbar">');
    expect(html.indexOf('Find a page')).toBeLessThan(html.indexOf('data-testid="wiki-view"'));
    expect(view(P_POOL, seed)).toContain('<div class="wk-controls">');
  });

  it('a block in the address is the target on the page', () => {
    const html = view(`${P_INC_41}#^ev-23`, { tree: VAULT_TREE, pages: { [P_INC_41]: INC_41_PAGE } });
    expect(html).toContain('id="wk-b-ev-23" data-target="true"');
    expect(html).not.toContain('id="wk-b-ev-18" data-target');
  });

  it('an earlier title shows the page it became, marked current in the tree', () => {
    const html = view(POOL_OLD_PATH, { tree: VAULT_TREE, pages: { [POOL_OLD_PATH]: POOL_REDIRECTED } });
    expect(html).toContain('Opened from an earlier title: A pool of zero crash-loops checkout');
    expect(html).toContain(`class="wk-tree-page wk-tree-page--current" href="${H(P_POOL)}"`);
  });

  it('a page that is not there keeps the tree and says "No such page" with the nearest matches', () => {
    const html = view('lessons/A pool.md', { tree: VAULT_TREE, errors: { 'lessons/A pool.md': new VaultPageNotFoundError('No such page', NOT_FOUND_BODY.nearest) } });
    expect(html).toContain('No such page');
    expect(html).toContain('The nearest pages:');
    expect(html).toContain('aria-label="Pages of the wiki"');
    expect(html).not.toContain('aria-current="page"');
  });

  it('a file that is not Markdown is shown as text, from the same view', () => {
    const html = view(P_BASE, { tree: VAULT_TREE, pages: { [P_BASE]: BASE_PAGE } });
    expect(html).toContain('This file is a table view for Obsidian.');
    expect(view(P_CANVAS, { tree: VAULT_TREE, pages: { [P_CANVAS]: CANVAS_PAGE } })).toContain('>Open the Architecture page</a>');
  });

  it('while the tree loads both columns are skeletons, and nothing is drawn from a page that arrived first', () => {
    const html = view(P_POOL, { pages: { [P_POOL]: POOL_PAGE } });
    expect(html).toContain('<div class="wk-tree" aria-busy="true">');
    expect(html).toContain('<article class="wk-page" aria-busy="true"');
    expect(html).not.toContain('wk-link--missing');
    expect(html).toContain('disabled="" aria-keyshortcuts');
  });

  it('a brain with nothing learned yet still opens Start here, and says where lessons will appear', () => {
    const html = view(undefined, { tree: EMPTY_VAULT_TREE, pages: { [P_START]: START_PAGE } });
    expect(html).toContain('<h2 class="wk-title" tabindex="-1">Start here</h2>');
    expect(html).toContain('<span class="wk-folder-name">Lessons</span><span class="wk-folder-count" aria-label="0 pages">0</span>');
    expect(html).toContain('<span class="wk-folder-name">Skills</span>');
    // The Lessons folder starts open, so its empty line shows.
    expect(html).toContain('Nothing here yet.');
  });

  describe('asked for a lesson or an incident by id (entry=, incident=)', () => {
    it('opens the lesson page of that memory entry', () => {
      const html = view(undefined, { tree: VAULT_TREE, pages: { [P_POOL]: POOL_PAGE }, query: { entry: POOL.id } });
      expect(html).toContain(`<h2 class="wk-title" tabindex="-1">${POOL.title}</h2>`);
      expect(html).toContain(`class="wk-tree-page wk-tree-page--current" href="${H(P_POOL)}"`);
      expect(html).not.toContain('data-state="missing"');
    });

    it('opens the right one of two lessons that share a title', () => {
      // The retired lesson keeps the plain name; the one learned again later is "(2)". Same title on both.
      const second = P_POOL.replace(/\.md$/, ' (2).md');
      const again = 'entry-learned-again';
      const tree: VaultTree = {
        ...VAULT_TREE,
        pages: [
          ...VAULT_TREE.pages.map((p) => (p.path === P_POOL ? { ...p, maturity: 'retired', status: 'retired' } : p)),
          { path: second, title: POOL.title, kind: 'lesson', folder: 'lessons', summary: 'Learned again.', maturity: 'seedling', lens: 'stability', status: 'active', entryId: again },
        ],
      };
      const pages = { [P_POOL]: POOL_PAGE, [second]: { ...POOL_PAGE, path: second, markdown: 'The lesson as it was learned again.', entryId: again } };
      const newer = view(undefined, { tree, pages, query: { entry: again } });
      expect(newer).toContain(`data-path="${second}"`);
      expect(newer).toContain('The lesson as it was learned again.');
      const older = view(undefined, { tree, pages, query: { entry: POOL.id } });
      expect(older).toContain(`data-path="${P_POOL}"`);
      expect(older).not.toContain('The lesson as it was learned again.');
    });

    it('opens the page of that incident', () => {
      const html = view(undefined, { tree: VAULT_TREE, pages: { [P_INC_41]: INC_41_PAGE }, query: { incident: INC_41.incidentId } });
      expect(html).toContain(`data-path="${P_INC_41}"`);
      expect(html).toContain('<h2 class="wk-title" tabindex="-1">ACME-41 Checkout 5xx after a config change</h2>');
      expect(html).not.toContain('data-state="missing"');
    });

    it('says so when the wiki has no page for it, and opens no other page in its place', () => {
      const incident = view(undefined, { tree: VAULT_TREE, pages: { [P_START]: START_PAGE }, query: { incident: INC_44.incidentId } });
      expect(incident).toContain('data-state="missing" data-missing="incident"');
      expect(incident).toContain('<h2 class="wk-title" tabindex="-1">This incident is not in the wiki</h2>');
      expect(incident).toContain('An incident gets a page once its learning review is complete.');
      // Not Start here, and nothing marked current: the tree is still there to choose from.
      expect(incident).not.toContain('<h2 class="wk-title" tabindex="-1">Start here</h2>');
      expect(incident).not.toContain('aria-current="page"');
      expect(incident).toContain('aria-label="Pages of the wiki"');
      const lesson = view(undefined, { tree: VAULT_TREE, pages: { [P_START]: START_PAGE }, query: { entry: 'no-such-entry' } });
      expect(lesson).toContain('data-state="missing" data-missing="entry"');
      expect(lesson).toContain('This lesson is not in the wiki');
    });

    it('waits for the tree before saying anything, and a page in the address wins', () => {
      const loading = view(undefined, { query: { incident: INC_41.incidentId } });
      expect(loading).toContain('<article class="wk-page" aria-busy="true"');
      expect(loading).not.toContain('data-state="missing"');
      const both = view(P_POOL, { tree: VAULT_TREE, pages: { [P_POOL]: POOL_PAGE, [P_INC_41]: INC_41_PAGE }, query: { incident: INC_41.incidentId } });
      expect(both).toContain(`data-path="${P_POOL}"`);
    });
  });

  it('a tree that cannot be loaded is one plain notice', () => {
    orgHost().writeQuery({ view: 'wiki', page: undefined });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } });
    client.getQueryCache().build(client, { queryKey: ['vault-tree', 'acme'] }).setState({ status: 'error', error: new Error('forbidden'), fetchStatus: 'idle', data: undefined });
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <WikiView slug="acme" />
      </QueryClientProvider>,
    );
    expect(html).toContain('data-state="failed"');
    expect(html).toContain('You do not have access to this.');
    expect(html).not.toContain('wk-cols');
  });

  it('the quick switcher opens over the view', () => {
    const html = view(P_POOL, { tree: VAULT_TREE, pages: { [P_POOL]: POOL_PAGE } }, { initialSwitcher: true });
    expect(html).toContain('role="dialog" aria-modal="true"');
    expect(html).toContain('Where to start, and the lessons that changed most recently');
  });

  it('carries no em dash, arrow or ellipsis in what a person reads', () => {
    for (const [address, page] of [[P_POOL, POOL_PAGE], [P_INC_41, INC_41_PAGE], [P_BASE, BASE_PAGE]] as const) {
      const html = view(address, { tree: VAULT_TREE, pages: { [address]: page } }, { initialSwitcher: true });
      // The graph shortens a long title the way the map does; that mark is the one exception.
      expect(html.replace(/<text[^>]*>[^<]*<\/text>/g, '')).not.toMatch(/[\u2013\u2014\u2026\u2190-\u21FF]/);
    }
  });
});
