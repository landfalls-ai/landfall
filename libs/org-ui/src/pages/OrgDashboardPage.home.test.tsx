// OrgDashboardPage.home.test.tsx: Home and the Incidents header, server-rendered
// with the query cache seeded (the way the settings test and the Edge suite
// render this page). specs/20261018-ui-overhaul (T051, T052, FR-022).
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DemoStatus } from '../api';
import { OrgDashboardPage } from './OrgDashboardPage';

const SLUG = 'acme';

const METRICS = {
  mttrMs: 3_600_000,
  mttaMs: 60_000,
  openIncidents: 4,
  resolvedIncidents: 3,
  totalIncidents: 7,
  excludedIncidentCount: 2,
  bySeverity: { sev2: 3, sev3: 1 },
  byStatus: { open: 4, resolved: 3 },
};

function renderHome(demo: DemoStatus | null, tab: 'overview' | 'incidents' = 'overview'): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['my-organizations'], [{ slug: SLUG, name: 'Acme', role: 'admin' }]);
  client.setQueryData(['demo-status', SLUG], demo);
  client.setQueryData(['org-overview', SLUG], {
    metrics: METRICS,
    unavailable: [],
    incidents: [
      {
        id: 'i1',
        title: 'Checkout errors',
        status: 'open',
        severity: 'sev2',
        createdAt: new Date().toISOString(),
      },
    ],
    improvements: [],
    memory: [],
  });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <OrgDashboardPage slug={SLUG} tab={tab} />
    </QueryClientProvider>,
  );
}

const finished = {
  incidentId: 'inc-demo',
  status: 'archived',
  connection: {},
} as unknown as DemoStatus;
const inProgress = {
  incidentId: 'inc-demo',
  status: 'active',
  connection: {},
} as unknown as DemoStatus;

/** Words in each `<p>` of the page's markup. */
function paragraphWordCounts(html: string): number[] {
  return [...html.matchAll(/<p[ >][^]*?<\/p>/g)].map(
    (m) =>
      m[0]
        .replace(/<[^>]+>/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean).length,
  );
}

describe('Home', () => {
  it('is titled Home, like the rail, with the one primary action in the header', () => {
    const html = renderHome(finished);
    expect(html).toMatch(/<h1 class="ds-page-title">Home<\/h1>/);
    expect(html).not.toContain('>Overview<');
    expect(html).toMatch(
      /<button[^>]*ds-btn--primary[^>]*data-testid="declare-incident"[^>]*>\+ Declare incident<\/button>/,
    );
  });

  it('leads with three numbers, Open first, and drops the tiles and breakdowns', () => {
    const html = renderHome(finished);
    expect(
      [...html.matchAll(/ds-label">(Open|MTTR|MTTA|Resolved|Total)</g)].map((m) => m[1]),
    ).toEqual(['Open', 'MTTR', 'MTTA']);
    for (const gone of ['By severity', 'By status', 'od-breakdown', 'od-stat '])
      expect(html).not.toContain(gone);
    // The exclusion note is an InfoTip beside the row.
    expect(html).toContain('aria-label="About these totals"');
    expect(html).not.toContain('are excluded from these totals');
  });

  it('shows three panels in one row', () => {
    const html = renderHome(finished);
    expect((html.match(/<section class="od-panel"/g) ?? []).length).toBe(3);
    expect(html).toContain('Happening now');
    expect(html).toContain('Suggested improvements');
    expect(html).toContain('Company second brain');
    expect(html).not.toContain('Recently settled');
  });

  it('shows no guided-demo card to someone who finished it, and replays from the header menu', () => {
    const html = renderHome(finished);
    expect(html).not.toContain('guided-demo-strip');
    expect(html).not.toContain('od-demo-prompt');
    expect(html).not.toContain("You've already been through the guided demo");
    expect(html).toContain('aria-label="More actions"');
  });

  it('shows a one-line strip for a first run, with no replay entry in the header', () => {
    const html = renderHome(null);
    expect(html).toContain('data-testid="guided-demo-strip"');
    expect(html).toContain('Start the guided demo');
    expect(html).not.toContain('aria-label="More actions"');
  });

  it('shows a way back into a demo in progress, with no replay entry in the header', () => {
    const html = renderHome(inProgress);
    expect(html).toContain('Resume the guided demo');
    expect(html).not.toContain('aria-label="More actions"');
  });

  it('holds no paragraph over twenty words', () => {
    for (const demo of [null, inProgress, finished]) {
      expect(Math.max(0, ...paragraphWordCounts(renderHome(demo)))).toBeLessThanOrEqual(20);
    }
  });
});

describe('Incidents header', () => {
  it('keeps the same primary action and no replay entry', () => {
    const html = renderHome(finished, 'incidents');
    expect(html).toMatch(/<h1 class="ds-page-title">Incidents<\/h1>/);
    expect(html).toContain('+ Declare incident');
    expect(html).not.toContain('aria-label="More actions"');
  });
});
