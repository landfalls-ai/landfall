// OverviewPanels: server-rendered with the query cache seeded (the same way the
// settings page test does), so no network and no jsdom.
// specs/20261018-ui-overhaul (T051): three panels (no "Recently settled"), empty
// panels say "None yet." with the explanation in an InfoTip, lesson titles only.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { OverviewPanels } from './OverviewPanels';

const SLUG = 'acme';

function render(seed: (c: QueryClient) => void): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  seed(client);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <OverviewPanels slug={SLUG} />
    </QueryClientProvider>,
  );
}

describe('OverviewPanels', () => {
  it('shows open incidents, leading improvements and what was learned, in three panels', () => {
    const html = render((c) => {
      c.setQueryData(['org-overview', SLUG], {
        metrics: null,
        unavailable: [],
        incidents: [
          { id: 'i1', title: 'Checkout errors', status: 'investigating', severity: 'SEV-1', createdAt: new Date().toISOString() },
          { id: 'i2', title: 'Old cache stampede', status: 'resolved', severity: 'SEV-2', createdAt: '2026-09-01T00:00:00Z' },
        ],
        improvements: [
          { id: 'm1', title: 'Add a connection-limit alarm', kind: 'detect', priority: 'p1', status: 'open', createdAt: '2026-10-01T00:00:00Z' },
        ],
        memory: [
          { id: 'e1', title: 'shop-db saturates at 150 connections', summary: 'Seen in three incidents.', status: 'active', maturity: 'established', corroborations: 3, kind: 'lesson', updatedAt: '2026-10-02T00:00:00Z' },
        ],
      });
    });
    expect(html).toContain('Happening now');
    expect(html).toContain('Checkout errors');
    // History is the Incidents list's Closed view now, not a fourth panel.
    expect(html).not.toContain('Recently settled');
    expect(html).not.toContain('Old cache stampede');
    expect((html.match(/<section class="od-panel"/g) ?? []).length).toBe(3);
    expect(html).toContain('Add a connection-limit alarm');
    expect(html).toContain('Priority 1');
    expect(html).toContain('shop-db saturates at 150 connections');
    expect(html).toContain('1</b> thing known');
    // Titles only: the lesson's summary line is gone.
    expect(html).not.toContain('Seen in three incidents.');
  });

  it('says so plainly when there is nothing yet', () => {
    const html = render((c) => {
      c.setQueryData(['org-overview', SLUG], { metrics: null, unavailable: [], incidents: [], improvements: [], memory: [] });
    });
    expect(html).toContain('Nothing open.');
    expect((html.match(/None yet\./g) ?? []).length).toBe(2);
    // The explanations moved into InfoTips beside the panel titles.
    expect(html).toContain('aria-label="About suggested improvements"');
    expect(html).toContain('aria-label="About the second brain"');
    for (const gone of [
      'No settled incidents yet',
      'No open improvements',
      'The second brain learns',
      'learning review recommends',
    ]) {
      expect(html).not.toContain(gone);
    }
  });

  it('dates the last incident when nothing is open', () => {
    const html = render((c) => {
      c.setQueryData(['org-overview', SLUG], {
        metrics: null,
        unavailable: [],
        incidents: [
          {
            id: 'i2',
            title: 'Old cache stampede',
            status: 'resolved',
            severity: 'SEV-2',
            createdAt: '2026-09-01T00:00:00Z',
          },
        ],
        improvements: [],
        memory: [],
      });
    });
    expect(html).toMatch(/Nothing open\. The latest incident started \d+d ago\./);
  });

  // Live Edge run: the guided demo was listed under Happening now beside an Open count of 0.
  it('does not list a demo room under Happening now, and says nothing is open', () => {
    const html = render((c) => {
      c.setQueryData(['org-overview', SLUG], {
        metrics: null,
        unavailable: [],
        incidents: [
          { id: 'd1', title: 'Guided demo: checkout errors', status: 'investigating', severity: 'SEV-2', createdAt: new Date().toISOString(), synthetic: true },
        ],
        improvements: [],
        memory: [],
      });
    });
    expect(html).not.toContain('Guided demo: checkout errors');
    expect(html).toContain('Nothing open.');
    // And a demo does not date the latest incident.
    expect(html).not.toContain('The latest incident started');
  });

  it('lists a real incident beside a demo one, and only the real one', () => {
    const now = new Date().toISOString();
    const html = render((c) => {
      c.setQueryData(['org-overview', SLUG], {
        metrics: null,
        unavailable: [],
        incidents: [
          { id: 'd1', title: 'Guided demo: checkout errors', status: 'investigating', severity: 'SEV-1', createdAt: now, synthetic: true },
          { id: 'i1', title: 'Checkout errors', status: 'investigating', severity: 'SEV-2', createdAt: now },
        ],
        improvements: [],
        memory: [],
      });
    });
    expect(html).toContain('Checkout errors');
    expect(html).not.toContain('Guided demo');
  });

  it('names each View link for a screen reader', () => {
    const html = render((c) => {
      c.setQueryData(['org-overview', SLUG], {
        metrics: null,
        unavailable: [],
        incidents: [],
        improvements: [],
        memory: [],
      });
    });
    expect((html.match(/>View</g) ?? []).length).toBe(3);
    for (const name of [
      'View all incidents',
      'View all improvements in the second brain',
      'View the company second brain',
    ]) {
      expect(html).toContain(`aria-label="${name}"`);
    }
  });

  it('says so for the one panel whose source failed, and still draws the others', () => {
    const html = render((c) => {
      c.setQueryData(['org-overview', SLUG], {
        metrics: null,
        unavailable: ['improvements'],
        incidents: [{ id: 'i1', title: 'Checkout errors', status: 'investigating', severity: 'SEV-1', createdAt: new Date().toISOString() }],
        improvements: null,
        memory: [],
      });
    });
    expect(html).toContain('Could not load improvements.');
    expect(html).toContain('Checkout errors');
    expect(html).not.toContain('Could not load incidents.');
  });
});
