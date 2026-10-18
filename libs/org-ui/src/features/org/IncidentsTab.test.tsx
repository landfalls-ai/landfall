// IncidentsTab.test.tsx: the Incidents list, server-rendered with the query
// cache seeded (the same way the other org pages are tested): no network, no
// jsdom. specs/20261018-ui-overhaul (T052, FR-020, FR-021).
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Incident } from '../../api';
import { orgHost } from '../../host';
import { IncidentsTab } from './IncidentsTab';
import { incidentsQueryKey, type IncidentFilter } from './incidentListModel';

const SLUG = 'acme';
const HOUR = 3_600_000;

function incident(over: Partial<Incident> & { id: string }): Incident {
  return {
    createdAt: new Date(Date.now() - 3 * HOUR).toISOString(),
    title: 'Checkout errors',
    status: 'open',
    severity: 'sev2',
    category: null,
    categoryConfirmed: false,
    ...over,
  };
}

/** Renders the tab as an address that names `filter` and `q` would open it, with that view's page seeded. */
function render(
  items: Incident[],
  opts: { filter?: IncidentFilter; q?: string; nextCursor?: string | null } = {},
): string {
  orgHost().writeQuery({
    filter: opts.filter === 'open' ? undefined : opts.filter,
    q: opts.q || undefined,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(incidentsQueryKey(SLUG, opts.filter ?? 'open', opts.q ?? ''), {
    pages: [{ items, nextCursor: opts.nextCursor ?? null }],
    pageParams: [undefined],
  });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <IncidentsTab slug={SLUG} isAdmin={false} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  orgHost().writeQuery({ filter: undefined, q: undefined });
});

describe('<IncidentsTab> rows', () => {
  it('is a table of severity, title, status, age, category and source, one row per incident', () => {
    const html = render([incident({ id: 'a' }), incident({ id: 'b', title: 'Search latency' })]);
    expect(html).toContain('class="ds-table"');
    for (const header of ['Title', 'Severity', 'Status', 'Age', 'Category', 'Source']) {
      expect(html).toMatch(new RegExp(`<th[^>]*scope="col"[^>]*>${header}</th>`));
    }
    expect((html.match(/<tr class="ds-table-row/g) ?? []).length).toBe(2);
  });

  it("keeps the title as the link into the war room, with today's address", () => {
    const html = render([incident({ id: 'inc-7', title: 'Checkout errors' })]);
    expect(html).toMatch(
      /<a class="od-inc-link" href="\/\?warroom=1&amp;slug=acme&amp;incident=inc-7"[^>]*>Checkout errors<\/a>/,
    );
  });

  it('shows severity as a toned badge, SEV1 to SEV4, and a muted dash when there is none', () => {
    const html = render([
      incident({ id: '1', severity: 'sev1' }),
      incident({ id: '2', severity: 'sev2' }),
      incident({ id: '3', severity: 'sev3' }),
      incident({ id: '4', severity: 'sev4' }),
      incident({ id: '5', severity: null }),
    ]);
    expect(html).toMatch(/ds-badge--danger[^>]*>SEV1</);
    expect(html).toMatch(/ds-badge--warning[^>]*>SEV2</);
    expect(html).toMatch(/ds-badge ds-badge--sm"[^>]*>SEV3</);
    expect(html).toMatch(/ds-badge--muted[^>]*>SEV4</);
    expect(html).toContain('title="No severity set"');
  });

  it('says the status in words with a dot: open in the default color, resolved green, archived quiet', () => {
    const html = render([
      incident({ id: '1', status: 'open' }),
      incident({ id: '2', status: 'resolved' }),
      incident({ id: '3', status: 'archived' }),
    ]);
    expect(html).toMatch(/od-inc-status--open[^>]*><span class="od-inc-dot"[^>]*><\/span>open</);
    expect(html).toMatch(
      /od-inc-status--resolved[^>]*><span class="od-inc-dot"[^>]*><\/span>resolved</,
    );
    expect(html).toMatch(
      /od-inc-status--archived[^>]*><span class="od-inc-dot"[^>]*><\/span>archived</,
    );
  });

  it('shows a short age, not a date', () => {
    const html = render([
      incident({ id: 'a', createdAt: new Date(Date.now() - 3 * HOUR - 60_000).toISOString() }),
    ]);
    expect(html).toMatch(/<time class="od-inc-age" [dD]ate[tT]ime="[^"]+"[^>]*>3h<\/time>/);
    expect(html).not.toMatch(/\d{1,2}\/\d{1,2}\/\d{4}/);
  });

  it('prints the entity under the title only when it differs from it, without a kind label', () => {
    const html = render([
      incident({
        id: 'a',
        title: 'core-api-db-pool-exhausted',
        alertEntity: { kind: 'service', id: 'core-api' },
      }),
      incident({ id: 'b', title: 'core-api', alertEntity: { kind: 'service', id: 'core-api' } }),
    ]);
    expect((html.match(/class="od-inc-entity"/g) ?? []).length).toBe(1);
    expect(html).toMatch(/class="od-inc-entity"[^>]*title="Service"[^>]*>core-api</);
    expect(html).not.toMatch(/SERVICE|UNKNOWN/);
  });

  it('drops a context line, and a source chip, from the row', () => {
    const html = render([
      incident({
        id: 'a',
        title: 'cloudfront-5xx-high',
        alertContext: 'cloudfront-5xx-high',
        alertSource: 'cloudwatch',
      }),
    ]);
    expect(html).not.toContain('od-row-alert');
    expect((html.match(/cloudfront-5xx-high/g) ?? []).length).toBe(1);
  });

  it('names the source in a short label with the rest in a tooltip, and a dash when there is none', () => {
    const html = render([
      incident({ id: 'a', alertSource: 'alertmanager' }),
      incident({ id: 'b', alertSource: null }),
    ]);
    expect(html).toMatch(/<span class="od-inc-source"[^>]*>Alertmanager<\/span>/);
    expect((html.match(/od-inc-source/g) ?? []).length).toBe(1);
  });

  it('keeps the category (spec 639): a badge for a suggested or confirmed one, a quiet dash for none', () => {
    const html = render([
      incident({ id: '1', category: 'infra', categoryConfirmed: false }),
      incident({ id: '2', category: 'security', categoryConfirmed: true }),
      incident({ id: '3', category: null }),
    ]);
    expect(html).toContain('Suggested: Infrastructure');
    expect(html).toContain('Security');
    expect(html).toMatch(
      /<span class="od-muted" title="Unclassified\.[^"]*" aria-label="Unclassified">–<\/span>/,
    );
    // The unclassified state is not a chip on the row.
    expect(html).not.toMatch(/ds-badge[^>]*>Unclassified</);
  });

  it('hides the least important columns on narrow tables by priority', () => {
    const html = render([incident({ id: 'a' })]);
    const classOf = (header: string): string =>
      new RegExp(`<th[^>]*class="([^"]*)"[^>]*>${header}</th>`).exec(html)?.[1] ?? '';
    expect(classOf('Severity')).toContain('ds-col-p1');
    expect(classOf('Status')).toContain('ds-col-p2');
    expect(classOf('Age')).toContain('ds-col-p2');
    expect(classOf('Category')).toContain('ds-col-p3');
    expect(classOf('Source')).toContain('ds-col-p3');
  });

  it('marks self-monitoring and demo rooms where they are listed', () => {
    const html = render([
      incident({ id: 'a', selfMonitoring: true }),
      incident({ id: 'b', synthetic: true }),
    ]);
    expect(html).toContain('Self-monitoring');
    expect(html).toMatch(/ds-badge--accent[^>]*>Demo</);
  });
});

describe('<IncidentsTab> filters', () => {
  it('opens on Open, with a segmented Open, Closed, All and a search', () => {
    const html = render([incident({ id: 'a' })]);
    expect(html).toContain('ds-tabs--segmented');
    expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>[\s\S]*?Open</);
    expect(html).toMatch(/aria-selected="false"[^>]*>[\s\S]*?Closed</);
    expect(html).toMatch(/aria-selected="false"[^>]*>[\s\S]*?All</);
    expect(html).toContain('placeholder="Search title or number"');
    expect(html).toContain('type="search"');
  });

  it('reads the view and the search from the address, so a reload keeps them', () => {
    const html = render([incident({ id: 'a', status: 'resolved' })], {
      filter: 'closed',
      q: 'checkout',
    });
    expect(html).toMatch(/aria-selected="true"[^>]*>[\s\S]*?Closed</);
    expect(html).toContain('value="checkout"');
    expect(html).toContain('Checkout errors');
  });

  it('treats an address it does not know as the default view', () => {
    orgHost().writeQuery({ filter: 'bogus' });
    const html = render([incident({ id: 'a' })]);
    expect(html).toMatch(/aria-selected="true"[^>]*>[\s\S]*?Open</);
  });

  it('says what an empty view is, in a word, for each view and for a search', () => {
    expect(render([], { filter: 'open' })).toContain('No open incidents');
    expect(render([], { filter: 'closed' })).toContain('No closed incidents');
    expect(render([], { filter: 'all' })).toContain('No incidents yet');
    expect(render([], { q: 'zzz' })).toContain('No incidents match &quot;zzz&quot;');
    expect(render([], { filter: 'open' })).toContain('data-testid="incidents-empty"');
  });

  it('offers "Load more" when the server has another page, and not otherwise', () => {
    expect(render([incident({ id: 'a' })], { nextCursor: '41' })).toContain('Load more');
    expect(render([incident({ id: 'a' })], { nextCursor: null })).not.toContain('Load more');
  });

  it('holds no card, no "Service" or "Unknown" labels and no dashes in its words', () => {
    const html = render([incident({ id: 'a', alertSource: 'cloudwatch', alertContext: 'x' })]);
    expect(html).not.toContain('od-row');
    expect(html).not.toContain('—');
  });
});
